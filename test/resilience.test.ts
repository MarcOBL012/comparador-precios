import { beforeEach, describe, expect, it } from 'vitest';
import { BreakerRegistry, CircuitBreaker, CircuitOpenError } from '../lib/resilience/circuitBreaker';

let now: number;
const breaker = (options = {}) => new CircuitBreaker('tienda', { failureThreshold: 3, cooldownMs: 30_000, now: () => now, ...options });
const fail = () => Promise.reject(new Error('caída'));
const succeed = () => Promise.resolve('ok');

beforeEach(() => {
  now = 1_000_000;
});

describe('CircuitBreaker', () => {
  it('cerrado: deja pasar las llamadas y devuelve su resultado', async () => {
    const b = breaker();
    await expect(b.run(succeed)).resolves.toBe('ok');
    expect(b.state).toBe('cerrado');
  });

  it('se abre tras N fallos seguidos y deja de llamar a la dependencia', async () => {
    const b = breaker();
    for (let i = 0; i < 3; i++) await expect(b.run(fail)).rejects.toThrow('caída');
    expect(b.state).toBe('abierto');

    let called = false;
    await expect(
      b.run(async () => {
        called = true;
      })
    ).rejects.toBeInstanceOf(CircuitOpenError);
    expect(called).toBe(false);
  });

  it('un éxito en medio reinicia la cuenta: los fallos deben ser seguidos', async () => {
    const b = breaker();
    await expect(b.run(fail)).rejects.toThrow();
    await expect(b.run(fail)).rejects.toThrow();
    await b.run(succeed);
    await expect(b.run(fail)).rejects.toThrow();
    await expect(b.run(fail)).rejects.toThrow();
    expect(b.state).toBe('cerrado');
  });

  it('pasado el enfriamiento deja pasar UNA llamada de prueba; si sale bien, se cierra', async () => {
    const b = breaker();
    for (let i = 0; i < 3; i++) await expect(b.run(fail)).rejects.toThrow();
    now += 30_000;
    expect(b.state).toBe('semiabierto');

    await expect(b.run(succeed)).resolves.toBe('ok');
    expect(b.state).toBe('cerrado');
  });

  it('si la llamada de prueba falla, vuelve a abrirse con un enfriamiento nuevo', async () => {
    const b = breaker();
    for (let i = 0; i < 3; i++) await expect(b.run(fail)).rejects.toThrow();
    now += 30_000;

    await expect(b.run(fail)).rejects.toThrow('caída');
    expect(b.state).toBe('abierto');
    now += 29_000;
    expect(b.state).toBe('abierto');
    now += 1_000;
    expect(b.state).toBe('semiabierto');
  });

  it('mientras una prueba está en curso, las demás llamadas siguen rechazadas', async () => {
    const b = breaker();
    for (let i = 0; i < 3; i++) await expect(b.run(fail)).rejects.toThrow();
    now += 30_000;

    let release!: () => void;
    const probe = b.run(
      () =>
        new Promise<string>((resolve) => {
          release = () => resolve('ok');
        })
    );
    await expect(b.run(succeed)).rejects.toBeInstanceOf(CircuitOpenError);
    release();
    await expect(probe).resolves.toBe('ok');
  });

  it('el error de circuito abierto dice cuánto falta', async () => {
    const b = breaker();
    for (let i = 0; i < 3; i++) await expect(b.run(fail)).rejects.toThrow();
    now += 10_000;
    const error = await b.run(succeed).catch((e) => e);
    expect(error).toBeInstanceOf(CircuitOpenError);
    expect(error.reintentarEnMs).toBe(20_000);
    expect(error.message).toContain('20 s');
  });
});

describe('BreakerRegistry', () => {
  it('da el mismo interruptor para el mismo nombre y resume sus estados', async () => {
    const registry = new BreakerRegistry({ failureThreshold: 1, now: () => now });
    expect(registry.get('a')).toBe(registry.get('a'));
    await expect(registry.get('a').run(fail)).rejects.toThrow();
    registry.get('b');
    expect(registry.states()).toEqual({ a: 'abierto', b: 'cerrado' });
    registry.reset();
    expect(registry.states()).toEqual({ a: 'cerrado', b: 'cerrado' });
  });
});
