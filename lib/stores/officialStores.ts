import { pickBestMatch } from '../matching.js';
import type { ProductQuery } from '../productIdentification.js';
import { storeKey } from './googleShopping.js';
import type { StoreResult } from './types.js';

const SERPER_SEARCH_URL = 'https://google.serper.dev/search';

/**
 * Tiendas oficiales de marca que no exponen un catálogo consultable (Adidas bloquea las consultas
 * automáticas y Nike usa otra plataforma), así que no hay precio directo: se busca su página con
 * Google (`site:`) y se muestra el enlace, igual que el último recurso de googleSearch.ts.
 */
const OFFICIAL_STORES: ReadonlyArray<{ marca: string; tienda: string; site: string }> = [
  { marca: 'nike', tienda: 'Nike Perú', site: 'nike.com.pe' },
  { marca: 'adidas', tienda: 'Adidas Perú', site: 'adidas.pe' },
];

export function officialStoreFor(marca: string): { tienda: string; site: string } | null {
  const key = storeKey(marca);
  return OFFICIAL_STORES.find((store) => key.includes(store.marca)) ?? null;
}

interface OrganicItem {
  title?: string;
  link?: string;
}

export interface OfficialStoreOptions {
  apiKey: string;
  timeoutMs?: number;
}

export async function buscarTiendaOficial(
  identification: ProductQuery,
  { apiKey, timeoutMs = 8000 }: OfficialStoreOptions
): Promise<StoreResult[]> {
  const official = officialStoreFor(identification.marca);
  if (!official) {
    return [];
  }
  const q = `${identification.marca} ${identification.nombre} site:${official.site}`.replace(/\s+/g, ' ').trim();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let items: OrganicItem[];
  try {
    const response = await fetch(SERPER_SEARCH_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q, gl: 'pe', hl: 'es' }),
    });
    if (!response.ok) {
      throw new Error(`Serper (tienda oficial) respondió con estado ${response.status}`);
    }
    const body = (await response.json()) as { organic?: OrganicItem[] };
    items = Array.isArray(body.organic) ? body.organic : [];
  } finally {
    clearTimeout(timeout);
  }

  // Solo páginas del sitio oficial: `site:` no es una garantía, Google a veces mezcla otros dominios.
  const candidates = items
    .filter((item): item is { title: string; link: string } => Boolean(item.title && item.link))
    .filter((item) => {
      try {
        const host = new URL(item.link).hostname.replace(/^www\./, '');
        return host === official.site || host.endsWith(`.${official.site}`);
      } catch {
        return false;
      }
    })
    .map((item) => ({ productName: item.title, brand: identification.marca, link: item.link }));

  const best = pickBestMatch(identification, candidates);
  if (!best) {
    return [];
  }
  return [{ tienda: official.tienda, estado: 'encontrado', producto: best.productName, url: best.link, fuente: 'busqueda_web' }];
}
