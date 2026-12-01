import { describe, expect, it, vi } from 'vitest';
import { hasValidCheckDigit, normalizeGtin } from '../../lib/barcode/ean';
import { handleBarcode, type BarcodeDeps } from '../../lib/barcode/handler';
import { identificationFromStore, mapCategory, mapOpenFoodFactsCategory, splitProductName } from '../../lib/barcode/identify';
import { lookupOpenFoodFacts, searchStoreByEan, type EanStoreHit } from '../../lib/barcode/sources';
import { NotFoundError, UpstreamError, ValidationError } from '../../lib/errors';

// Códigos reales de productos que venden las tiendas peruanas (prefijo 775 = GS1 Perú).
const GLORIA = '7751271034098';
const CUSQUENA = '7753749003353';

describe('código de barras: validación (EAN/UPC/GTIN)', () => {
  it('acepta códigos reales con su dígito verificador', () => {
    expect(hasValidCheckDigit(GLORIA)).toBe(true);
    expect(normalizeGtin(GLORIA)).toBe(GLORIA);
    expect(normalizeGtin(CUSQUENA)).toBe(CUSQUENA);
    expect(normalizeGtin('96385074')).toBe('96385074'); // EAN-8
  });

  it('un UPC-A (12 dígitos) se vuelve EAN-13 anteponiendo un 0; un GTIN-14 que empieza en 0 se recorta', () => {
    expect(normalizeGtin('036000291452')).toBe('0036000291452');
    expect(normalizeGtin('07751271034098')).toBe(GLORIA);
  });

  it('tolera espacios y guiones al escribirlo', () => {
    expect(normalizeGtin(' 775 1271-034098 ')).toBe(GLORIA);
  });

  it('rechaza un dígito verificador incorrecto (lectura errada de la cámara)', () => {
    expect(() => normalizeGtin('7751271034097')).toThrow(/dígito verificador/);
  });

  it('rechaza lo que no es un código: letras, largo raro o un tipo equivocado', () => {
    expect(() => normalizeGtin('77512ABC34098')).toThrow(ValidationError);
    expect(() => normalizeGtin('12345')).toThrow(/8, 12, 13 o 14/);
    expect(() => normalizeGtin(7751271034098)).toThrow(/obligatorio/);
    expect(() => normalizeGtin(undefined)).toThrow(ValidationError);
  });
});

describe('código de barras: nombre y categoría que da la tienda', () => {
  it('separa marca, nombre y presentación', () => {
    expect(splitProductName('Leche Entera UHT GLORIA Bolsa 800ml', 'GLORIA')).toEqual({ nombre: 'Leche Entera UHT Bolsa', presentacion: '800ml' });
  });

  it('quita la marca aunque lleve ñ o tilde y normaliza la presentación', () => {
    expect(splitProductName('Cerveza Cusqueña Negra Lata 355 ML', 'Cusqueña')).toEqual({ nombre: 'Cerveza Negra Lata', presentacion: '355ml' });
    expect(splitProductName('Té Verde Hornimans Caja 25 un', 'Hornimans')).toEqual({ nombre: 'Té Verde Caja', presentacion: '25un' });
  });

  it('sin tamaño en el título deja la presentación vacía; sin marca no quita nada', () => {
    expect(splitProductName('Crema de Leche Gloria', 'Gloria')).toEqual({ nombre: 'Crema de Leche', presentacion: '' });
    expect(splitProductName('Mouse inalámbrico M190', '')).toEqual({ nombre: 'Mouse inalámbrico M190', presentacion: '' });
  });

  it('mapea las categorías de las tiendas a las de la app', () => {
    expect(mapCategory(['/Lácteos y Huevos/Leche/Leche Evaporada/'])).toBe('abarrotes');
    expect(mapCategory(['/Licores/Cervezas/'])).toBe('bebidas');
    expect(mapCategory(['/Cuidado Personal/Cabello/Shampoo/'])).toBe('cuidado_personal');
    expect(mapCategory(['/Limpieza y Hogar/Detergentes/'])).toBe('limpieza'); // limpieza gana a hogar
    expect(mapCategory(['/Tecnología/Celulares/'])).toBe('tecnologia');
    expect(mapCategory(['/Algo desconocido/'])).toBe('otros');
    expect(mapOpenFoodFactsCategory(['en:beverages', 'en:waters'])).toBe('bebidas');
    expect(mapOpenFoodFactsCategory(['en:snacks'])).toBe('abarrotes');
  });

  it('un código leído en una tienda se identifica con confianza total y sin exigir tipo', () => {
    expect(identificationFromStore({ marca: 'GLORIA', titulo: 'Leche Entera UHT GLORIA Bolsa 800ml', categorias: ['/Lácteos/Leche/'] })).toEqual({
      marca: 'GLORIA',
      nombre: 'Leche Entera UHT Bolsa',
      presentacion: '800ml',
      categoria: 'abarrotes',
      tipo: '',
      confianza: 1,
    });
  });
});

