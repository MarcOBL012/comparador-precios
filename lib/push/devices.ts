import { z } from 'zod';
import type { Sql } from '../db/client.js';
import { NotFoundError } from '../errors.js';
import { created, noContent, ok, type HttpResult } from '../http/respond.js';
import { requireJsonBody, type Context } from '../http/router.js';
import { IdSchema, parse } from '../watches/schemas.js';

export interface Device {
  id: string;
  plataforma: 'android';
  registradoEn: string;
}

export const RegisterDeviceSchema = z
  .object({
    // Los tokens de FCM miden ~150-200 caracteres; el tope solo evita basura.
    token: z.string().trim().min(20, 'El token es demasiado corto').max(4096, 'El token es demasiado largo'),
    plataforma: z.literal('android').default('android'),
  })
  .strict();

/** Dispositivos de la persona que reciben notificaciones push. Un token pertenece a una sola persona a la vez. */
export class DeviceRepository {
  constructor(private readonly sql: Sql) {}

  /**
   * Registra (o refresca) un token. Si el mismo token estaba a nombre de otra cuenta (el celular cambió de
   * dueño o se cerró sesión y se entró con otra), pasa a esta: no se notifica a quien ya no usa ese celular.
   */
  async register(clerkId: string, token: string): Promise<{ device: Device; creado: boolean }> {
    const [row] = await this.sql<{ id: string; plataforma: 'android'; created_at: Date; inserted: boolean }[]>`
      with me as (
        insert into public.app_users (clerk_id) values (${clerkId})
        on conflict (clerk_id) do update set last_seen_at = now()
        returning id)
      insert into public.devices as d (user_id, push_token)
      select id, ${token} from me
      on conflict (push_token) do update set user_id = excluded.user_id, revoked_at = null, last_seen_at = now()
      returning d.id, d.plataforma, d.created_at, (xmax = 0) as inserted`;
    return { device: { id: row.id, plataforma: row.plataforma, registradoEn: row.created_at.toISOString() }, creado: row.inserted };
  }

  /** Revoca un dispositivo propio (cerrar sesión): deja de recibir avisos. `false` si no es de esta persona. */
  async revoke(clerkId: string, deviceId: string): Promise<boolean> {
    const rows = await this.sql`
      update public.devices d set revoked_at = now()
        from public.app_users u
       where d.id = ${deviceId} and d.user_id = u.id and u.clerk_id = ${clerkId} and d.revoked_at is null
      returning d.id`;
    return rows.length > 0;
  }
}

export class DeviceController {
  constructor(private readonly repo: DeviceRepository) {}

  register = async (ctx: Context): Promise<HttpResult> => {
    const body = parse(RegisterDeviceSchema, requireJsonBody(ctx.body));
    const { device, creado } = await this.repo.register(ctx.user.clerkId, body.token);
    return creado ? created(device, `/api/v1/devices/${device.id}`) : ok(device);
  };

  remove = async (ctx: Context): Promise<HttpResult> => {
    const id = parse(IdSchema, ctx.params.id);
    if (!(await this.repo.revoke(ctx.user.clerkId, id))) {
      throw new NotFoundError('No hay un dispositivo registrado con ese id.');
    }
    return noContent();
  };
}
