import { mapOpenFoodFactsCategory, splitProductName } from './identify.js';
import type { ProductIdentification } from '../productIdentification.js';

type FetchFn = typeof fetch;

export interface EanStoreHit {
  tienda: string;
  titulo: string;
  marca: string;
  categorias: string[];
  /** null = la tienda tiene el producto pero sin stock/precio online. */
  precio: number | null;
  url: string;
}

interface VtexItem {
  ean?: string;
  sellers?: Array<{ commertialOffer?: { Price: number; IsAvailable: boolean } }>;
}

interface VtexProduct {
  productName?: string;
  brand?: string;
  link?: string;
  categories?: string[];
  items?: VtexItem[];
}

/**
 * Busca un producto por su código EAN en una tienda VTEX (Plaza Vea, Wong, Metro, Oechsle, Promart).
 * A diferencia de buscar por nombre, la coincidencia es exacta: el mismo código es el mismo producto.
 * Devuelve null si la tienda no lo tiene; lanza si la tienda no responde.
 */
export async function searchStoreByEan(
  tienda: string,
  baseUrl: string,
  ean: string,
  fetchFn: FetchFn = fetch,
  timeoutMs = 5000
): Promise<EanStoreHit | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let products: unknown;
  try {
    const response = await fetchFn(`${baseUrl}/api/catalog_system/pub/products/search?fq=alternateIds_Ean:${ean}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'ComparadorPreciosPeru/1.0' },
    });
    if (!response.ok) {
      throw new Error(`${tienda} respondió con estado ${response.status}`);
    }
    products = await response.json();
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`${tienda}: tiempo de espera agotado (${timeoutMs}ms)`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (!Array.isArray(products)) {
    throw new Error(`${tienda} devolvió una respuesta inesperada`);
  }

  for (const product of products as VtexProduct[]) {
    const item = product.items?.find((i) => i.ean === ean);
    if (!item || !product.productName) continue;
    const offer = item.sellers?.map((s) => s.commertialOffer).find((o) => o?.IsAvailable && o.Price > 0);
    return {
      tienda,
      titulo: product.productName,
      marca: product.brand ?? '',
      categorias: product.categories ?? [],
      precio: offer ? offer.Price : null,
      url: product.link ?? baseUrl,
    };
  }
  return null;
}

/**
 * Respaldo cuando ninguna tienda tiene el código: la base abierta Open Food Facts. Su cobertura de
 * productos peruanos es baja (en una prueba con 30 códigos reales dio ~23 %), por eso va al final.
 */
export async function lookupOpenFoodFacts(ean: string, fetchFn: FetchFn = fetch, timeoutMs = 4000): Promise<ProductIdentification | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(
      `https://world.openfoodfacts.org/api/v2/product/${ean}.json?fields=product_name,brands,quantity,categories_tags`,
      { signal: controller.signal, headers: { Accept: 'application/json', 'User-Agent': 'ComparadorPreciosPeru/1.0 (proyecto universitario)' } }
    );
    if (!response.ok) return null;
    const body = (await response.json()) as {
      status?: number;
      product?: { product_name?: string; brands?: string; quantity?: string; categories_tags?: string[] };
    };
    const product = body.product;
    if (body.status !== 1 || !product?.product_name?.trim()) return null;

    const marca = (product.brands ?? '').split(',')[0].trim();
    const { nombre, presentacion } = splitProductName(product.product_name, marca);
    return {
      marca,
      nombre,
      presentacion: presentacion || (product.quantity ?? '').replace(/\s+/g, '').toLowerCase(),
      categoria: mapOpenFoodFactsCategory(product.categories_tags ?? []),
      tipo: '',
      // Es una base colaborativa y puede tener errores: no es tan seguro como un código leído en una tienda.
      confianza: 0.7,
    };
  } catch {
    return null; // es solo un respaldo: si falla, se sigue como «no encontrado»
  } finally {
    clearTimeout(timer);
  }
}
