import { z } from 'zod';

export const CATEGORIAS = [
  'abarrotes',
  'bebidas',
  'limpieza',
  'cuidado_personal',
  'tecnologia',
  'electrohogar',
  'hogar',
  'ferreteria',
  'moda',
  'juguetes',
  'otros',
] as const;

export type Categoria = (typeof CATEGORIAS)[number];

/** Una característica del producto según su categoría (ej. {atributo: "RAM", valor: "8 GB"}). */
export const SpecSchema = z.object({
  atributo: z.string(),
  valor: z.string(),
});

export type Spec = z.infer<typeof SpecSchema>;

export const MAX_SPECS = 8;

// Lo mínimo para buscar un producto en tiendas. `categoria` es texto libre porque los
// escaneos guardados en el celular antes de fijar las categorías traen valores como
// "electrodomésticos"; el ruteo trata lo que no reconoce como "otros".
export const ProductQuerySchema = z.object({
  marca: z.string(),
  nombre: z.string(),
  presentacion: z.string(),
  categoria: z.string(),
  // Escaneos anteriores a este campo no lo tienen; vacío = no se exige tipo al buscar.
  tipo: z.string().default(''),
  // Código o nombre de modelo tal como está impreso ("M190", "Air Force 1"); opcional por compatibilidad.
  modelo: z.string().optional(),
});

export type ProductQuery = z.input<typeof ProductQuerySchema>;

export const ProductIdentificationSchema = ProductQuerySchema.extend({
  categoria: z.enum(CATEGORIAS),
  tipo: z.string(),
  confianza: z.number().min(0).max(1),
  // Opcional a propósito: es un extra para mostrar; si la IA lo omite, la búsqueda sigue igual.
  especificaciones: z.array(SpecSchema).optional(),
});

export type ProductIdentification = z.infer<typeof ProductIdentificationSchema>;

/** Deja solo especificaciones con texto en ambos lados, sin repetir atributo y con tope. */
export function cleanSpecs(specs: readonly Spec[] | undefined): Spec[] {
  if (!Array.isArray(specs)) {
    return [];
  }
  const seen = new Set<string>();
  const clean: Spec[] = [];
  for (const spec of specs) {
    const atributo = spec?.atributo?.trim().slice(0, 40);
    const valor = spec?.valor?.trim().slice(0, 80);
    if (!atributo || !valor || seen.has(atributo.toLowerCase())) {
      continue;
    }
    seen.add(atributo.toLowerCase());
    clean.push({ atributo, valor });
    if (clean.length === MAX_SPECS) {
      break;
    }
  }
  return clean;
}
