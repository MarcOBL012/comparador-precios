import type { Metric, Plan } from './types.js';

/**
 * Límites diarios por plan. Se pueden ajustar con variables de entorno sin tocar el código
 * (QUOTA_FREE_SCAN_IA, QUOTA_FREE_INSIGHTS_IA, QUOTA_PREMIUM_SCAN_IA, QUOTA_PREMIUM_INSIGHTS_IA).
 *
 * El código de barras NO cuenta: no usa IA, así que escanear por código es ilimitado en cualquier plan.
 * «Premium» no es ilimitado a propósito: un tope alto sigue protegiendo el gasto.
 */
const DEFAULTS: Record<Plan, Record<Metric, number>> = {
  free: { scan_ia: 10, insights_ia: 20 },
  premium: { scan_ia: 100, insights_ia: 500 },
};

function fromEnv(plan: Plan, metric: Metric): number | undefined {
  const raw = process.env[`QUOTA_${plan.toUpperCase()}_${metric.toUpperCase()}`];
  const value = raw === undefined ? NaN : Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

export function limitsFor(plan: Plan): Record<Metric, number> {
  return {
    scan_ia: fromEnv(plan, 'scan_ia') ?? DEFAULTS[plan].scan_ia,
    insights_ia: fromEnv(plan, 'insights_ia') ?? DEFAULTS[plan].insights_ia,
  };
}

/** Medianoche de Lima (UTC-5, sin horario de verano) posterior a `now`, en ISO. */
export function nextResetIso(now: Date): string {
  const lima = new Date(now.getTime() - 5 * 3600 * 1000);
  const nextMidnightLimaAsUtc = Date.UTC(lima.getUTCFullYear(), lima.getUTCMonth(), lima.getUTCDate() + 1);
  return new Date(nextMidnightLimaAsUtc + 5 * 3600 * 1000).toISOString();
}
