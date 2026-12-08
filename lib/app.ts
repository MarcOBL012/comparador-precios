import { authenticate } from './auth.js';
import { buildDomain, isEventAlertsEnabled } from './compose.js';
import { closeSql, getSql } from './db/client.js';
import { EventController } from './events/controller.js';
import type { EventDispatcher } from './events/dispatcher.js';
import { Router } from './http/router.js';
import { PriceController } from './prices/controller.js';
import { DeviceController, DeviceRepository } from './push/devices.js';
import { createFcmSenderFromEnv } from './push/fcm.js';
import { StoreSearchPriceProvider } from './prices/provider.js';
import { UsageController } from './usage/controller.js';
import { getUsage } from './usage/runtime.js';
import { WatchController } from './watches/controller.js';

export interface AppControllers {
  watches: WatchController;
  /** Opcional solo para poder probar los seguimientos sin la parte de precios. */
  prices?: PriceController;
  /** Endpoints internos del despachador de eventos (cron / webhook / a mano). */
  events?: EventController;
  /** Cupo diario de IA de la persona (GET /usage). */
  usage?: UsageController;
  /** Registro de celulares para notificaciones push (POST /devices, DELETE /devices/:id). */
  devices?: DeviceController;
}

/** Tabla de rutas de la API v1. Cada fila: método, ruta, quién puede llamarla y qué controlador la atiende. */
export function buildRouter(controllers: AppControllers, auth = authenticate): Router {
  const router = new Router({ authenticate: auth });
  const { watches, prices, events, usage, devices } = controllers;
  router
    .add('POST', '/watches', 'user', watches.create)
    .add('GET', '/watches', 'user', watches.list)
    .add('GET', '/watches/:id', 'user', watches.get)
    .add('PATCH', '/watches/:id', 'user', watches.update)
    .add('DELETE', '/watches/:id', 'user', watches.remove);
  if (prices) {
    router
      .add('POST', '/watches/:id/check', 'user', prices.check)
      .add('GET', '/watches/:id/history', 'user', prices.history)
      .add('GET', '/alerts', 'user', prices.listAlerts)
      .add('PATCH', '/alerts/:id', 'user', prices.markAlert)
      // Vercel Cron llama con GET; POST sirve para dispararlo a mano (ambos exigen CRON_SECRET).
      .add('GET', '/internal/check-due', 'cron', prices.checkDue)
      .add('POST', '/internal/check-due', 'cron', prices.checkDue);
  }
  if (usage) {
    router.add('GET', '/usage', 'user', usage.status);
  }
  if (devices) {
    router.add('POST', '/devices', 'user', devices.register).add('DELETE', '/devices/:id', 'user', devices.remove);
  }
  if (events) {
    router
      .add('GET', '/internal/events/dispatch', 'cron', events.dispatch)
      .add('POST', '/internal/events/dispatch', 'cron', events.dispatch)
      .add('GET', '/internal/events/stats', 'cron', events.stats)
      .add('GET', '/internal/events/dead', 'cron', events.dead)
      .add('POST', '/internal/events/retry', 'cron', events.retry)
      .add('POST', '/internal/events/purge', 'cron', events.purge);
  }
  return router;
}

interface App {
  router: Router;
  dispatcher: EventDispatcher;
}

let cached: App | undefined;

/** Un cliente por instancia de la función serverless: la composición del dominio vive en `compose.ts`. */
function getApp(): App {
  if (!cached) {
    const sql = getSql();
    const domain = buildDomain({
      sql,
      provider: new StoreSearchPriceProvider(),
      events: isEventAlertsEnabled(),
      pushSender: createFcmSenderFromEnv(),
    });
    cached = {
      dispatcher: domain.dispatcher,
      router: buildRouter({
        watches: new WatchController(domain.watchService),
        prices: new PriceController(domain.priceService),
        events: new EventController(domain.dispatcher, domain.queue),
        usage: new UsageController(getUsage()),
        devices: new DeviceController(new DeviceRepository(sql)),
      }),
    };
  }
  return cached;
}

export const getRouter = (): Router => getApp().router;

/** Suelta la conexión y la composición cacheada; la siguiente petición arma todo de nuevo con una conexión fresca. */
export async function releaseConnections(): Promise<void> {
  cached = undefined;
  await closeSql();
}
/** Lo usa el servidor local para correr el despachador en bucle (en Vercel lo disparan el cron o un webhook). */
export const getDispatcher = (): EventDispatcher => getApp().dispatcher;
