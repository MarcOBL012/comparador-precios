import { getSql } from '../db/client.js';
import { PgUsageRepository } from './repository.js';
import { UsageService } from './service.js';

let cached: UsageService | undefined;

/** Un servicio de cuota por instancia de la función serverless (comparte el cliente de la base). */
export function getUsage(): UsageService {
  cached ??= new UsageService(new PgUsageRepository(getSql()));
  return cached;
}
