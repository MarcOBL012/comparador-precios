import { CATEGORIAS, type Categoria, type ProductQuery } from './productIdentification.js';
import { buscarLinkComoUltimoRecurso } from './stores/googleSearch.js';
import { buscarEnGoogleShopping, storeKey } from './stores/googleShopping.js';
import { buscarMetro } from './stores/metro.js';
import { buscarOechsle } from './stores/oechsle.js';
import { buscarPlazaVea } from './stores/plazaVea.js';
import { buscarPromart } from './stores/promart.js';
import { breakers, CircuitOpenError } from './resilience/circuitBreaker.js';
import { buscarShopstar } from './stores/shopstar.js';
import { buscarTiendaOficial } from './stores/officialStores.js';
import type { SearchDiagnostics } from './stores/vtexSearch.js';
import { buscarWong } from './stores/wong.js';
import type { StoreProduct, StoreResult } from './stores/types.js';

type DirectSearch = (query: ProductQuery, diagnostics?: SearchDiagnostics) => Promise<StoreProduct | null>;

const DIRECT_STORES: Record<string, DirectSearch> = {
  'Plaza Vea': buscarPlazaVea,
  Wong: buscarWong,
  Metro: buscarMetro,
  Oechsle: buscarOechsle,
  Promart: buscarPromart,
  Shopstar: buscarShopstar,
};

interface Route {
  tiendas: string[];
  /** Google Shopping no lista abarrotes en Perú (verificado: 0 resultados), así que ahí no se gasta la consulta. */
  web: boolean;
}

// Solo "abarrotes" fue verificado sin resultados en Google Shopping Perú. Bebidas/limpieza/cuidado
// personal SÍ consultan Serper: una marca local que ninguna de las tres cadenas tiene en su catálogo
// (ej. una bebida que solo vende una tienda pequeña) igual debe aparecer con lo que salga ahí.
const SUPERMERCADOS: Route = { tiendas: ['Plaza Vea', 'Wong', 'Metro'], web: false };
const SUPERMERCADOS_CON_WEB: Route = { tiendas: ['Plaza Vea', 'Wong', 'Metro'], web: true };
const TIENDAS_POR_DEPARTAMENTO: Route = { tiendas: ['Plaza Vea', 'Oechsle', 'Promart', 'Shopstar'], web: true };

// Qué se busca y dónde. Plaza Vea y Shopstar venden calzado y ropa de marca (Nike, Adidas, Puma...);
// Oechsle suma moda general. Las tiendas oficiales de marca (Nike, Adidas) se agregan aparte por
// enlace, ver stores/officialStores.ts.
export const ROUTES: Record<Categoria, Route> = {
  abarrotes: SUPERMERCADOS,
  bebidas: SUPERMERCADOS_CON_WEB,
  limpieza: SUPERMERCADOS_CON_WEB,
  cuidado_personal: SUPERMERCADOS_CON_WEB,
  tecnologia: TIENDAS_POR_DEPARTAMENTO,
  electrohogar: TIENDAS_POR_DEPARTAMENTO,
  hogar: { tiendas: ['Promart', 'Oechsle', 'Plaza Vea'], web: true },
  ferreteria: { tiendas: ['Promart', 'Oechsle'], web: true },
  moda: { tiendas: ['Oechsle', 'Shopstar', 'Plaza Vea'], web: true },
  juguetes: { tiendas: ['Oechsle', 'Plaza Vea', 'Shopstar'], web: true },
  otros: TIENDAS_POR_DEPARTAMENTO,
};

export function isCategoria(value: unknown): value is Categoria {
  return typeof value === 'string' && (CATEGORIAS as readonly string[]).includes(value);
}

/**
 * Tiendas para una o más categorías. Con dos (la que eligió la persona y la que vio Gemini)
 * se consultan las de ambas: un chip mal marcado no debe dejar sin resultados.
 */
export function routeFor(...categorias: string[]): Route {
  const routes = [...new Set(categorias)].map((c) => (isCategoria(c) ? ROUTES[c] : ROUTES.otros));
  return {
    tiendas: [...new Set(routes.flatMap((r) => r.tiendas))],
    web: routes.some((r) => r.web),
  };
}

export interface DeviceContext {
  ahorroBateria: boolean;
}

/** El contexto es informativo: si llega mal formado se ignora en vez de rechazar el escaneo. */
export function parseDeviceContext(raw: unknown): DeviceContext {
  const ahorroBateria =
    typeof raw === 'object' && raw !== null && (raw as { ahorroBateria?: unknown }).ahorroBateria === true;
  return { ahorroBateria };
}

export type WebSearchStatus = 'realizada' | 'omitida_por_bateria' | 'no_aplica' | 'error';

export interface StoreSearchResult {
  tiendas: StoreResult[];
  busquedaWeb: WebSearchStatus;
  /** Solo cuando ninguna tienda tuvo el producto: por qué y qué probar (ver explainEmpty). */
  sinResultados?: string;
}

/**
 * Google Shopping primero (precio estructurado); si no encuentra nada, una búsqueda web normal
 * como último recurso, solo para dar un link en vez de dejar el escaneo sin nada (ver
 * lib/stores/googleSearch.ts). Un error en cualquiera de las dos marca 'error' — igual que antes.
 */
