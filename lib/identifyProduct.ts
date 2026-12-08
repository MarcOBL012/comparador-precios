import { generateText, Output } from 'ai';
import { google } from '@ai-sdk/google';
import {
  cleanSpecs,
  MAX_SPECS,
  ProductIdentificationSchema,
  type Categoria,
  type ProductIdentification,
} from './productIdentification.js';

// Gemini Flash: rápido, barato y con visión. Lee la key de GOOGLE_GENERATIVE_AI_API_KEY.
// (Antes: gateway de Vercel 'anthropic/claude-sonnet-5', que exige tarjeta en el proyecto.)
export const MODEL = google('gemini-3.1-flash-lite');

/**
 * Qué características vale la pena sacar según la categoría. La persona ve esto como "ficha del
 * producto" y la búsqueda de tiendas usa el modelo; por eso cada categoría pide lo que de verdad
 * distingue un producto de otro en esa categoría (no una lista genérica).
 */
export const SPEC_GUIDE: Record<Categoria, string> = {
  abarrotes: 'sabor o variedad, contenido neto, tipo (entero, light, sin azúcar), país o fabricante si se ve, registro sanitario',
  bebidas: 'sabor, volumen, tipo de envase (botella, lata, caja), con o sin gas, con o sin azúcar, graduación alcohólica si aplica',
  limpieza: 'aroma, contenido neto, formato (líquido, polvo, gel), uso (ropa, vajilla, pisos), concentración',
  cuidado_personal: 'tipo de piel o cabello, aroma, contenido neto, línea, factor (SPF) o ingredientes destacados',
  tecnologia:
    'modelo exacto, procesador, RAM, almacenamiento, pantalla (tamaño y resolución), batería, conectividad (Bluetooth, WiFi, USB), sistema, color',
  electrohogar: 'modelo exacto, potencia (W), capacidad (L, kg), voltaje, funciones o velocidades, color, eficiencia energética',
  hogar: 'material, medidas, color, capacidad, piezas incluidas, estilo',
  ferreteria: 'modelo exacto, potencia o voltaje, medidas, material, accesorios incluidos, uso',
  moda: 'tipo de prenda o calzado, género, modelo o colección, color, talla, material, deporte o uso (ej. fútbol, running, urbano), tipo de suela o corte',
  juguetes: 'edad recomendada, número de piezas, material, personaje o línea, requiere pilas, tamaño',
  otros: 'las características más distintivas que se vean: material, color, medidas, uso, modelo',
};

const IDENTIFICATION_PROMPT = `Eres un asistente que identifica productos de supermercado o retail a partir de una foto del producto, su empaque o su etiqueta, para buscar su precio en tiendas peruanas.
Analiza la imagen con cuidado, incluso si el texto es pequeño o la marca es local/regional y no mundialmente famosa (una marca peruana poco conocida es tan válida como una internacional: transcribe lo que ves, no lo que reconoces).
Tu objetivo es que la búsqueda en tiendas SIEMPRE tenga algo útil con qué trabajar. Si el producto no tiene empaque con texto (una zapatilla, una prenda, una laptop, una herramienta), identifícalo por su logotipo, forma, diseño y detalles visibles; en ese caso da tu mejor identificación y una confianza media (entre 0.5 y 0.7), no cero. Nunca devuelvas campos vacíos si el producto se ve: da la descripción más precisa que puedas. Devuelve:
- marca: la marca tal como está impresa o como se ve en su logotipo, letra por letra. No la sustituyas por una marca más conocida ni la traduzcas.
- nombre: el nombre del producto (sin la marca), incluyendo cualquier palabra visible que lo distinga de otras variantes de la misma marca: sabor, color, línea/edición o código de modelo (ej. "Maracuyá", "Zero azúcar", "Inalámbrico M190", "Air Force 1 blanco"). Esto es lo que se usa para buscarlo, así que entre más específico mejor.
- modelo: el código o nombre de modelo exactamente como se lee ("M190", "Galaxy A15", "Phantom 6", "SC-5000"), o "" si el producto no tiene modelo.
- presentacion: tamaño, peso, volumen o capacidad (ej. "500ml", "1kg", "talla M", "128GB"), o "" si no es visible.
- categoria: exactamente una de estas:
  "abarrotes" (alimentos envasados, lácteos, snacks), "bebidas", "limpieza" (del hogar),
  "cuidado_personal" (higiene, cosmética, farmacia), "tecnologia" (cómputo, celulares, audio, videojuegos),
  "electrohogar" (electrodomésticos), "hogar" (muebles, decoración, cocina), "ferreteria" (herramientas, construcción),
  "moda" (ropa, calzado, accesorios), "juguetes", "otros".
- tipo: qué producto es, EXACTAMENTE 1 o 2 palabras en español, sin marca, modelo ni variante: lo mínimo que lo distingue de productos parecidos, nada más. Esto se compara palabra por palabra contra el título en las tiendas, así que una palabra de más (que la tienda no repita) hace que no se encuentre nada. Ej. "leche evaporada" (no solo "leche", porque la leche UHT es otro producto), "té helado" (no "té listo para tomar"), "mouse", "audífonos", "licuadora", "zapatillas", "polo", "detergente" (no "detergente en polvo" ni "detergente para ropa").
- especificaciones: hasta ${MAX_SPECS} pares {atributo, valor} con las características más útiles para quien compra, según la categoría (ver abajo). Incluye solo lo que se vea impreso o se deduzca con seguridad del producto; no inventes cifras. Usa atributos cortos ("RAM", "Sabor", "Talla") y valores cortos ("8 GB", "Maracuyá", "M"). Si no hay nada que añadir, devuelve una lista vacía.
  Qué sacar por categoría:
${Object.entries(SPEC_GUIDE)
  .map(([categoria, guia]) => `  · ${categoria}: ${guia}.`)
  .join('\n')}
- confianza: un número entre 0 y 1. Bájalo SOLO por problemas de la propia foto (borrosa, mal enfocada, producto tapado, reflejo o ángulo que no deja ver ni leer lo importante). Nunca lo bajes solo porque la marca o el producto te resulten desconocidos o poco comunes: si el texto se lee con claridad, transcríbelo tal cual y usa confianza alta aunque nunca hayas oído de esa marca antes.
Si de verdad no puedes ver nada del producto, usa confianza 0, categoria "otros" y deja marca, nombre, modelo, presentacion y tipo como cadenas vacías.`;

export function promptFor(chosenCategory: Categoria | null): string {
  if (!chosenCategory) {
    return IDENTIFICATION_PROMPT;
  }
  return `${IDENTIFICATION_PROMPT}
Antes de tomar la foto, la persona indicó que el producto es de la categoría "${chosenCategory}". Úsalo como pista para leer el empaque y para elegir qué especificaciones sacar (${SPEC_GUIDE[chosenCategory]}), pero si la foto muestra claramente un producto de otra categoría, devuelve la categoría correcta.`;
}

export async function identifyProduct(
  imageDataUri: string,
  chosenCategory: Categoria | null = null
): Promise<ProductIdentification> {
  const { output } = await generateText({
    model: MODEL,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: promptFor(chosenCategory) },
          { type: 'image', image: imageDataUri },
        ],
      },
    ],
    output: Output.object({ schema: ProductIdentificationSchema }),
  });
  if (output.especificaciones) {
    return { ...output, especificaciones: cleanSpecs(output.especificaciones) };
  }
  return output;
}
