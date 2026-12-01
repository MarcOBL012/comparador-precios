import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuotaExceededError } from '../../lib/errors';
import { limitsFor, nextResetIso } from '../../lib/usage/plans';
import { UsageService } from '../../lib/usage/service';
import { METRICS, type Metric, type Plan, type UsageRepository } from '../../lib/usage/types';

/** Repositorio en memoria con la misma semántica que el de Postgres (apartar solo si hay cupo). */
class MemoryUsage implements UsageRepository {
  plan: Plan = 'free';
  used: Record<Metric, number> = { scan_ia: 0, insights_ia: 0 };
  failWith: Error | null = null;

  async ensureUser() {
    if (this.failWith) throw this.failWith;
    return { id: 'u1', plan: this.plan };
  }
  async consume(_user: string, metric: Metric, limit: number) {
    if (this.used[metric] >= limit) return null;
    this.used[metric] += 1;
    return this.used[metric];
  }
  async refund(_user: string, metric: Metric) {
    this.used[metric] = Math.max(0, this.used[metric] - 1);
  }
  async usedToday() {
    return { ...this.used };
  }
}

const NOW = new Date('2026-11-30T15:00:00Z'); // 10:00 en Lima

describe('plan y reinicio del cupo', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('free: 10 escaneos y 20 consejos al día; premium: 100 y 500', () => {
    expect(limitsFor('free')).toEqual({ scan_ia: 10, insights_ia: 20 });
    expect(limitsFor('premium')).toEqual({ scan_ia: 100, insights_ia: 500 });
  });

  it('los límites se ajustan con variables de entorno; un valor inválido se ignora', () => {
    vi.stubEnv('QUOTA_FREE_SCAN_IA', '8');
    vi.stubEnv('QUOTA_PREMIUM_INSIGHTS_IA', 'muchos');
    expect(limitsFor('free').scan_ia).toBe(8);
    expect(limitsFor('premium').insights_ia).toBe(500);
  });

  it('el cupo se reinicia a la medianoche de Lima (05:00 UTC)', () => {
    expect(nextResetIso(NOW)).toBe('2026-12-01T05:00:00.000Z');
    expect(nextResetIso(new Date('2026-12-01T04:59:00Z'))).toBe('2026-12-01T05:00:00.000Z'); // 23:59 en Lima: falta 1 min
    expect(nextResetIso(new Date('2026-12-01T05:00:00Z'))).toBe('2026-12-02T05:00:00.000Z'); // ya es otro día
  });
});

describe('UsageService', () => {
  let repo: MemoryUsage;
  let service: UsageService;
  beforeEach(() => {
    repo = new MemoryUsage();
    service = new UsageService(repo, () => NOW);
  });

  it('deja usar la IA hasta el límite del plan y luego responde con la cuota agotada', async () => {
    for (let i = 0; i < 10; i++) await service.reserve('clerk_1', 'scan_ia');
    const error = await service.reserve('clerk_1', 'scan_ia').catch((e) => e);

    expect(error).toBeInstanceOf(QuotaExceededError);
    expect(error.message).toMatch(/límite de 10 escaneos/);
    expect(error.message).toMatch(/código de barras/); // le dice qué puede hacer mientras tanto
    expect(error.cuota).toMatchObject({ plan: 'free', reinicia: '2026-12-01T05:00:00.000Z', cuotas: { scan_ia: { usados: 10, limite: 10, restantes: 0 } } });
    expect(error.retryAfterSeconds).toBe(14 * 3600); // de 10:00 a 24:00 en Lima
  });

  it('cada métrica tiene su propio cupo: agotar los escaneos no gasta los consejos', async () => {
    for (let i = 0; i < 10; i++) await service.reserve('clerk_1', 'scan_ia');
    await expect(service.reserve('clerk_1', 'insights_ia')).resolves.toBeTypeOf('function');
  });

  it('si la IA falla se devuelve el uso: un error del servicio no le cuesta cupo a la persona', async () => {
    const release = await service.reserve('clerk_1', 'scan_ia');
    expect(repo.used.scan_ia).toBe(1);
    await release();
    expect(repo.used.scan_ia).toBe(0);
  });

  it('premium tiene un cupo mayor', async () => {
    repo.plan = 'premium';
    for (let i = 0; i < 11; i++) await service.reserve('clerk_1', 'scan_ia'); // con free ya habría fallado
    expect((await service.status('clerk_1')).cuotas.scan_ia).toEqual({ usados: 11, limite: 100, restantes: 89 });
  });

  it('un límite de 0 rechaza sin tocar el contador', async () => {
    const zero = new UsageService(repo, () => NOW, () => ({ scan_ia: 0, insights_ia: 0 }));
    await expect(zero.reserve('clerk_1', 'scan_ia')).rejects.toBeInstanceOf(QuotaExceededError);
    expect(repo.used.scan_ia).toBe(0);
  });

  it('el estado informa plan, uso, límite y restantes de cada métrica', async () => {
    await service.reserve('clerk_1', 'scan_ia');
    await service.reserve('clerk_1', 'scan_ia');
    const status = await service.status('clerk_1');
    expect(status.plan).toBe('free');
    expect(Object.keys(status.cuotas)).toEqual([...METRICS]);
    expect(status.cuotas.scan_ia).toEqual({ usados: 2, limite: 10, restantes: 8 });
    expect(status.cuotas.insights_ia).toEqual({ usados: 0, limite: 20, restantes: 20 });
  });

  it('falla «abierta»: si el contador no responde, deja pasar en vez de tumbar el escaneo', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    repo.failWith = new Error('connection refused');

    const release = await service.reserve('clerk_1', 'scan_ia');

    expect(release).toBeTypeOf('function');
    await expect(release()).resolves.toBeUndefined(); // devolver no hace nada, y tampoco falla
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
