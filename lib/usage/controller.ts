import { ok, type HttpResult } from '../http/respond.js';
import type { Context } from '../http/router.js';
import type { UsageService } from './service.js';

/** GET /usage: cuánto lleva la persona hoy y cuánto le queda, para mostrarlo en la cámara. */
export class UsageController {
  constructor(private readonly service: UsageService) {}

  status = async (ctx: Context): Promise<HttpResult> => ok(await this.service.status(ctx.user.clerkId));
}
