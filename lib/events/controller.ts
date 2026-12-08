import { ValidationError } from '../errors.js';
import { ok, type HttpResult } from '../http/respond.js';
import type { Context } from '../http/router.js';
import { isDispatchEnabled } from './bus.js';
import type { EventDispatcher } from './dispatcher.js';
import type { EventQueue } from './types.js';

/** Lo que se conserva por defecto: 30 días de eventos ya entregados. */
export const DEFAULT_RETENTION_DAYS = 30;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Entero dentro de [min, max]; ausente = `fallback`. Cualquier otra cosa es un error 400, no un valor silencioso. */
function intParam(raw: string | undefined, name: string, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ValidationError(`El parámetro "${name}" debe ser un entero entre ${min} y ${max}.`);
  }
  return value;
}

/**
 * Endpoints internos (protegidos con CRON_SECRET). Los llama el cron, un webhook de la base o a mano.
 * Con EVENTS_DISPATCH apagado no tocan la base: así siguen siendo inofensivos aunque la migración 006
 * todavía no esté aplicada.
 */
export class EventController {
  constructor(
    private readonly dispatcher: EventDispatcher,
    private readonly queue: EventQueue,
    private readonly enabled: () => boolean = isDispatchEnabled
  ) {}

  dispatch = async (): Promise<HttpResult> => {
    if (!this.enabled()) {
      return ok({ activo: false });
    }
    return ok({ activo: true, ...(await this.dispatcher.run()) });
  };

  stats = async (): Promise<HttpResult> => {
    if (!this.enabled()) {
      return ok({ activo: false });
    }
    return ok({ activo: true, ...(await this.queue.stats()) });
  };

  /** Cola de fallos: las entregas que agotaron sus reintentos, para decidir si reponerlas. */
  dead = async (ctx: Context): Promise<HttpResult> => {
    if (!this.enabled()) {
      return ok({ activo: false });
    }
    const limit = intParam(first(ctx.query.limit), 'limit', 20, 1, 100);
    const entregas = await this.queue.listDead(limit);
    return ok({ activo: true, total: entregas.length, entregas });
  };

  /**
   * Repone entregas muertas a «pendiente» para que el despachador las intente de nuevo (por ejemplo,
   * tras corregir el error que las mató). Sin parámetros repone todas; `eventId` y/o `consumer` acotan.
   */
  retry = async (ctx: Context): Promise<HttpResult> => {
    if (!this.enabled()) {
      return ok({ activo: false });
    }
    const eventIdRaw = first(ctx.query.eventId);
    const consumer = first(ctx.query.consumer);
    if (consumer !== undefined && !/^[a-z][a-z0-9_]*$/.test(consumer)) {
      throw new ValidationError('El parámetro "consumer" debe ser un nombre de consumidor válido (minúsculas y guion bajo).');
    }
    const eventId = eventIdRaw === undefined ? undefined : intParam(eventIdRaw, 'eventId', 0, 1, Number.MAX_SAFE_INTEGER);
    const repuestas = await this.queue.requeue({ eventId, consumer });
    return ok({ activo: true, repuestas });
  };

  /** Depuración: borra eventos ya entregados del todo y más viejos que `dias` (30 por defecto). */
  purge = async (ctx: Context): Promise<HttpResult> => {
    if (!this.enabled()) {
      return ok({ activo: false });
    }
    const dias = intParam(first(ctx.query.dias), 'dias', DEFAULT_RETENTION_DAYS, 1, 365);
    return ok({ activo: true, dias, borrados: await this.queue.purge(dias) });
  };
}
