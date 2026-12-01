import type { Sql } from '../db/client.js';
import { METRICS, type Metric, type Plan, type UsageRepository } from './types.js';

// El día se cuenta en hora de Lima, `(now() at time zone 'America/Lima')::date`: así «hoy» es el mismo
// para la persona y para el contador, también cerca de la medianoche.
export class PgUsageRepository implements UsageRepository {
  constructor(private readonly sql: Sql) {}

  async ensureUser(clerkId: string): Promise<{ id: string; plan: Plan }> {
    const [row] = await this.sql<{ id: string; plan: Plan }[]>`
      insert into public.app_users (clerk_id) values (${clerkId})
      on conflict (clerk_id) do update set last_seen_at = now()
      returning id, plan`;
    return row;
  }

  async consume(userId: string, metric: Metric, limit: number): Promise<number | null> {
    // Una sola sentencia atómica: crea la fila del día con 1 uso, o suma 1 SOLO si todavía hay cupo.
    // Dos escaneos simultáneos nunca pasan el límite: el que llega tarde no cumple el `where`.
    // (El límite debe ser >= 1; con 0 el servicio ni siquiera llega aquí.)
    const [row] = await this.sql<{ used: number }[]>`
      insert into public.usage_daily as u (user_id, day, metric, used)
      values (${userId}, (now() at time zone 'America/Lima')::date, ${metric}, 1)
      on conflict (user_id, day, metric) do update set used = u.used + 1 where u.used < ${limit}
      returning used`;
    return row ? row.used : null;
  }

  async refund(userId: string, metric: Metric): Promise<void> {
    await this.sql`
      update public.usage_daily set used = greatest(used - 1, 0)
      where user_id = ${userId} and day = (now() at time zone 'America/Lima')::date and metric = ${metric}`;
  }

  async usedToday(userId: string): Promise<Record<Metric, number>> {
    const rows = await this.sql<{ metric: Metric; used: number }[]>`
      select metric, used from public.usage_daily
      where user_id = ${userId} and day = (now() at time zone 'America/Lima')::date`;
    const result = Object.fromEntries(METRICS.map((m) => [m, 0])) as Record<Metric, number>;
    for (const row of rows) result[row.metric] = row.used;
    return result;
  }
}
