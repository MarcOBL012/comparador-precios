import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchTerms, searchVtexStore, type SearchDiagnostics } from '../../lib/stores/vtexSearch';
import type { ProductQuery } from '../../lib/productIdentification';

const CONFIG = { baseUrl: 'https://www.example-store.pe', storeName: 'Tienda Ejemplo', timeoutMs: 5000 };

const ZAPATILLA: ProductQuery = {
  marca: 'Nike',
  nombre: 'Air Force 1 blanco',
  modelo: 'Air Force 1',
  presentacion: 'talla 42',
  categoria: 'moda',
  tipo: 'zapatillas',
};

function product(productName: string, brand: string, price = 399, available = true) {
  return {
    productName,
    brand,
    link: `https://www.example-store.pe/${encodeURIComponent(productName)}/p`,
    items: [{ sellers: [{ commertialOffer: { Price: price, IsAvailable: available } }] }],
  };
}

function reply(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as Response;
}

describe('searchTerms', () => {
  it('va de la frase completa a marca + modelo y marca + tipo, sin repetir', () => {
    expect(searchTerms(ZAPATILLA)).toEqual(['Nike Air Force 1 blanco', 'Nike Air Force 1', 'Nike zapatillas']);
  });

  it('no repite una frase que ya se probó aunque cambien las mayúsculas', () => {
    const leche: ProductQuery = { marca: 'Gloria', nombre: 'Leche evaporada', presentacion: '', categoria: 'abarrotes', tipo: 'leche evaporada' };
    expect(searchTerms(leche)).toEqual(['Gloria Leche evaporada']);
  });

  it('sin modelo ni tipo (escaneos antiguos) solo busca marca + nombre', () => {
    expect(searchTerms({ marca: 'Gloria', nombre: 'Leche', presentacion: '', categoria: 'abarrotes' })).toEqual(['Gloria Leche']);
  });
});

describe('searchVtexStore: reintentos y motivo', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('si la frase completa no devuelve nada, prueba una más corta y encuentra el producto', async () => {
    fetchMock
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([product('Zapatillas Nike Air Force 1 07 Blanco', 'Nike')]));

    const found = await searchVtexStore(CONFIG, ZAPATILLA);

    expect(found?.producto).toBe('Zapatillas Nike Air Force 1 07 Blanco');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('/search/Nike%20Air%20Force%201?');
  });

  it('no sigue buscando cuando ya encontró en la primera frase', async () => {
    fetchMock.mockResolvedValueOnce(reply([product('Zapatillas Nike Air Force 1 Blanco', 'Nike')]));

    await searchVtexStore(CONFIG, ZAPATILLA);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('explica que la tienda no tiene resultados', async () => {
    fetchMock.mockResolvedValue(reply([]));
    const diagnostics: SearchDiagnostics = {};

    const found = await searchVtexStore(CONFIG, ZAPATILLA, diagnostics);

    expect(found).toBeNull();
    expect(diagnostics.motivo).toBe('La tienda no tiene resultados para «Nike Air Force 1 blanco».');
  });

  it('explica que hay productos pero sin stock', async () => {
    fetchMock.mockResolvedValue(reply([product('Zapatillas Nike Air Force 1', 'Nike', 399, false)]));
    const diagnostics: SearchDiagnostics = {};

    await searchVtexStore(CONFIG, ZAPATILLA, diagnostics);

    expect(diagnostics.motivo).toMatch(/sin stock online/);
  });

  it('explica que los productos son de otra marca', async () => {
    fetchMock.mockResolvedValue(reply([product('Zapatillas Puma Smash', 'Puma'), product('Zapatillas Adidas Samba', 'Adidas')]));
    const diagnostics: SearchDiagnostics = {};

    await searchVtexStore(CONFIG, ZAPATILLA, diagnostics);

    expect(diagnostics.motivo).toMatch(/ninguno es de la marca Nike/);
  });

  it('si falla la primera búsqueda es un error de la tienda, pero si falla una de refuerzo se queda con lo visto', async () => {
    fetchMock.mockRejectedValueOnce(new Error('caída'));
    await expect(searchVtexStore(CONFIG, ZAPATILLA)).rejects.toThrow('caída');

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(reply([])).mockRejectedValueOnce(new Error('caída'));
    const diagnostics: SearchDiagnostics = {};
    await expect(searchVtexStore(CONFIG, ZAPATILLA, diagnostics)).resolves.toBeNull();
    expect(diagnostics.motivo).toMatch(/no tiene resultados/);
  });
});
