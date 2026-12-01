import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const { handleScanMock } = vi.hoisted(() => ({
  handleScanMock: vi.fn(),
}));
const { authenticateMock } = vi.hoisted(() => ({
  authenticateMock: vi.fn(),
}));
const { getUsageMock } = vi.hoisted(() => ({
  getUsageMock: vi.fn(),
}));

vi.mock('../lib/scanHandler', () => ({
  handleScan: handleScanMock,
}));
vi.mock('../lib/auth', () => ({
  authenticate: authenticateMock,
}));
vi.mock('../lib/usage/runtime', () => ({
  getUsage: getUsageMock,
}));

import handler from '../api/scan';
import { ValidationError, IdentificationError } from '../lib/errors';

function createMockRes() {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      res.headers[name] = value;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res as unknown as VercelResponse & { statusCode: number; body: unknown; headers: Record<string, string> };
}

function createMockReq(method: string, body: unknown): VercelRequest {
  return { method, body } as VercelRequest;
}

describe('POST /api/scan', () => {
  beforeEach(() => {
    handleScanMock.mockReset();
    authenticateMock.mockReset();
    authenticateMock.mockResolvedValue({ clerkId: 'user_test' });
    getUsageMock.mockReset();
    getUsageMock.mockReturnValue(null); // sin contador: el cupo no interviene en las pruebas anteriores
  });

  it('responde 405 si el método no es POST', async () => {
    const req = createMockReq('GET', {});
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(405);
    expect(res.body).toEqual({ error: 'Método no permitido. Usa POST.' });
  });

  it('responde 401 si no está autenticado', async () => {
    authenticateMock.mockResolvedValue(null);
    const req = createMockReq('POST', { image: 'data:image/jpeg;base64,ABC' });
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'No autenticado. Inicia sesión para escanear.' });
    expect(handleScanMock).not.toHaveBeenCalled();
  });

  it('responde 200 con la identificación en éxito', async () => {
    const identification = { marca: 'Gloria', nombre: 'Leche', presentacion: '400g', categoria: 'abarrotes', confianza: 0.9 };
    handleScanMock.mockResolvedValue({ identification });
    const req = createMockReq('POST', { image: 'data:image/jpeg;base64,ABC' });
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ identification });
  });

  it('responde 400 si handleScan lanza ValidationError', async () => {
    handleScanMock.mockRejectedValue(new ValidationError('campo inválido'));
    const req = createMockReq('POST', {});
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: 'campo inválido' });
  });

  it('responde 502 si handleScan lanza IdentificationError', async () => {
    handleScanMock.mockRejectedValue(new IdentificationError('no se pudo identificar'));
    const req = createMockReq('POST', { image: 'data:image/jpeg;base64,ABC' });
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({ error: 'no se pudo identificar' });
  });

  it('responde 500 en cualquier otro error', async () => {
    handleScanMock.mockRejectedValue(new Error('boom'));
    const req = createMockReq('POST', { image: 'data:image/jpeg;base64,ABC' });
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: 'Error interno del servidor.' });
  });
});

describe('POST /api/scan con cupo diario de IA', () => {
  const snapshot = {
    plan: 'free',
    reinicia: '2026-12-01T05:00:00.000Z',
    cuotas: { scan_ia: { usados: 3, limite: 5, restantes: 2 }, insights_ia: { usados: 0, limite: 20, restantes: 20 } },
  };
  const usage = { reserve: vi.fn(), status: vi.fn() };

  beforeEach(() => {
    handleScanMock.mockReset();
    authenticateMock.mockReset();
    authenticateMock.mockResolvedValue({ clerkId: 'user_test' });
    usage.reserve.mockReset();
    usage.status.mockReset();
    usage.status.mockResolvedValue(snapshot);
    getUsageMock.mockReset();
    getUsageMock.mockReturnValue(usage);
  });

  it('responde 429 con el estado del cupo y Retry-After cuando se agotó', async () => {
    const { QuotaExceededError } = await import('../lib/errors');
    handleScanMock.mockRejectedValue(new QuotaExceededError('Llegaste a tu límite', { ...snapshot, cuotas: { ...snapshot.cuotas, scan_ia: { usados: 5, limite: 5, restantes: 0 } } } as never, 3600));
    const res = createMockRes();

    await handler(createMockReq('POST', { image: 'x' }), res);

    expect(res.statusCode).toBe(429);
    expect(res.headers['Retry-After']).toBe('3600');
    expect(res.body).toMatchObject({ codigo: 'cuota_agotada', error: 'Llegaste a tu límite', cuota: { plan: 'free', cuotas: { scan_ia: { restantes: 0 } } } });
  });

  it('agrega el cupo que queda a la respuesta exitosa, para que la app lo actualice sin otra llamada', async () => {
    handleScanMock.mockResolvedValue({ identification: { marca: 'Gloria' }, tiendas: [], busquedaWeb: 'no_aplica' });
    const res = createMockRes();

    await handler(createMockReq('POST', { image: 'x' }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ identification: { marca: 'Gloria' }, cuota: { cuotas: { scan_ia: { restantes: 2 } } } });
  });

  it('le pasa al manejador una forma de apartar cupo a nombre de la persona autenticada', async () => {
    handleScanMock.mockImplementation(async (_body, options) => {
      await options.quota.reserve();
      return { identification: {}, tiendas: [], busquedaWeb: 'no_aplica' };
    });
    usage.reserve.mockResolvedValue(async () => {});

    await handler(createMockReq('POST', { image: 'x' }), createMockRes());

    expect(usage.reserve).toHaveBeenCalledWith('user_test', 'scan_ia');
  });

  it('si el contador falla al informar el cupo, igual responde el escaneo', async () => {
    handleScanMock.mockResolvedValue({ identification: {}, tiendas: [], busquedaWeb: 'no_aplica' });
    usage.status.mockRejectedValue(new Error('base caída'));
    const res = createMockRes();

    await handler(createMockReq('POST', { image: 'x' }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).not.toHaveProperty('cuota');
  });
});