const jsonResponse = (body: unknown, init: { ok?: boolean; status?: number } = {}) =>
  ({ ok: init.ok ?? true, status: init.status ?? 200, json: async () => body }) as unknown as Response;
const vtexProduct = (ean: string, price: number | null, overrides: Record<string, unknown> = {}) => ({
  productName: 'Leche Entera UHT GLORIA Bolsa 800ml',
  brand: 'GLORIA',
  link: 'https://www.wong.pe/leche/p',
  categories: ['/Lácteos/Leche/'],
  items: [{ ean, sellers: [{ commertialOffer: { Price: price ?? 0, IsAvailable: price !== null } }] }],
  ...overrides,
});

describe('búsqueda por EAN en una tienda VTEX', () => {
  it('devuelve el producto cuyo EAN coincide exactamente, con su precio', async () => {
    const fetchFn = vi.fn(async (_url: string) => jsonResponse([vtexProduct('999', 1), vtexProduct(GLORIA, 4.5)]));
    const hit = await searchStoreByEan('Wong', 'https://www.wong.pe', GLORIA, fetchFn as never);
    expect(hit).toMatchObject({ tienda: 'Wong', titulo: 'Leche Entera UHT GLORIA Bolsa 800ml', marca: 'GLORIA', precio: 4.5 });
    expect(fetchFn.mock.calls[0][0]).toBe(`https://www.wong.pe/api/catalog_system/pub/products/search?fq=alternateIds_Ean:${GLORIA}`);
  });

  it('si la tienda lo tiene pero sin stock devuelve el producto con precio null', async () => {
    const hit = await searchStoreByEan('Metro', 'https://www.metro.pe', GLORIA, (async () => jsonResponse([vtexProduct(GLORIA, null)])) as never);
    expect(hit).toMatchObject({ precio: null, titulo: expect.any(String) });
  });

  it('devuelve null si la tienda no lo tiene o si ningún producto trae ese EAN', async () => {
    expect(await searchStoreByEan('Wong', 'https://x', GLORIA, (async () => jsonResponse([])) as never)).toBeNull();
    expect(await searchStoreByEan('Wong', 'https://x', GLORIA, (async () => jsonResponse([vtexProduct('555', 2)])) as never)).toBeNull();
  });

  it('lanza si la tienda responde con error, con algo inesperado o no contesta a tiempo', async () => {
    await expect(searchStoreByEan('Wong', 'https://x', GLORIA, (async () => jsonResponse({}, { ok: false, status: 503 })) as never)).rejects.toThrow(/503/);
    await expect(searchStoreByEan('Wong', 'https://x', GLORIA, (async () => jsonResponse({ no: 'es lista' })) as never)).rejects.toThrow(/inesperada/);
    const hanging = (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('abortado'), { name: 'AbortError' }))));
    await expect(searchStoreByEan('Wong', 'https://x', GLORIA, hanging as never, 20)).rejects.toThrow(/tiempo de espera/);
  });
});

