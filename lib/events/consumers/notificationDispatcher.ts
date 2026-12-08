import type { Sql } from '../../db/client.js';
import { breakers } from '../../resilience/circuitBreaker.js';
import type { PushMessage, PushSender } from '../../push/fcm.js';
import { validatePayload, type EventType } from '../catalog.js';
import type { Consumer, StoredEvent } from '../types.js';

export const NOTIFICATION_DISPATCHER = 'notification_dispatcher';

interface AlertInfo {
  tipo: 'objetivo_alcanzado' | 'minimo_historico';
  user_id: string;
  watch_id: string;
  objetivo: number | null;
  nombre: string;
  marca: string;
  precio: number;
  tienda: string;
}

const soles = (value: number) => `S/ ${value.toFixed(2)}`;

/** El texto de la notificación: qué producto, a cuánto y dónde. Corto, porque el celular lo recorta. */
export function messageFor(info: AlertInfo, alertId: number): PushMessage {
  const producto = `${info.marca} ${info.nombre}`.trim();
  const title = info.tipo === 'objetivo_alcanzado' ? '¡Llegó a tu precio!' : 'Mínimo histórico';
  const body =
    info.tipo === 'objetivo_alcanzado'
      ? `${producto} está a ${soles(info.precio)} en ${info.tienda}${info.objetivo ? ` (tu objetivo: ${soles(info.objetivo)})` : ''}.`
      : `${producto} está a ${soles(info.precio)} en ${info.tienda}, el precio más bajo que hemos visto.`;
  return { title, body, data: { alertId: String(alertId), watchId: info.watch_id, tipo: info.tipo } };
}

/**
 * Consumidor de `alert.created`: avisa por push a todos los dispositivos activos de quien sigue el
 * producto. Es idempotente: `push_deliveries (alert_id, device_id)` recuerda a quién ya se le envió,
 * así que si el despachador reintenta (porque un dispositivo falló) solo se reenvía a los pendientes
 * y nadie recibe el mismo aviso dos veces.
 */
export class NotificationDispatcher implements Consumer {
  readonly name = NOTIFICATION_DISPATCHER;
  readonly handles: readonly EventType[] = ['alert.created'];

  constructor(
    private readonly sql: Sql,
    private readonly sender: PushSender
  ) {}

  async handle(event: StoredEvent): Promise<void> {
    const { alertId } = validatePayload('alert.created', event.payload);
    const { sql } = this;

    const [info] = await sql<AlertInfo[]>`
      select a.alert_type_code as tipo, w.user_id::text as user_id, w.id::text as watch_id,
             w.target_price::float8 as objetivo, p.nombre::text as nombre, coalesce(b.nombre::text, '') as marca,
             o.precio::float8 as precio, s.nombre as tienda
      from public.alerts a
      join public.watches w on w.id = a.watch_id
      join public.products p on p.id = w.product_id
      left join public.brands b on b.id = p.brand_id
      join public.price_observations o on o.id = a.observation_id
      join public.store_listings l on l.id = o.listing_id
      join public.stores s on s.id = l.store_id
      where a.id = ${alertId}`;
    if (!info) {
      return; // la alerta ya no existe (se borró el seguimiento): no hay a quién avisar
    }

    const devices = await sql<{ id: string; push_token: string }[]>`
      select id::text as id, push_token from public.devices where user_id = ${info.user_id} and revoked_at is null`;
    if (devices.length === 0) {
      return; // sin celulares registrados: la alerta igual queda en la pestaña Alertas
    }

    const message = messageFor(info, alertId);
    const failures: string[] = [];
    for (const device of devices) {
      await sql`
        insert into public.push_deliveries (alert_id, device_id) values (${alertId}, ${device.id})
        on conflict (alert_id, device_id) do nothing`;
      const [delivery] = await sql<{ estado: string }[]>`
        select estado from public.push_deliveries where alert_id = ${alertId} and device_id = ${device.id}`;
      if (delivery.estado === 'enviada') {
        continue;
      }
      try {
        const result = await breakers.get('fcm').run(() => this.sender.send(device.push_token, message));
        if (result === 'invalid_token') {
          // El celular ya no existe: se retira para no volver a intentarlo ni gastar reintentos.
          await sql`update public.devices set revoked_at = now() where id = ${device.id}`;
          await sql`
            update public.push_deliveries set estado = 'fallida', intentos = intentos + 1, error = 'token inválido'
             where alert_id = ${alertId} and device_id = ${device.id}`;
        } else {
          await sql`
            update public.push_deliveries set estado = 'enviada', intentos = intentos + 1, enviada_at = now(), error = null
             where alert_id = ${alertId} and device_id = ${device.id}`;
        }
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        await sql`
          update public.push_deliveries set intentos = intentos + 1, error = ${text.slice(0, 300)}
           where alert_id = ${alertId} and device_id = ${device.id}`;
        failures.push(text);
      }
    }
    if (failures.length > 0) {
      // Se lanza al final: los dispositivos que sí recibieron el aviso quedaron marcados y no se repiten al reintentar.
      throw new Error(`No se pudo notificar a ${failures.length} de ${devices.length} dispositivo(s): ${failures[0]}`);
    }
  }
}
