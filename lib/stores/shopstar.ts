import { searchVtexStore, type SearchDiagnostics } from './vtexSearch.js';
import type { ProductQuery } from '../productIdentification.js';
import type { StoreProduct } from './types.js';

/** Shopstar (Intercorp) vende moda, calzado deportivo, tecnología y hogar de muchas marcas (Nike, Adidas, Puma...). */
export function buscarShopstar(identification: ProductQuery, diagnostics?: SearchDiagnostics): Promise<StoreProduct | null> {
  return searchVtexStore(
    { baseUrl: 'https://www.shopstar.pe', storeName: 'Shopstar', timeoutMs: 5000 },
    identification,
    diagnostics
  );
}
