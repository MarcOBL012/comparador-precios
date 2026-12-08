import { explainNoMatch, pickBestMatch, type MatchCandidate } from '../matching.js';
import type { ProductQuery } from '../productIdentification.js';
import type { StoreProduct } from './types.js';

interface VtexProduct {
  productName: string;
  brand: string;
  link: string;
  categories?: string[];
  items?: Array<{
    sellers?: Array<{
      commertialOffer?: {
        Price: number;
        IsAvailable: boolean;
      };
    }>;
  }>;
}

interface VtexCandidate extends MatchCandidate {
  precio: number;
  url: string;
}

export interface VtexStoreConfig {
  baseUrl: string;
  storeName: string;
  timeoutMs: number;
}

/** Lo que la tienda devolvió cuando no hubo coincidencia: la app lo muestra en vez de un seco "No disponible". */
export interface SearchDiagnostics {
  motivo?: string;
}

/** Máximo de búsquedas por tienda: la completa y, si no dio nada, dos más cortas (cada una puede tardar hasta timeoutMs). */
const MAX_ATTEMPTS = 3;

/**
 * Frases a probar en la tienda, de la más específica a la más amplia. El buscador de VTEX exige
 * que aparezcan casi todas las palabras: "Nike Air Force 1 blanco" puede no devolver nada y "Nike
 * Air Force" sí, así que se prueba también marca + modelo y marca + tipo antes de rendirse.
 */
export function searchTerms(identification: ProductQuery): string[] {
  const terms: string[] = [];
  const add = (raw: string | undefined) => {
    const term = (raw ?? '').trim().replace(/\s+/g, ' ');
    if (term && !terms.some((existing) => existing.toLowerCase() === term.toLowerCase())) {
      terms.push(term);
    }
  };
  add(`${identification.marca} ${identification.nombre}`);
  if (identification.modelo) {
    add(`${identification.marca} ${identification.modelo}`);
  }
  if (identification.tipo) {
    add(`${identification.marca} ${identification.tipo}`);
  }
  return terms.slice(0, MAX_ATTEMPTS);
}

async function fetchProducts(config: VtexStoreConfig, term: string): Promise<VtexProduct[]> {
  // 20 resultados: con 10, "Gloria Leche evaporada" en Plaza Vea dejaba fuera la única leche evaporada (puesto 13).
  const url = `${config.baseUrl}/api/catalog_system/pub/products/search/${encodeURIComponent(term)}?_from=0&_to=19`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ComparadorPreciosPeru/1.0',
        },
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : undefined;
      if (name === 'AbortError') {
        throw new Error(`${config.storeName}: tiempo de espera agotado (${config.timeoutMs}ms)`);
      }
      throw err;
    }

    if (!response.ok) {
      throw new Error(`${config.storeName} respondió con estado ${response.status}`);
    }

    const body: unknown = await response.json();
    if (!Array.isArray(body)) {
      throw new Error(`${config.storeName} devolvió una respuesta inesperada`);
    }
    return body as VtexProduct[];
  } finally {
    clearTimeout(timeout);
  }
}

function availableCandidates(products: VtexProduct[]): VtexCandidate[] {
  const candidates: VtexCandidate[] = [];
  for (const product of products) {
    const offer = product.items?.[0]?.sellers?.[0]?.commertialOffer;
    if (offer && offer.IsAvailable && offer.Price > 0 && product.productName && product.link) {
      candidates.push({
        productName: product.productName,
        brand: product.brand,
        categories: product.categories,
        precio: offer.Price,
        url: product.link,
      });
    }
  }
  return candidates;
}

export async function searchVtexStore(
  config: VtexStoreConfig,
  identification: ProductQuery,
  diagnostics?: SearchDiagnostics
): Promise<StoreProduct | null> {
  const terms = searchTerms(identification);
  const seenLinks = new Set<string>();
  const seen: VtexCandidate[] = [];
  let productsSeen = 0;

  for (const [index, term] of terms.entries()) {
    let products: VtexProduct[];
    try {
      products = await fetchProducts(config, term);
    } catch (err) {
      // Si la búsqueda completa falla es un error de la tienda; si falla una más corta, nos quedamos con lo que ya se vio.
      if (index === 0) {
        throw err;
      }
      break;
    }
    productsSeen += products.length;
    const candidates = availableCandidates(products);
    const best = pickBestMatch(identification, candidates);
    if (best) {
      return { producto: best.productName, precio: best.precio, url: best.url };
    }
    for (const candidate of candidates) {
      if (!seenLinks.has(candidate.url)) {
        seenLinks.add(candidate.url);
        seen.push(candidate);
      }
    }
  }

  if (diagnostics) {
    diagnostics.motivo = explainStoreMiss(terms[0] ?? '', productsSeen, seen, identification);
  }
  return null;
}

function explainStoreMiss(
  term: string,
  productsSeen: number,
  candidates: VtexCandidate[],
  identification: ProductQuery
): string {
  if (productsSeen === 0) {
    return `La tienda no tiene resultados para «${term}».`;
  }
  if (candidates.length === 0) {
    return `La tienda tiene ${productsSeen === 1 ? '1 producto' : `${productsSeen} productos`} para esa búsqueda, pero sin stock online.`;
  }
  return explainNoMatch(identification, candidates) ?? 'No encontramos una coincidencia.';
}
