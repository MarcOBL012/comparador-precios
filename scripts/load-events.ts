// Prueba de carga del bus de eventos contra un Postgres REAL: publica N eventos y mide cuánto tarda el
// despachador en entregarlos todos. El plan de arquitectura pide 1.000 eventos en menos de 5 minutos.
//
//   npm run db:up && DATABASE_URL=postgresql://postgres:postgres@localhost:54329/comparador npm run db:migrate
//   DATABASE_URL=postgresql://postgres:postgres@localhost:54329/comparador npm run load:events -- 1000
//
// Los eventos se crean con un prefijo propio y se borran al terminar: no toca datos reales.
import { randomUUID } from 'node:crypto';
import { createSql } from '../lib/db/client.js';
import { PgEventBus } from '../lib/events/bus.js';
import { EventDispatcher } from '../lib/events/dispatcher.js';
import { PgEventQueue } from '../lib/events/repository.js';
import { ConsumerRegistry } from '../lib/events/subscriptions.js';
import type { Consumer, StoredEvent } from '../lib/events/types.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Falta DATABASE_URL (usa la base local de Docker, nunca la de producción).');
  process.exit(1);
}
if (/supabase\.(co|com)/.test(url)) {
  console.error('DATABASE_URL apunta a Supabase: esta prueba escribe y borra eventos; úsala solo con la base local.');
  process.exit(1);
}

const total = Number(process.argv[2] ?? 1000);
const limitMs = 5 * 60 * 1000;
const prefix = `load_${Date.now()}`;

/** Consumidor sintético: trabajo casi nulo, para medir el bus y no a un consumidor concreto. */
class Counter implements Consumer {
  readonly name = 'load_counter';
  readonly handles = ['watch.checked'] as const;
  done = 0;
  async handle(_event: StoredEvent): Promise<void> {
    this.done += 1;
  }
}

const sql = createSql(url);
const counter = new Counter();
const registry = new ConsumerRegistry([counter]);
const bus = new PgEventBus((type) => registry.consumersFor(type), () => true);
const queue = new PgEventQueue(sql);
const dispatcher = new EventDispatcher(queue, registry, { log: () => {} });

try {
  const correlationId = randomUUID();

  const publishStart = Date.now();
  for (let offset = 0; offset < total; offset += 50) {
    const batch = Array.from({ length: Math.min(50, total - offset) }, (_, i) => offset + i);
    // 50 publicaciones a la vez, cada una en su propia transacción (como harían 50 peticiones).
    await Promise.all(
      batch.map((n) =>
        sql.begin((tx) =>
          bus.publish(tx, {
            type: 'watch.checked',
            aggregateType: 'watch',
            aggregateId: `${prefix}_${n}`, // un agregado por evento: se pueden entregar en paralelo
            payload: { ofertas: 1, descartadas: 0 },
            correlationId,
          })
        )
      )
    );
  }
  const publishMs = Date.now() - publishStart;

  const dispatchStart = Date.now();
  let rounds = 0;
  while (counter.done < total && Date.now() - dispatchStart < limitMs) {
    await dispatcher.run({ correlationId, budgetMs: 45_000 });
    rounds += 1;
  }
  const dispatchMs = Date.now() - dispatchStart;

  const stats = await queue.stats();
  const ok = counter.done === total && publishMs + dispatchMs < limitMs;
  console.log(
    JSON.stringify(
      {
        eventos: total,
        entregados: counter.done,
        publicarMs: publishMs,
        despacharMs: dispatchMs,
        totalSegundos: Math.round((publishMs + dispatchMs) / 100) / 10,
        eventosPorSegundo: Math.round(total / ((publishMs + dispatchMs) / 1000)),
        corridasDelDespachador: rounds,
        muertos: stats.porConsumidor.load_counter?.dead ?? 0,
        limiteSegundos: limitMs / 1000,
        resultado: ok ? 'CUMPLE' : 'NO CUMPLE',
      },
      null,
      2
    )
  );
  process.exitCode = ok ? 0 : 1;
} finally {
  await sql`delete from public.domain_events where aggregate_id like ${prefix + '%'}`;
  await sql.end();
}
