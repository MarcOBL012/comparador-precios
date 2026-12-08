import { beforeEach, describe, expect, it } from 'vitest';
import { buildRouter } from '../../lib/app';
import { EventController } from '../../lib/events/controller';
import { EventDispatcher } from '../../lib/events/dispatcher';
import { InMemoryEventQueue } from '../../lib/events/memory';
import { ConsumerRegistry } from '../../lib/events/subscriptions';
import type { Consumer, StoredEvent } from '../../lib/events/types';

const DAY = 86_400_000;
const secret = 'secreto-de-prueba';

const event = (id: number, aggregateId: string, occurredAt: Date): StoredEvent => ({
  id,
  type: 'watch.checked',
  version: 1,
  aggregateType: 'watch',
  aggregateId,
  payload: { ofertas: 1, descartadas: 0 },
  occurredAt,
  correlationId: null,
  causationId: null,
  actor: 'system',
});

const consumer: Consumer = { name: 'a', handles: ['watch.checked'], handle: async () => {} };

let now: number;
let queue: InMemoryEventQueue;

const router = () =>
  buildRouter({
    watches: {} as never,
    events: new EventController(new EventDispatcher(queue, new ConsumerRegistry([consumer])), queue, () => true),
  });
const call = (method: string, path: string, query: Record<string, string> = {}) =>
  router().dispatch({ method, path, query, headers: { authorization: `Bearer ${secret}` }, body: undefined });

beforeEach(() => {
  process.env.CRON_SECRET = secret;
  now = 1_700_000_000_000;
  queue = new InMemoryEventQueue(() => now);
});

describe('operación de la cola: muertos, reposición y depuración', () => {
  it('lista las entregas muertas con su error, la más reciente primero', async () => {
    queue.enqueue(event(1, 'w1', new Date(now)), ['a']);
    queue.enqueue(event(2, 'w2', new Date(now)), ['a']);
    await queue.kill(1, 'a', 'boom 1');
    await queue.kill(2, 'a', 'boom 2');

    const res = await call('GET', '/internal/events/dead');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ activo: true, total: 2, entregas: [{ eventId: 2, lastError: 'boom 2' }, { eventId: 1 }] });
  });

  it('repone una entrega muerta concreta para que se vuelva a intentar', async () => {
    queue.enqueue(event(1, 'w1', new Date(now)), ['a']);
    queue.enqueue(event(2, 'w2', new Date(now)), ['a']);
    await queue.kill(1, 'a', 'x');
    await queue.kill(2, 'a', 'x');

    const res = await call('POST', '/internal/events/retry', { eventId: '2' });

    expect(res.body).toEqual({ activo: true, repuestas: 1 });
    expect(queue.row(2, 'a').status).toBe('pending');
    expect(queue.row(1, 'a').status).toBe('dead');
  });

  it('rechaza parámetros inválidos con 400 en vez de reponer todo por error', async () => {
    expect((await call('POST', '/internal/events/retry', { eventId: 'abc' })).status).toBe(400);
    expect((await call('POST', '/internal/events/retry', { consumer: 'Mala-Idea' })).status).toBe(400);
    expect((await call('POST', '/internal/events/purge', { dias: '0' })).status).toBe(400);
    expect((await call('GET', '/internal/events/dead', { limit: '1000' })).status).toBe(400);
  });

  it('depura solo lo entregado del todo y viejo: lo pendiente o muerto se conserva', async () => {
    const old = new Date(now - 40 * DAY);
    queue.enqueue(event(1, 'w1', old), ['a']); // viejo y hecho → se borra
    queue.enqueue(event(2, 'w2', old), ['a']); // viejo pero muerto → se conserva
    queue.enqueue(event(3, 'w3', old), ['a']); // viejo pero pendiente → se conserva
    queue.enqueue(event(4, 'w4', new Date(now)), ['a']); // reciente y hecho → se conserva
    await queue.ack(1, 'a');
    await queue.kill(2, 'a', 'x');
    await queue.ack(4, 'a');

    const res = await call('POST', '/internal/events/purge', { dias: '30' });

    expect(res.body).toEqual({ activo: true, dias: 30, borrados: 1 });
    expect(queue.rows.map((r) => r.event.id)).toEqual([2, 3, 4]);
  });

  it('exigen el secreto del cron', async () => {
    const res = await router().dispatch({ method: 'POST', path: '/internal/events/retry', query: {}, headers: {}, body: undefined });
    expect(res.status).toBe(401);
  });
});
