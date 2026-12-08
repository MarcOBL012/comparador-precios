/**
 * Interruptor de circuito: si una dependencia externa (una tienda, Serper, FCM) falla varias veces
 * seguidas, deja de llamarla un rato en vez de hacer esperar a cada petición hasta su timeout.
 *
 *   cerrado ──(N fallos seguidos)──▶ abierto ──(pasa el enfriamiento)──▶ semiabierto
 *      ▲                                                                      │
 *      └────────────(la llamada de prueba sale bien)──────────────────────────┘
 *                     (si la prueba falla, vuelve a «abierto»)
 *
 * El estado vive en la memoria de cada instancia de la función serverless: no se comparte entre
 * instancias, pero tampoco hace falta — cada instancia aprende sola en pocas llamadas, y una tienda
 * caída se deja de esperar hasta que se recupere.
 */
export type BreakerState = 'cerrado' | 'abierto' | 'semiabierto';

export class CircuitOpenError extends Error {
  constructor(readonly breaker: string, readonly reintentarEnMs: number) {
    super(`${breaker}: circuito abierto, se reintentará en ${Math.ceil(reintentarEnMs / 1000)} s`);
    this.name = 'CircuitOpenError';
  }
}

export interface BreakerOptions {
  /** Fallos consecutivos que abren el circuito. */
  failureThreshold?: number;
  /** Cuánto espera abierto antes de dejar pasar una llamada de prueba. */
  cooldownMs?: number;
  now?: () => number;
}

export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;
  private probing = false;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;

  constructor(readonly name: string, options: BreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 3;
    this.cooldownMs = options.cooldownMs ?? 30_000;
    this.now = options.now ?? Date.now;
  }

  get state(): BreakerState {
    if (this.openedAt === null) return 'cerrado';
    return this.now() - this.openedAt >= this.cooldownMs ? 'semiabierto' : 'abierto';
  }

  async run<T>(call: () => Promise<T>): Promise<T> {
    const state = this.state;
    if (state === 'abierto' || (state === 'semiabierto' && this.probing)) {
      // Abierto, o semiabierto con una prueba ya en curso: solo una llamada prueba la dependencia.
      throw new CircuitOpenError(this.name, Math.max(0, this.cooldownMs - (this.now() - (this.openedAt ?? 0))));
    }
    const isProbe = state === 'semiabierto';
    if (isProbe) this.probing = true;
    try {
      const result = await call();
      this.failures = 0;
      this.openedAt = null;
      return result;
    } catch (err) {
      this.failures += 1;
      if (isProbe || this.failures >= this.failureThreshold) {
        this.openedAt = this.now();
      }
      throw err;
    } finally {
      if (isProbe) this.probing = false;
    }
  }

  reset(): void {
    this.failures = 0;
    this.openedAt = null;
    this.probing = false;
  }
}

/** Un interruptor por dependencia, creado la primera vez que se nombra. */
export class BreakerRegistry {
  private readonly breakers = new Map<string, CircuitBreaker>();

  constructor(private readonly options: BreakerOptions = {}) {}

  get(name: string): CircuitBreaker {
    let breaker = this.breakers.get(name);
    if (!breaker) {
      breaker = new CircuitBreaker(name, this.options);
      this.breakers.set(name, breaker);
    }
    return breaker;
  }

  /** Estado de todos, para mostrarlo en las estadísticas. */
  states(): Record<string, BreakerState> {
    return Object.fromEntries([...this.breakers].map(([name, breaker]) => [name, breaker.state]));
  }

  reset(): void {
    for (const breaker of this.breakers.values()) breaker.reset();
  }
}

/** Interruptores de la API: tiendas y búsqueda web. */
export const breakers = new BreakerRegistry();
