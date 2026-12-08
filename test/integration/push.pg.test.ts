// Notificaciones push contra un Postgres REAL (migraciones 003 y 006): registro de dispositivos y el
// consumidor NotificationDispatcher que reacciona a `alert.created`. FCM se reemplaza por un sender falso
// que registra lo enviado: lo que se prueba es la lógica propia (a quién, qué texto, idempotencia,
// reintentos y limpieza de tokens muertos), no los servidores de Google.
//
//   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:54329/comparador npm test
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildDomain, type Domain } from '../../lib/compose';
import { createSql, type Sql } from '../../lib/db/client';
import { NOTIFICATION_DISPATCHER, NotificationDispatcher } from '../../lib/events/consumers/notificationDispatcher';
import type { StoredEvent } from '../../lib/events/types';
import type { Offer, PriceProvider } from '../../lib/prices/types';
import { DeviceRepository } from '../../lib/push/devices';
import type { PushMessage, PushResult, PushSender } from '../../lib/push/fcm';
import { breakers } from '../../lib/resilience/circuitBreaker';

const URL = process.env.TEST_DATABASE_URL;
const RUN = `it_push_${Date.now()}`;
const ANA = `${RUN}_ana`;
const LUIS = `${RUN}_luis`;

class FakeSender implements PushSender {
  sent: Array<{ token: string; message: PushMessage }> = [];
  behavior = new Map<string, PushResult | Error>();
  async send(token: string, message: PushMessage): Promise<PushResult> {
    const behavior = this.behavior.get(token) ?? 'sent';
    if (behavior instanceof Error) throw behavior;
    if (behavior === 'sent') this.sent.push({ token, message });
    return behavior;
  }
}

class StubProvider implements PriceProvider {
  offers: Offer[] = [];
  async fetchOffers(): Promise<Offer[]> {
    return this.offers;
  }
}

const oferta = (precio: number, tienda = 'Plaza Vea'): Offer => ({
  tienda,
  titulo: 'Té Negro FREE TEA Frutos Rojos Botella 500ml',
  precio,
  url: 'https://www.plazavea.com.pe/free-tea/p',
  fuente: 'directa',
});
const producto = { marca: 'Free Tea', nombre: `Frutos Rojos ${RUN}`, presentacion: '500ml', categoria: 'bebidas' as const, tipo: 'té' };

const alertEvent = (alertId: number, watchId: string): StoredEvent => ({
  id: 0,
  type: 'alert.created',
  version: 1,
  aggregateType: 'alert',
  aggregateId: String(alertId),
  payload: { alertId, watchId },
  occurredAt: new Date(),
  correlationId: null,
  causationId: null,
  actor: 'system',
});

