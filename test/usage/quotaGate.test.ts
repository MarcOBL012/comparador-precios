import { beforeEach, describe, expect, it, vi } from 'vitest';

const { identifyMock, searchMock, generateMock } = vi.hoisted(() => ({
  identifyMock: vi.fn(),
  searchMock: vi.fn(),
  generateMock: vi.fn(),
}));
vi.mock('../../lib/identifyProduct', () => ({ identifyProduct: identifyMock, MODEL: {} }));
vi.mock('../../lib/searchStores', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/searchStores')>()),
  searchStores: searchMock,
}));
vi.mock('../../lib/productInsights', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/productInsights')>()),
  generateInsights: generateMock,
}));

import { IdentificationError, QuotaExceededError, ValidationError } from '../../lib/errors';
import { handleInsights } from '../../lib/extrasHandler';
import { handleScan } from '../../lib/scanHandler';
import type { UsageSnapshot } from '../../lib/usage/types';

const IMAGE = 'data:image/jpeg;base64,AAAA';
const PRODUCTO = { marca: 'Gloria', nombre: 'Leche', presentacion: '400g', categoria: 'abarrotes', tipo: 'leche evaporada', confianza: 0.9 };
const SNAPSHOT: UsageSnapshot = {
  plan: 'free',
  reinicia: '2026-12-01T05:00:00.000Z',
  cuotas: { scan_ia: { usados: 5, limite: 5, restantes: 0 }, insights_ia: { usados: 0, limite: 20, restantes: 20 } },
};

const gate = () => {
  const release = vi.fn(async () => {});
  const reserve = vi.fn(async () => release);
  return { reserve, release };
};

beforeEach(() => {
  identifyMock.mockReset();
  searchMock.mockReset();
  generateMock.mockReset();
  searchMock.mockResolvedValue({ tiendas: [], busquedaWeb: 'no_aplica' });
});

describe('cupo diario en el escaneo con IA', () => {
  it('aparta un uso antes de llamar a Gemini y lo conserva si todo sale bien', async () => {
    identifyMock.mockResolvedValue(PRODUCTO);
    const { reserve, release } = gate();

    await handleScan({ image: IMAGE }, { quota: { reserve } });

    expect(reserve).toHaveBeenCalledTimes(1);
    expect(reserve.mock.invocationCallOrder[0]).toBeLessThan(identifyMock.mock.invocationCallOrder[0]);
    expect(release).not.toHaveBeenCalled();
  });

  it('si ya no hay cupo no llama a Gemini (ahí está el ahorro)', async () => {
    const reserve = vi.fn(async () => {
      throw new QuotaExceededError('límite', SNAPSHOT, 100);
    });

    await expect(handleScan({ image: IMAGE }, { quota: { reserve } })).rejects.toBeInstanceOf(QuotaExceededError);
    expect(identifyMock).not.toHaveBeenCalled();
    expect(searchMock).not.toHaveBeenCalled();
  });

  it('si Gemini falla devuelve el uso: el error del servicio no le cuesta cupo a la persona', async () => {
    identifyMock.mockRejectedValue(new Error('429 de Google'));
    const { reserve, release } = gate();

    await expect(handleScan({ image: IMAGE }, { quota: { reserve } })).rejects.toBeInstanceOf(IdentificationError);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('una foto inválida se rechaza antes de apartar cupo', async () => {
    const { reserve } = gate();
    await expect(handleScan({ image: 'no-es-una-imagen' }, { quota: { reserve } })).rejects.toBeInstanceOf(ValidationError);
    expect(reserve).not.toHaveBeenCalled();
  });

  it('un resultado de baja confianza sí cuenta: la IA ya se usó', async () => {
    identifyMock.mockResolvedValue({ ...PRODUCTO, confianza: 0.2 });
    const { reserve, release } = gate();

    const result = await handleScan({ image: IMAGE }, { quota: { reserve } });

    expect(result.tiendas).toEqual([]);
    expect(release).not.toHaveBeenCalled();
  });

  it('sin cupo configurado funciona como antes', async () => {
    identifyMock.mockResolvedValue(PRODUCTO);
    await expect(handleScan({ image: IMAGE })).resolves.toMatchObject({ identification: PRODUCTO });
  });
});

describe('cupo diario en los consejos del producto', () => {
  const body = { identification: { marca: 'Gloria', nombre: 'Leche', presentacion: '400g', categoria: 'abarrotes' } };

  it('aparta un uso antes de generar y lo devuelve si la generación falla', async () => {
    generateMock.mockRejectedValue(new Error('Gemini caído'));
    const { reserve, release } = gate();

    await expect(handleInsights(body, { quota: { reserve } })).rejects.toThrow('Gemini caído');
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('si ya no hay cupo no genera nada', async () => {
    const reserve = vi.fn(async () => {
      throw new QuotaExceededError('límite', SNAPSHOT, 100);
    });
    await expect(handleInsights(body, { quota: { reserve } })).rejects.toBeInstanceOf(QuotaExceededError);
    expect(generateMock).not.toHaveBeenCalled();
  });

  it('un cuerpo inválido no gasta cupo', async () => {
    const { reserve } = gate();
    await expect(handleInsights({ identification: {} }, { quota: { reserve } })).rejects.toBeInstanceOf(ValidationError);
    expect(reserve).not.toHaveBeenCalled();
  });
});