async function searchWeb(query: ProductQuery, tiendasExcluidas: string[], apiKey: string): Promise<StoreResult[] | null> {
  try {
    // La tienda oficial (Nike, Adidas) se busca a la par: no depende de que Shopping tenga algo.
    const serper = breakers.get('serper');
    const [shopping, oficial] = await Promise.all([
      serper.run(() => buscarEnGoogleShopping(query, { apiKey, excluir: tiendasExcluidas })),
      buscarTiendaOficial(query, { apiKey }).catch((err) => {
        console.error('Búsqueda de tienda oficial falló:', err);
        return [] as StoreResult[];
      }),
    ]);
    const conEnlaceOficial = (resultados: StoreResult[]): StoreResult[] => {
      const yaEsta = (tienda: string) => resultados.some((r) => storeKey(r.tienda) === storeKey(tienda));
      return [...resultados, ...oficial.filter((r) => !yaEsta(r.tienda))];
    };
    if (shopping.length > 0) {
      return conEnlaceOficial(shopping);
    }
    const enlaces = await serper.run(() => buscarLinkComoUltimoRecurso(query, { apiKey, excluir: tiendasExcluidas }));
    return conEnlaceOficial(enlaces);
  } catch (err) {
    console.error('Búsqueda web (Serper) falló:', err);
    return null;
  }
}

async function searchDirect(tienda: string, query: ProductQuery): Promise<StoreResult> {
  try {
    const diagnostics: SearchDiagnostics = {};
    // Una tienda caída no hace esperar a cada escaneo hasta su timeout: tras varios fallos seguidos se salta un rato.
    const match = await breakers.get(`tienda:${tienda}`).run(() => DIRECT_STORES[tienda](query, diagnostics));
    if (match === null) {
      return diagnostics.motivo ? { tienda, estado: 'no_encontrado', motivo: diagnostics.motivo } : { tienda, estado: 'no_encontrado' };
    }
    return { tienda, estado: 'encontrado', producto: match.producto, precio: match.precio, url: match.url };
  } catch (err) {
    if (err instanceof CircuitOpenError) {
      return { tienda, estado: 'error', mensaje: 'La tienda no está respondiendo; la volveremos a consultar en unos segundos.' };
    }
    return { tienda, estado: 'error', mensaje: err instanceof Error ? err.message : 'Error desconocido' };
  }
}

/**
 * Cuando ninguna tienda tiene el producto, una sola explicación en vez de varias tarjetas «No
 * disponible» sueltas: qué se consultó, por qué no calzó y qué puede probar la persona.
 */
export function explainEmpty(tiendas: StoreResult[], busquedaWeb: WebSearchStatus, webAplicaba: boolean): string | undefined {
  if (tiendas.some((t) => t.estado === 'encontrado')) {
    return undefined;
  }
  const directas = tiendas.filter((t) => t.fuente === undefined);
  const consultadas = directas.map((t) => t.tienda);
  const motivo = directas.find((t) => t.estado === 'no_encontrado' && t.motivo)?.motivo;
  const partes: string[] = [];
  partes.push(
    consultadas.length > 0
      ? `Consultamos ${consultadas.join(', ')} y ninguna tiene este producto.`
      : 'No había tiendas para consultar con esta categoría.'
  );
  if (motivo) {
    partes.push(motivo);
  }
  if (busquedaWeb === 'omitida_por_bateria') {
    partes.push('Omitimos la búsqueda en Google para ahorrar batería: con más carga puede encontrar más tiendas.');
  } else if (busquedaWeb === 'error') {
    partes.push('La búsqueda en Google falló; reintenta en unos minutos.');
  } else if (webAplicaba && busquedaWeb === 'realizada') {
    partes.push('Tampoco apareció en Google Shopping.');
  } else if (!webAplicaba) {
    partes.push('Para esta categoría Google Shopping no lista precios en Perú, por eso no se consultó.');
  }
  partes.push('Prueba escaneando el código de barras, o confirma la marca y el modelo para buscar de nuevo.');
  return partes.join(' ');
}

export interface SearchOptions {
  /** Categoría que la persona marcó antes de la foto; se suma a la que identificó Gemini. */
  categoriaElegida?: Categoria | null;
  /** null = sin búsqueda web. Por defecto se lee SERPER_API_KEY del entorno. */
  serperApiKey?: string | null;
}

export async function searchStores(
  query: ProductQuery,
  context: DeviceContext,
  options: SearchOptions = {}
): Promise<StoreSearchResult> {
  const serperApiKey = options.serperApiKey === undefined ? process.env.SERPER_API_KEY : options.serperApiKey;
  const route = options.categoriaElegida
    ? routeFor(options.categoriaElegida, query.categoria)
    : routeFor(query.categoria);

  // Con batería baja el celular espera con la radio encendida: la búsqueda web es la más lenta, se omite.
  let busquedaWeb: WebSearchStatus = 'no_aplica';
  if (route.web && serperApiKey) {
    busquedaWeb = context.ahorroBateria ? 'omitida_por_bateria' : 'realizada';
  }

  const [directas, web] = await Promise.all([
    Promise.all(route.tiendas.map((tienda) => searchDirect(tienda, query))),
    busquedaWeb === 'realizada' ? searchWeb(query, route.tiendas, serperApiKey!) : Promise.resolve([]),
  ]);

  const todas = web === null ? directas : [...directas, ...web];
  const estadoWeb: WebSearchStatus = web === null ? 'error' : busquedaWeb;
  const sinResultados = explainEmpty(todas, estadoWeb, route.web);
  return sinResultados ? { tiendas: todas, busquedaWeb: estadoWeb, sinResultados } : { tiendas: todas, busquedaWeb: estadoWeb };
}