describe('respaldo Open Food Facts', () => {
  it('arma la identificación (con confianza menor) desde la ficha del producto', async () => {
    const fetchFn = async () => jsonResponse({ status: 1, product: { product_name: 'Fettuccini Pasta Don Vittorio 500g', brands: 'Don Vittorio, Alicorp', quantity: '500 g', categories_tags: ['en:pastas'] } });
    expect(await lookupOpenFoodFacts('7750243072977', fetchFn as never)).toEqual({
      marca: 'Don Vittorio',
      nombre: 'Fettuccini Pasta',
      presentacion: '500g',
      categoria: 'abarrotes',
      tipo: '',
      confianza: 0.7,
    });
  });

  it('devuelve null si no lo conoce, si falla la red o si responde mal (es solo un respaldo)', async () => {
    expect(await lookupOpenFoodFacts(GLORIA, (async () => jsonResponse({ status: 0 })) as never)).toBeNull();
    expect(await lookupOpenFoodFacts(GLORIA, (async () => jsonResponse({}, { ok: false, status: 500 })) as never)).toBeNull();
    expect(await lookupOpenFoodFacts(GLORIA, (async () => { throw new Error('sin red'); }) as never)).toBeNull();
  });
});

const hit = (tienda: string, precio: number | null, extra: Partial<EanStoreHit> = {}): EanStoreHit => ({
  tienda,
  titulo: 'Leche Entera UHT GLORIA Bolsa 800ml',
  marca: 'GLORIA',
  categorias: ['/Lácteos/Leche/'],
  precio,
  url: `https://${tienda}/p`,
  ...extra,
});

const deps = (overrides: Partial<BarcodeDeps> = {}): BarcodeDeps => ({
  stores: [
    { nombre: 'Plaza Vea', baseUrl: 'https://pv' },
    { nombre: 'Wong', baseUrl: 'https://wong' },
    { nombre: 'Metro', baseUrl: 'https://metro' },
    { nombre: 'Oechsle', baseUrl: 'https://oechsle' },
    { nombre: 'Promart', baseUrl: 'https://promart' },
  ],
  searchByEan: async () => null,
  lookupOff: async () => null,
  searchByName: async () => ({ tiendas: [], busquedaWeb: 'no_aplica' }),
  ...overrides,
});