describe.skipIf(!URL)('notificaciones push contra Postgres real', () => {
  let sql: Sql;
  let devices: DeviceRepository;
  let sender: FakeSender;
  let provider: StubProvider;
  let domain: Domain;

  const tokenOf = (user: string, n: number) => `${RUN}_${user}_token_${n}`;
  const deliveries = (alertId: number) =>
    sql<{ estado: string; intentos: number; error: string | null }[]>`
      select estado, intentos, error from public.push_deliveries where alert_id = ${alertId} order by device_id`;

  const cleanup = async () => {
    const watches = await sql<{ id: string }[]>`
      select w.id::text as id from public.watches w join public.app_users u on u.id = w.user_id where u.clerk_id like ${RUN + '%'}`;
    const ids = watches.map((w) => w.id);
    if (ids.length > 0) {
      await sql`delete from public.domain_events where aggregate_id in ${sql(ids)} or payload->>'watchId' in ${sql(ids)}`;
    }
    await sql`delete from public.app_users where clerk_id like ${RUN + '%'}`;
    await sql`delete from public.products where nombre::text like ${'%' + RUN}`;
  };

  /** Ana sigue el producto con objetivo 2,50 y una revisión a 2,10 genera la alerta. */
  const alertOfAna = async () => {
    const w = await domain.watchService.create(ANA, producto, 2.5);
    provider.offers = [oferta(2.1)];
    await domain.priceService.check(ANA, w.id);
    await domain.dispatcher.run();
    const [alert] = await sql<{ id: string }[]>`select id::text as id from public.alerts where watch_id = ${w.id}`;
    return { watchId: w.id, alertId: Number(alert.id) };
  };

  beforeAll(() => {
    sql = createSql(URL!);
    devices = new DeviceRepository(sql);
  });

  beforeEach(async () => {
    breakers.reset();
    await cleanup();
    sender = new FakeSender();
    provider = new StubProvider();
    domain = buildDomain({
      sql,
      provider,
      events: true,
      pushSender: sender,
      log: () => {},
      dispatcherOptions: { log: () => {}, random: () => 0.5 },
    });
  });

  afterAll(async () => {
    await cleanup();
    await sql.end();
  });

  it('registrar un token es idempotente y devuelve el mismo dispositivo', async () => {
    const first = await devices.register(ANA, tokenOf('ana', 1));
    const again = await devices.register(ANA, tokenOf('ana', 1));

    expect(first.creado).toBe(true);
    expect(again.creado).toBe(false);
    expect(again.device.id).toBe(first.device.id);
  });

  it('si el mismo token pasa a otra cuenta, deja de pertenecer a la anterior', async () => {
    const mine = await devices.register(ANA, tokenOf('ana', 1));
    const moved = await devices.register(LUIS, tokenOf('ana', 1));

    expect(moved.device.id).toBe(mine.device.id);
    const [row] = await sql<{ clerk_id: string }[]>`
      select u.clerk_id from public.devices d join public.app_users u on u.id = d.user_id where d.id = ${mine.device.id}`;
    expect(row.clerk_id).toBe(LUIS);
    expect(await devices.revoke(ANA, mine.device.id)).toBe(false); // ya no es de Ana
    expect(await devices.revoke(LUIS, mine.device.id)).toBe(true);
  });

  it('una revisión que cumple el objetivo notifica a todos los celulares de quien sigue el producto', async () => {
    await devices.register(ANA, tokenOf('ana', 1));
    await devices.register(ANA, tokenOf('ana', 2));
    await devices.register(LUIS, tokenOf('luis', 1)); // no sigue el producto: no recibe nada

    const { alertId, watchId } = await alertOfAna();

    expect(sender.sent.map((s) => s.token).sort()).toEqual([tokenOf('ana', 1), tokenOf('ana', 2)]);
    expect(sender.sent[0].message).toMatchObject({
      title: '¡Llegó a tu precio!',
      body: expect.stringContaining('S/ 2.10 en Plaza Vea'),
      data: { alertId: String(alertId), watchId, tipo: 'objetivo_alcanzado' },
    });
    expect(sender.sent[0].message.body).toContain('tu objetivo: S/ 2.50');
    expect((await deliveries(alertId)).map((d) => d.estado)).toEqual(['enviada', 'enviada']);
  });

  it('es idempotente: procesar dos veces el mismo evento no envía el aviso dos veces', async () => {
    await devices.register(ANA, tokenOf('ana', 1));
    const { alertId, watchId } = await alertOfAna();
    expect(sender.sent).toHaveLength(1);

    const consumer = new NotificationDispatcher(sql, sender);
    await consumer.handle(alertEvent(alertId, watchId));
    await consumer.handle(alertEvent(alertId, watchId));

    expect(sender.sent).toHaveLength(1);
  });

  it('si un celular falla, se reintenta solo ese: el que ya recibió el aviso no lo recibe de nuevo', async () => {
    await devices.register(ANA, tokenOf('ana', 1));
    await devices.register(ANA, tokenOf('ana', 2));
    sender.behavior.set(tokenOf('ana', 2), new Error('FCM respondió 503'));
    const { alertId, watchId } = await alertOfAna();

    // el despachador ya lo intentó: el 1 recibió el aviso y el 2 quedó pendiente con su error
    expect(sender.sent.map((s) => s.token)).toEqual([tokenOf('ana', 1)]);
    const states = await sql<{ estado: string; error: string | null }[]>`
      select estado, error from public.push_deliveries where alert_id = ${alertId} order by estado`;
    expect(states).toMatchObject([{ estado: 'enviada' }, { estado: 'pendiente', error: expect.stringContaining('503') }]);

    sender.behavior.delete(tokenOf('ana', 2)); // FCM se recupera
    await new NotificationDispatcher(sql, sender).handle(alertEvent(alertId, watchId));

    expect(sender.sent.map((s) => s.token).sort()).toEqual([tokenOf('ana', 1), tokenOf('ana', 2)]); // el 1 no se repitió
    expect((await deliveries(alertId)).every((d) => d.estado === 'enviada')).toBe(true);
  });

  it('un token que FCM ya no reconoce se revoca y no hace fallar el evento', async () => {
    const dead = await devices.register(ANA, tokenOf('ana', 1));
    sender.behavior.set(tokenOf('ana', 1), 'invalid_token');

    const { alertId } = await alertOfAna();

    const [row] = await sql<{ revoked_at: Date | null }[]>`select revoked_at from public.devices where id = ${dead.device.id}`;
    expect(row.revoked_at).not.toBeNull();
    expect(await deliveries(alertId)).toMatchObject([{ estado: 'fallida', error: 'token inválido' }]);
    const stats = await domain.queue.stats();
    expect(stats.porConsumidor[NOTIFICATION_DISPATCHER]).toMatchObject({ done: expect.any(Number), dead: 0 });
  });

  it('un dispositivo revocado no recibe avisos', async () => {
    const mine = await devices.register(ANA, tokenOf('ana', 1));
    await devices.revoke(ANA, mine.device.id);

    await alertOfAna();

    expect(sender.sent).toHaveLength(0);
  });

  it('sin celulares registrados la alerta se crea igual y el evento termina bien', async () => {
    const { alertId } = await alertOfAna();

    expect(alertId).toBeGreaterThan(0);
    expect(sender.sent).toHaveLength(0);
    expect((await domain.queue.stats()).porConsumidor[NOTIFICATION_DISPATCHER]?.dead ?? 0).toBe(0);
  });
});
