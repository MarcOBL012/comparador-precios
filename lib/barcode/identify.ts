import type { Categoria, ProductIdentification } from '../productIdentification.js';

const strip = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// El orden importa: "Limpieza y Hogar" debe caer en limpieza antes que en hogar.
const CATEGORY_RULES: Array<[RegExp, Categoria]> = [
  [/bebida|gaseosa|cerveza|licor|vino|pisco|agua|jugo|energizante|refresco/, 'bebidas'],
  [/limpieza|detergente|lavavajilla|desinfect|suavizante|lejia|papeles/, 'limpieza'],
  [/cuidado personal|higiene|belleza|shampoo|cabello|farmacia|salud|panal|bebes?/, 'cuidado_personal'],
  [/tecnologia|celular|smartphone|computo|laptop|audio|televisor|gaming|videojuego/, 'tecnologia'],
  [/electrohogar|electrodomestico|refrigerad|lavadora|licuadora|linea blanca|microondas/, 'electrohogar'],
  [/ferreteria|herramienta|construccion|pintura|jardin/, 'ferreteria'],
  [/moda|ropa|calzado|zapatilla/, 'moda'],
  [/juguete|jugueteria|juegos/, 'juguetes'],
  [/hogar|mueble|decoracion|cocina|dormitorio|organizacion/, 'hogar'],
  [/abarrotes|lacteos|huevos|carnes|aves|pescado|fruta|verdura|panaderia|congelad|snack|despensa|desayuno|conserva|alimento/, 'abarrotes'],
];

/** Categoría de nuestra app a partir de las rutas de categoría de la tienda (p. ej. "/Lácteos y Huevos/Leche/"). */
export function mapCategory(categories: readonly string[]): Categoria {
  const text = strip(categories.join(' '));
  for (const [pattern, category] of CATEGORY_RULES) {
    if (pattern.test(text)) return category;
  }
  return 'otros';
}

// Open Food Facts etiqueta en inglés ("en:beverages"); es casi todo comida, así que el valor por defecto es abarrotes.
const OFF_RULES: Array<[RegExp, Categoria]> = [
  [/beverage|drink|water|beer|wine|juice|soda/, 'bebidas'],
  [/cleaning|detergent|household/, 'limpieza'],
  [/cosmetic|hygiene|shampoo|beauty|personal-care/, 'cuidado_personal'],
];

export function mapOpenFoodFactsCategory(tags: readonly string[]): Categoria {
  const text = tags.join(' ').toLowerCase();
  for (const [pattern, category] of OFF_RULES) {
    if (pattern.test(text)) return category;
  }
  return 'abarrotes';
}

const SIZE = /(\d+(?:[.,]\d+)?)\s?(ml|lts?|l|kg|gr|g|und|un|unid|uds)\b/i;

/** "800 ML" → "800ml": la presentación sin espacio y con la unidad en minúscula, como se ve en las tiendas. */
function normalizeSize(match: RegExpMatchArray): string {
  return `${match[1].replace(',', '.')}${match[2].toLowerCase()}`;
}

const collapse = (text: string) => text.replace(/\s{2,}/g, ' ').trim();

/**
 * Separa el título que da la tienda ("Leche Entera UHT GLORIA Bolsa 800ml") en nombre y presentación,
 * sin la marca (que va aparte): la app los muestra como «marca nombre presentación».
 */
export function splitProductName(productName: string, brand: string): { nombre: string; presentacion: string } {
  let name = productName;
  if (brand.trim()) {
    const escaped = brand.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Sin `\b`: en JavaScript no considera letra a la «ñ» ni a las vocales con tilde («Cusqueña»).
    name = name.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu'), ' ');
  }
  const size = name.match(SIZE);
  const presentacion = size ? normalizeSize(size) : '';
  if (size) name = name.replace(size[0], ' ');
  return { nombre: collapse(name), presentacion };
}

export interface IdentifiedProduct {
  marca: string;
  titulo: string;
  categorias: readonly string[];
}

/** Identificación de un producto a partir de un código EAN exacto: no hay duda, así que la confianza es 1. */
export function identificationFromStore(product: IdentifiedProduct): ProductIdentification {
  const { nombre, presentacion } = splitProductName(product.titulo, product.marca);
  return {
    marca: product.marca.trim(),
    nombre,
    presentacion,
    categoria: mapCategory(product.categorias),
    // Vacío = no se exige un tipo al volver a buscar el precio (ver ProductQuerySchema).
    tipo: '',
    confianza: 1,
  };
}
