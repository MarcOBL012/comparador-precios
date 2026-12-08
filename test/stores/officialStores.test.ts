import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buscarTiendaOficial, officialStoreFor } from '../../lib/stores/officialStores';
import type { ProductQuery } from '../../lib/productIdentification';

const NIKE: ProductQuery = { marca: 'Nike', nombre: 'Air Force 1', presentacion: '', categoria: 'moda', tipo: 'zapatillas' };

function organic(items: Array<{ title: string; link: string }>) {
  return { ok: true, status: 200, json: async () => ({ organic: items }) } as Response;
}

describe('officialStoreFor', () => {
  it('reconoce Nike y Adidas aunque la marca venga con otras palabras o mayúsculas', () => {
    expect(officialStoreFor('NIKE')?.site).toBe('nike.com.pe');
    expect(officialStoreFor('adidas Originals')?.site).toBe('adidas.pe');
  });

  it('no inventa tiendas oficiales para otras marcas', () => {
    expect(officialStoreFor('Gloria')).toBeNull();
    expect(officialStoreFor('')).toBeNull();
  });
});

describe('buscarTiendaOficial', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('busca con site: y devuelve el enlace de la página oficial, sin precio', async () => {
    fetchMock.mockResolvedValue(
      organic([
        { title: 'Zapatillas Nike Air Force 1 07 - Nike Perú', link: 'https://www.nike.com.pe/zapatillas-air-force-1' },
      ])
    );

    const result = await buscarTiendaOficial(NIKE, { apiKey: 'k' });

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).q).toBe('Nike Air Force 1 site:nike.com.pe');
    expect(result).toEqual([
      {
        tienda: 'Nike Perú',
        estado: 'encontrado',
        producto: 'Zapatillas Nike Air Force 1 07 - Nike Perú',
        url: 'https://www.nike.com.pe/zapatillas-air-force-1',
        fuente: 'busqueda_web',
      },
    ]);
  });

  it('ignora resultados de otros dominios aunque Google los mezcle', async () => {
    fetchMock.mockResolvedValue(organic([{ title: 'Zapatillas Nike Air Force 1', link: 'https://www.ripley.com.pe/nike-af1' }]));

    expect(await buscarTiendaOficial(NIKE, { apiKey: 'k' })).toEqual([]);
  });

  it('no gasta una consulta si la marca no tiene tienda oficial conocida', async () => {
    const result = await buscarTiendaOficial({ ...NIKE, marca: 'Gloria' }, { apiKey: 'k' });

    expect(result).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('propaga el error de Serper para que el buscador lo registre', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 429, json: async () => ({}) } as Response);

    await expect(buscarTiendaOficial(NIKE, { apiKey: 'k' })).rejects.toThrow(/429/);
  });
});