describe('handleBarcode', () => {
  it('identifica por el código y devuelve el precio de cada tienda que lo tiene, sin usar IA', async () => {
    const result = await handleBarcode(
      { codigo: GLORIA },
      deps({
        searchByEan: async (tienda) => (tienda === 'Wong' ? hit('Wong', 4.5) : tienda === 'Plaza Vea' ? hit('Plaza Vea', 4.2) : null),
      })
    );

    expect(result.origen).toBe('tienda');
    expect(result.codigo).toBe(GLORIA);
    expect(result.identification).toMatchObject({ marca: 'GLORIA', nombre: 'Leche Entera UHT Bolsa', presentacion: '800ml', categoria: 'abarrotes', confianza: 1 });
    expect(result.tiendas.find((t) => t.tienda === 'Wong')).toMatchObject({ estado: 'encontrado', precio: 4.5 });
    expect(result.tiendas.find((t) => t.tienda === 'Plaza Vea')).toMatchObject({ estado: 'encontrado', precio: 4.2 });
    expect(result.tiendas.find((t) => t.tienda === 'Metro')).toEqual({ tienda: 'Metro', estado: 'no_encontrado' });
    // Para abarrotes no se muestran las tiendas de departamento que no lo tienen.
    expect(result.tiendas.map((t) => t.tienda)).toEqual(['Plaza Vea', 'Wong', 'Metro']);
  });

  it('muestra una tienda fuera de la ruta de la categoría si sí lo tiene', async () => {
    const result = await handleBarcode({ codigo: GLORIA }, deps({ searchByEan: async (t) => (t === 'Oechsle' ? hit('Oechsle', 5) : null) }));
    expect(result.tiendas.map((t) => t.tienda)).toContain('Oechsle');
  });

  it('una tienda con el producto pero sin stock cuenta como no encontrada, con el motivo', async () => {
    const result = await handleBarcode({ codigo: GLORIA }, deps({ searchByEan: async (t) => (t === 'Wong' ? hit('Wong', null) : null) }));
    expect(result.tiendas.find((t) => t.tienda === 'Wong')).toMatchObject({ estado: 'no_encontrado', mensaje: expect.stringMatching(/stock/i) });
    expect(result.identification.marca).toBe('GLORIA'); // igual sirve para identificarlo
  });

  it('una tienda que falla no impide el resultado: se marca con error y se sigue con las demás', async () => {
    const result = await handleBarcode(
      { codigo: GLORIA },
      deps({
        searchByEan: async (t) => {
          if (t === 'Metro') throw new Error('Metro respondió con estado 503');
          return t === 'Wong' ? hit('Wong', 4.5) : null;
        },
      })
    );
    expect(result.tiendas.find((t) => t.tienda === 'Metro')).toMatchObject({ estado: 'error', mensaje: expect.stringMatching(/503/) });
    expect(result.tiendas.find((t) => t.tienda === 'Wong')?.estado).toBe('encontrado');
  });

  it('normaliza un UPC-A antes de buscarlo', async () => {
    const searched: string[] = [];
    await handleBarcode({ codigo: '036000291452' }, deps({ searchByEan: async (_t, _b, ean) => { searched.push(ean); return null; } })).catch(() => {});
    expect(new Set(searched)).toEqual(new Set(['0036000291452']));
  });

  it('si ninguna tienda lo tiene, prueba Open Food Facts y busca por nombre (sin IA)', async () => {
    const off = { marca: 'San Jorge', nombre: 'Soda Crackers', presentacion: '', categoria: 'abarrotes' as const, tipo: '', confianza: 0.7 };
    const searchByName = vi.fn(async () => ({ tiendas: [{ tienda: 'Wong', estado: 'encontrado' as const, producto: 'Soda', precio: 1.2, url: 'u' }], busquedaWeb: 'no_aplica' as const }));
    const result = await handleBarcode({ codigo: GLORIA, contexto: { ahorroBateria: true } }, deps({ lookupOff: async () => off, searchByName }));

    expect(result.origen).toBe('openfoodfacts');
    expect(result.identification.confianza).toBe(0.7);
    expect(result.tiendas).toHaveLength(1);
    expect(searchByName).toHaveBeenCalledWith(off, true); // respeta el ahorro de batería
  });

  it('si nadie lo conoce responde «no encontrado» (la app pide una foto)', async () => {
    await expect(handleBarcode({ codigo: GLORIA }, deps())).rejects.toBeInstanceOf(NotFoundError);
  });

  it('si TODAS las tiendas fallan no dice «no encontrado»: es un problema de servicio', async () => {
    const lookupOff = vi.fn(async () => null);
    await expect(
      handleBarcode({ codigo: GLORIA }, deps({ searchByEan: async () => { throw new Error('sin red'); }, lookupOff }))
    ).rejects.toBeInstanceOf(UpstreamError);
    expect(lookupOff).not.toHaveBeenCalled();
  });

  it('rechaza un cuerpo o un código inválido sin consultar nada', async () => {
    const searchByEan = vi.fn(async () => null);
    await expect(handleBarcode(null, deps({ searchByEan }))).rejects.toBeInstanceOf(ValidationError);
    await expect(handleBarcode({ codigo: '7751271034097' }, deps({ searchByEan }))).rejects.toThrow(/verificador/);
    expect(searchByEan).not.toHaveBeenCalled();
  });
});
