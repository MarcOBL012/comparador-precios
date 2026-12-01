import { QuotaExceededError } from '../errors.js';
import { limitsFor, nextResetIso } from './plans.js';
import { METRICS, type Metric, type Plan, type UsageRepository, type UsageSnapshot } from './types.js';

const MESSAGES: Record<Metric, (limit: number) => string> = {
  scan_ia: (limit) =>
    `Llegaste a tu límite de ${limit} escaneos con IA de hoy. Se reinicia a medianoche. Puedes seguir escaneando el código de barras sin límite, o pasarte a Premium.`,
  insights_ia: (limit) =>
    `Llegaste a tu límite de ${limit} consultas de consejos del producto de hoy. Se reinicia a medianoche. Pásate a Premium para tener más.`,
};

/** Se llama justo después de que la IA termina mal, para devolver el uso que se había apartado. */
export type Release = () => Promise<void>;
const NOOP: Release = async () => {};

export class UsageService {
  constructor(
    private readonly repo: UsageRepository,
    private readonly now: () => Date = () => new Date(),
    private readonly limits: (plan: Plan) => Record<Metric, number> = limitsFor
  ) {}

  /**
   * Aparta un uso de IA ANTES de llamarla (así dos peticiones simultáneas no se cuelan) y devuelve
   * cómo devolverlo si la IA falla. Si ya no hay cupo, lanza QuotaExceededError (HTTP 429).
   *
   * Falla «abierta»: si la base de datos no responde (o la migración 007 aún no está aplicada) deja
   * pasar y lo registra. Un contador roto no debe tumbar el escaneo; el costo de dejar pasar unas
   * pocas llamadas es bajo.
   */
  async reserve(clerkId: string, metric: Metric): Promise<Release> {
    let user: { id: string; plan: Plan };
    let used: number | null;
    const limit = (plan: Plan) => this.limits(plan)[metric];
    try {
      user = await this.repo.ensureUser(clerkId);
      // Un límite de 0 (plan sin cupo) se rechaza sin tocar el contador.
      used = limit(user.plan) >= 1 ? await this.repo.consume(user.id, metric, limit(user.plan)) : null;
    } catch (err) {
      console.error('Cuota: no se pudo leer o actualizar el contador (se permite el uso):', err);
      return NOOP;
    }
    if (used === null) {
      throw new QuotaExceededError(MESSAGES[metric](limit(user.plan)), await this.snapshotFor(user), this.secondsUntilReset());
    }
    return async () => {
      try {
        await this.repo.refund(user.id, metric);
      } catch (err) {
        console.error('Cuota: no se pudo devolver el uso:', err);
      }
    };
  }

  async status(clerkId: string): Promise<UsageSnapshot> {
    return this.snapshotFor(await this.repo.ensureUser(clerkId));
  }

  private async snapshotFor(user: { id: string; plan: Plan }): Promise<UsageSnapshot> {
    const used = await this.repo.usedToday(user.id);
    const limits = this.limits(user.plan);
    const cuotas = Object.fromEntries(
      METRICS.map((m) => [m, { usados: Math.min(used[m], limits[m]), limite: limits[m], restantes: Math.max(limits[m] - used[m], 0) }])
    ) as UsageSnapshot['cuotas'];
    return { plan: user.plan, cuotas, reinicia: nextResetIso(this.now()) };
  }

  private secondsUntilReset(): number {
    return Math.max(1, Math.ceil((new Date(nextResetIso(this.now())).getTime() - this.now().getTime()) / 1000));
  }
}
