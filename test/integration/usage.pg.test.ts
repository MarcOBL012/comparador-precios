// Cupo diario de IA contra un Postgres REAL con la migración 007: el contador debe ser atómico
// (peticiones simultáneas no pueden pasarse del límite), devolver usos, separar planes y días.
//
//   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:54329/comparador npm test
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildRouter } from '../../lib/app';
import { createSql, type Sql } from '../../lib/db/client';
import { QuotaExceededError } from '../../lib/errors';
import { UsageController } from '../../lib/usage/controller';
import { PgUsageRepository } from '../../lib/usage/repository';
import { UsageService } from '../../lib/usage/service';

const URL = process.env.TEST_DATABASE_URL;
const RUN = `it_cuota_${Date.now()}`;

describe.skipIf(!URL)('cupo diario de IA contra Postgres real', () => {
  let sql: Sql;
  let other: Sql; // segunda conexión: la concurrencia de verdad necesita dos conexiones
  let repo: PgUsageRepository;
  let service: UsageService;
  let n = 0;
  const newUser = () => `${RUN}_${++n}`;

  beforeAll(() => {
    sql = createSql(URL!);
    other = createSql(URL!);
    repo = new PgUsageRepository(sql);
    service = new UsageService(repo);
  });

  beforeEach(async () => {
    await sql`delete from public.app_users where clerk_id like ${RUN + '%'}`;
  });

  afterAll(async () => {
    await sql`delete from public.app_users where clerk_id like ${RUN + '%'}`;
    await sql.end();
    await other.end();
  });

  it('una persona nueva empieza en plan free sin usos', async () => {
    const user = await repo.ensureUser(newUser());
    expect(user.plan).toBe('free');
    expect(await repo.usedToday(user.id)).toEqual({ scan_ia: 0, insights_ia: 0 });
  });

  it('consume hasta el límite y la siguiente se rechaza sin sumar', async () => {
    const { id } = await repo.ensureUser(newUser());
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await repo.consume(id, 'scan_ia', 3));
    expect(results).toEqual([1, 2, 3, null]);
    expect((await repo.usedToday(id)).scan_ia).toBe(3);
  });

  it('es atómico: 25 peticiones simultáneas con límite 5 dejan pasar exactamente 5', async () => {
    const { id } = await repo.ensureUser(newUser());
    const otherRepo = new PgUsageRepository(other);
    const attempts = Array.from({ length: 25 }, (_, i) => (i % 2 === 0 ? repo : otherRepo).consume(id, 'scan_ia', 5));

    const results = await Promise.all(attempts);

    expect(results.filter((r) => r !== null)).toHaveLength(5);
    expect((await repo.usedToday(id)).scan_ia).toBe(5); // nunca pasa del límite
  });

  it('devolver un uso libera cupo, y nunca baja de cero', async () => {
    const { id } = await repo.ensureUser(newUser());
    await repo.consume(id, 'scan_ia', 5);
    await repo.refund(id, 'scan_ia');
    await repo.refund(id, 'scan_ia');
    expect((await repo.usedToday(id)).scan_ia).toBe(0);
  });

  it('cada métrica y cada persona tienen su propio contador', async () => {
    const a = await repo.ensureUser(newUser());
    const b = await repo.ensureUser(newUser());
    await repo.consume(a.id, 'scan_ia', 5);
    await repo.consume(a.id, 'insights_ia', 20);
    expect(await repo.usedToday(a.id)).toEqual({ scan_ia: 1, insights_ia: 1 });
    expect(await repo.usedToday(b.id)).toEqual({ scan_ia: 0, insights_ia: 0 });
  });

  it('los usos de otro día no cuentan para hoy', async () => {
    const { id } = await repo.ensureUser(newUser());
    await sql`insert into public.usage_daily (user_id, day, metric, used)
              values (${id}, (now() at time zone 'America/Lima')::date - 1, 'scan_ia', 5)`;
    expect((await repo.usedToday(id)).scan_ia).toBe(0);
    expect(await repo.consume(id, 'scan_ia', 5)).toBe(1);
  });

  it('el servicio agota el cupo free a los 10 escaneos y devuelve el estado para la app', async () => {
    const clerk = newUser();
    for (let i = 0; i < 10; i++) await service.reserve(clerk, 'scan_ia');

    const error = await service.reserve(clerk, 'scan_ia').catch((e) => e);

    expect(error).toBeInstanceOf(QuotaExceededError);
    expect(error.cuota).toMatchObject({ plan: 'free', cuotas: { scan_ia: { usados: 10, limite: 10, restantes: 0 } } });
  });

  it('el plan premium (cambiado a mano en la base) tiene el cupo ampliado', async () => {
    const clerk = newUser();
    await repo.ensureUser(clerk);
    await sql`update public.app_users set plan = 'premium' where clerk_id = ${clerk}`;

    for (let i = 0; i < 11; i++) await service.reserve(clerk, 'scan_ia'); // con free ya habría fallado

    expect((await service.status(clerk)).cuotas.scan_ia).toMatchObject({ usados: 11, limite: 100, restantes: 89 });
    expect((await service.status(clerk)).plan).toBe('premium');
  });

  it('la base rechaza un plan que no existe', async () => {
    const clerk = newUser();
    await repo.ensureUser(clerk);
    await expect(sql`update public.app_users set plan = 'vip' where clerk_id = ${clerk}`).rejects.toThrow();
  });

  it('GET /usage responde el cupo de la persona autenticada', async () => {
    const clerk = newUser();
    await service.reserve(clerk, 'scan_ia');
    const router = buildRouter(
      { watches: {} as never, usage: new UsageController(service) },
      async ({ headers }) => (typeof headers['x-dev-user'] === 'string' ? { clerkId: headers['x-dev-user'] } : null)
    );

    const ok = await router.dispatch({ method: 'GET', path: '/usage', query: {}, headers: { 'x-dev-user': clerk }, body: undefined });
    const anon = await router.dispatch({ method: 'GET', path: '/usage', query: {}, headers: {}, body: undefined });

    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ plan: 'free', cuotas: { scan_ia: { usados: 1, limite: 10, restantes: 9 } }, reinicia: expect.stringMatching(/T05:00:00/) });
    expect(anon.status).toBe(401);
  });
});
