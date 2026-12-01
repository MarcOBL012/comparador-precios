/** Los usos de IA que se miden: una identificación por foto y una generación de consejos. */
export const METRICS = ['scan_ia', 'insights_ia'] as const;
export type Metric = (typeof METRICS)[number];

export type Plan = 'free' | 'premium';

export interface MetricUsage {
  usados: number;
  limite: number;
  restantes: number;
}

/** Lo que la app necesita para mostrar el cupo: plan, uso de hoy y cuándo se reinicia. */
export interface UsageSnapshot {
  plan: Plan;
  cuotas: Record<Metric, MetricUsage>;
  /** Medianoche de Lima, en ISO. */
  reinicia: string;
}

/** Lo que un manejador necesita para respetar el cupo: apartar un uso antes de llamar a la IA y devolverlo si falla. */
export interface QuotaGate {
  reserve(): Promise<() => Promise<void>>;
}

export interface UsageRepository {
  /** Crea a la persona la primera vez y devuelve su id interno y su plan. */
  ensureUser(clerkId: string): Promise<{ id: string; plan: Plan }>;
  /**
   * Suma un uso de HOY de forma atómica solo si no pasa el límite. Devuelve los usos tras sumar, o
   * null si ya estaba en el límite (no se suma nada).
   */
  consume(userId: string, metric: Metric, limit: number): Promise<number | null>;
  /** Devuelve un uso (cuando la llamada a la IA falló y no debe contar). */
  refund(userId: string, metric: Metric): Promise<void>;
  usedToday(userId: string): Promise<Record<Metric, number>>;
}
