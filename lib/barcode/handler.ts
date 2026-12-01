import { NotFoundError, UpstreamError, ValidationError } from '../errors.js';
import type { ProductIdentification } from '../productIdentification.js';
import { parseDeviceContext, routeFor, searchStores, type StoreSearchResult, type WebSearchStatus } from '../searchStores.js';
import { CHAINS } from '../stores/nearbyStores.js';
import type { StoreResult } from '../stores/types.js';
import { normalizeGtin } from './ean.js';
import { identificationFromStore } from './identify.js';
import { lookupOpenFoodFacts, searchStoreByEan, type EanStoreHit } from './sources.js';

export interface BarcodeResponseBody {
  identification: ProductIdentification;
  tiendas: StoreResult[];
  busquedaWeb: WebSearchStatus;
  /** De dónde salió la identificación: una tienda (lo normal) o Open Food Facts (respaldo). */
  origen: 'tienda' | 'openfoodfacts';
  codigo: string;
}

export interface BarcodeDeps {
  stores: ReadonlyArray<{ nombre: string; baseUrl: string }>;
  searchByEan: (tienda: string, baseUrl: string, ean: string) => Promise<EanStoreHit | null>;
  lookupOff: (ean: string) => Promise<ProductIdentification | null>;
  searchByName: (identification: ProductIdentification, ahorroBateria: boolean) => Promise<StoreSearchResult>;
}

const defaultDeps: BarcodeDeps = {
  stores: Object.entries(CHAINS).map(([nombre, config]) => ({ nombre, baseUrl: config.baseUrl })),
  searchByEan: (tienda, baseUrl, ean) => searchStoreByEan(tienda, baseUrl, ean),
  lookupOff: (ean) => lookupOpenFoodFacts(ean),
  searchByName: (identification, ahorroBateria) => searchStores(identification, { ahorroBateria }),
};

interface StoreOutcome {
  tienda: string;
  hit: EanStoreHit | null;
  error?: string;
}

function requireObject(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null) {
    throw new ValidationError('El cuerpo de la petición debe ser un objeto JSON.');
  }
  return body as Record<string, unknown>;
}

/** Para nombrar el producto se prefiere la tienda que da marca y el título más completo. */
function bestSource(hits: EanStoreHit[]): EanStoreHit {
  return [...hits].sort((a, b) => Number(Boolean(b.marca)) - Number(Boolean(a.marca)) || b.titulo.length - a.titulo.length)[0];
}

function storeResult(outcome: StoreOutcome): StoreResult {
  if (outcome.error) {
    return { tienda: outcome.tienda, estado: 'error', mensaje: outcome.error };
  }
  const { hit } = outcome;
  if (!hit) {
    return { tienda: outcome.tienda, estado: 'no_encontrado' };
  }
  if (hit.precio === null) {
    return { tienda: outcome.tienda, estado: 'no_encontrado', producto: hit.titulo, url: hit.url, mensaje: 'Sin stock en la tienda online' };
  }
  return { tienda: outcome.tienda, estado: 'encontrado', producto: hit.titulo, precio: hit.precio, url: hit.url };
}

/**
 * Identifica un producto por su código de barras SIN usar IA: busca el código exacto en las tiendas
 * (que además dan el precio) y, si ninguna lo tiene, prueba Open Food Facts y busca por nombre.
 * Cuesta unas pocas consultas HTTP, así que no consume el cupo diario de IA.
 */
export async function handleBarcode(body: unknown, deps: BarcodeDeps = defaultDeps): Promise<BarcodeResponseBody> {
  const { codigo, contexto } = requireObject(body);
  const ean = normalizeGtin(codigo);

  const outcomes: StoreOutcome[] = await Promise.all(
    deps.stores.map(async ({ nombre, baseUrl }): Promise<StoreOutcome> => {
      try {
        return { tienda: nombre, hit: await deps.searchByEan(nombre, baseUrl, ean) };
      } catch (err) {
        return { tienda: nombre, hit: null, error: err instanceof Error ? err.message : 'Error desconocido' };
      }
    })
  );

  const hits = outcomes.flatMap((o) => (o.hit ? [o.hit] : []));
  if (hits.length > 0) {
    const identification = identificationFromStore(bestSource(hits));
    const visible = routeFor(identification.categoria).tiendas;
    // Se muestran las tiendas que corresponden a la categoría y, además, cualquiera que sí lo tenga.
    const tiendas = outcomes.filter((o) => o.hit || visible.includes(o.tienda)).map(storeResult);
    return { identification, tiendas, busquedaWeb: 'no_aplica', origen: 'tienda', codigo: ean };
  }

  if (outcomes.every((o) => o.error)) {
    throw new UpstreamError('No pudimos consultar las tiendas ahora. Intenta de nuevo en unos minutos.');
  }

  const fromOff = await deps.lookupOff(ean);
  if (fromOff) {
    const found = await deps.searchByName(fromOff, parseDeviceContext(contexto).ahorroBateria);
    return { identification: fromOff, ...found, origen: 'openfoodfacts', codigo: ean };
  }

  throw new NotFoundError('No encontramos ese código de barras en las tiendas. Toma una foto del producto para identificarlo.');
}
