import type { ProductQuery } from './productIdentification.js';

export interface MatchCandidate {
  productName: string;
  brand: string;
  /** Rutas de categoría de la tienda, de la más específica a la más general (ej. "/Tecnología/Computo/Mouses/"). */
  categories?: string[];
}

export const MATCH_THRESHOLD = 0.3;
const PACK_PENALTY = 0.3;
const CATEGORY_BONUS = 0.15;
const PACK_INDICATOR_PATTERN = /^(pack|paquete|combo|kit|sixpack|doypack|x\d+|\d+un|\d+u|\d+pack)$/;

const ACCENTS: Record<string, string> = {
  á: 'a',
  é: 'e',
  í: 'i',
  ó: 'o',
  ú: 'u',
  ü: 'u',
  ñ: 'n',
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[áéíóúüñ]/g, (char) => ACCENTS[char] ?? char)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

function tokensOf(text: string): Set<string> {
  return new Set(normalize(text).split(' ').filter(Boolean));
}

function jaccard(tokensA: Set<string>, tokensB: Set<string>): number {
  if (tokensA.size === 0 || tokensB.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) {
      intersection++;
    }
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  return intersection / union;
}

function hasPackIndicator(tokens: Set<string>): boolean {
  for (const token of tokens) {
    if (PACK_INDICATOR_PATTERN.test(token)) {
      return true;
    }
  }
  return false;
}

const STOPWORDS = new Set(['del', 'los', 'las', 'con', 'para', 'por', 'sin', 'y', 'en', 'de', 'la', 'el']);

// Las tiendas mezclan singular y plural: "mouses"→"mouse", "leches"→"leche", "auriculares"→"auricular".
function stem(token: string): string {
  if (token.length > 4 && /[rlndzj]es$/.test(token)) {
    return token.slice(0, -2);
  }
  return token.length > 3 && token.endsWith('s') ? token.slice(0, -1) : token;
}

function wordStems(text: string): Set<string> {
  return new Set(
    [...tokensOf(text)]
      .filter((token) => token.length > 1 && !STOPWORDS.has(token) && !/^\d/.test(token))
      .map(stem)
  );
}

// Cantidades ("400g", "1l", "128gb", "6un", "x6") llevan letras y dígitos pero no identifican un modelo.
const MEASURE_PATTERN = /^(x\d+|\d+(g|gr|kg|mg|ml|l|lt|cl|oz|cm|mm|m|w|v|gb|tb|mb|mah|hz|un|und|u|pack))$/;

function modelCodes(tokens: Set<string>): Set<string> {
  return new Set(
    [...tokens].filter((t) => t.length >= 3 && /[a-z]/.test(t) && /\d/.test(t) && !MEASURE_PATTERN.test(t))
  );
}

// "M190" contra un título que dice "MK235" es otro producto aunque compartan marca y tipo.
// Un título sin ningún código ("Licuadora Oster") no se descarta: simplemente no lo menciona.
function isOtherModel(identificationTokens: Set<string>, candidateTokens: Set<string>): boolean {
  const wanted = modelCodes(identificationTokens);
  if (wanted.size === 0 || [...wanted].some((code) => candidateTokens.has(code))) {
    return false;
  }
  return modelCodes(candidateTokens).size > 0;
}

const SYNONYM_GROUPS = [
  ['audifono', 'auricular', 'headphone', 'earbud'],
  ['celular', 'smartphone', 'telefono'],
  ['mouse', 'raton'],
  ['laptop', 'notebook', 'portatil'],
  ['televisor', 'tv', 'television'],
  ['parlante', 'altavoz', 'speaker'],
  ['zapatilla', 'tenis', 'sneaker'],
  ['polo', 'camiseta', 'playera', 'remera'],
  ['casaca', 'chaqueta', 'campera'],
  // «chimpunes» casi nunca aparece en el título: las tiendas dicen «Zapatillas de Fútbol» (una pelota de fútbol NO califica).
  ['chimpun', 'botin', 'guayo', 'zapatilla futbol'],
  ['refrigeradora', 'refrigerador', 'nevera'],
  ['lavadora', 'lavarropa'],
  // Muchas bebidas venden su empaque en inglés ("Free Tea") aunque Gemini describa el tipo en
  // español ("té helado"): sin este grupo, "te" (de Gemini) nunca calza con "tea" (del empaque).
  ['te', 'tea'],
  ['jugo', 'juice'],
  ['agua', 'water'],
].map((group) => new Set(group));

// Calificativos de temperatura/forma de consumo: casi nunca se repiten igual en un título de
// tienda ("Té Negro FREE TEA..." en vez de "té helado") y casi nunca distinguen un producto
// distinto (a diferencia de "leche evaporada" vs "leche UHT", que sí son productos distintos).
// Se ignoran al exigir que el tipo calce, en vez de rechazar el match por una palabra de más.
const SOFT_TYPE_WORDS = new Set(['helado', 'helada', 'frio', 'fria', 'listo', 'lista', 'tomar', 'natural']);

function isOfType(tipo: string, candidateTokens: Set<string>): boolean {
  const candidateStems = new Set([...candidateTokens].map(stem));
  const matches = (token: string): boolean => {
    const equivalents = SYNONYM_GROUPS.find((group) => group.has(token)) ?? new Set([token]);
    // También el token sin recortar: "tenis" o "jeans" terminan en s pero no son plurales, y stem() los rompe ("teni").
    const has = (word: string) => candidateStems.has(word) || candidateTokens.has(word);
    return [...equivalents].some((equivalent) => equivalent.split(' ').every(has));
  };
  const palabras = [...wordStems(tipo)].filter((token) => !SOFT_TYPE_WORDS.has(token));
  if (palabras.length === 0) {
    return true; // tipo era solo calificativos blandos (raro) — no rechazar por eso.
  }
  // El prompt le pide a Gemini como máximo 2 palabras para `tipo`; cuando de verdad son 1-2
  // (el caso normal, "leche evaporada", "celular"), TODAS deben calzar — es lo que distingue
  // productos parecidos. Si un modelo de IA se excede del límite, exigir todas las palabras
  // rechazaría matches válidos por un calificativo de sobra ("listo para tomar") que ninguna
  // tienda repite igual: ahí basta con que calce la principal (la primera).
  const relevantes = palabras.length > 2 ? palabras.slice(0, 1) : palabras;
  return relevantes.every(matches);
}

// Un kit "Teclado + Mouse" vive en /Teclados/ aunque su título diga "mouse": que la
// categoría más específica de la tienda nombre lo que se busca desempata a favor del producto correcto.
function categoryAgrees(identification: ProductQuery, candidate: MatchCandidate): boolean {
  const mostSpecific = candidate.categories?.[0];
  if (!mostSpecific) {
    return false;
  }
  const inCategory = wordStems(mostSpecific);
  const wanted = wordStems(identification.tipo || identification.nombre);
  return [...wanted].some((token) => inCategory.has(token));
}

/** Por qué una oferta se descartó, de la verificación más temprana a la más tardía. */
export type RejectionReason = 'marca' | 'modelo' | 'tipo' | 'presentacion' | 'similitud';

interface Evaluation {
  score: number;
  rejected?: RejectionReason;
}

interface Checks {
  marca: boolean;
  modelo: boolean;
  tipo: boolean;
  /** Mismo contenido neto (peso o volumen); true si no se puede comparar. */
  presentacion: boolean;
}

// Contenido neto en una unidad común: peso en gramos o volumen en mililitros. «2.25L», «900 ml», «1,5 Lt», «5Kg».
// El número no puede ir pegado a letras o dígitos ("BLST3AR2G053" no tiene 2 g), salvo la x de "x150ml".
const SIZE_PATTERN = /(?<![a-wyz0-9.,])(\d+(?:[.,]\d+)?)\s*(kg|kilos?|kgs|gr|grs|gramos?|g|lts?|litros?|l|ml|cc)(?![a-z])/gi;

interface Size {
  kind: 'peso' | 'volumen';
  amount: number;
}

function sizesOf(text: string): Size[] {
  const sizes: Size[] = [];
  for (const match of text.matchAll(SIZE_PATTERN)) {
    const value = Number(match[1].replace(',', '.'));
    const unit = match[2].toLowerCase();
    if (!Number.isFinite(value) || value <= 0) continue;
    if (/^(kg|kilo|kgs)/.test(unit)) sizes.push({ kind: 'peso', amount: value * 1000 });
    else if (/^(g|gr|grs|gramo)/.test(unit)) sizes.push({ kind: 'peso', amount: value });
    else if (/^(l|lt|lts|litro)/.test(unit)) sizes.push({ kind: 'volumen', amount: value * 1000 });
    else sizes.push({ kind: 'volumen', amount: value }); // ml y cc
  }
  return sizes;
}

/** Diferencia tolerada entre contenidos: «390 g» y «400 g» son la misma lata; «900 ml» y «1 L» no. */
const SIZE_TOLERANCE = 0.06;

/**
 * ¿El título de la tienda tiene el mismo contenido neto que lo escaneado? Si alguno de los dos no dice
 * su contenido (un celular, una licuadora, un producto sin presentación visible) no hay nada que comparar
 * y se acepta: esta regla solo descarta cuando AMBOS lo dicen y no coinciden.
 */
function sameSize(wanted: string, candidateTitle: string): boolean {
  const wantedSizes = sizesOf(wanted);
  if (wantedSizes.length === 0) return true;
  const candidateSizes = sizesOf(candidateTitle);
  if (candidateSizes.length === 0) return true;
  // Pedir litros y que el título hable de gramos ("aceite vegetal 1 L" contra "atún en aceite vegetal 140 g")
  // es otro producto: sin ningún contenido del mismo tipo y tamaño parecido, se descarta.
  return candidateSizes.some((c) =>
    wantedSizes.some((w) => w.kind === c.kind && Math.abs(c.amount - w.amount) / w.amount <= SIZE_TOLERANCE)
  );
}

function identificationTokensOf(identification: ProductQuery): Set<string> {
  return tokensOf(`${identification.marca} ${identification.nombre} ${identification.modelo ?? ''} ${identification.presentacion}`);
}

function checksOf(identification: ProductQuery, candidateTokens: Set<string>, candidateTitle: string): Checks {
  const brandTokens = tokensOf(identification.marca);
  return {
    marca: brandTokens.size === 0 || [...brandTokens].some((token) => candidateTokens.has(token)),
    modelo: !isOtherModel(identificationTokensOf(identification), candidateTokens),
    // Mostrar la leche UHT cuando se buscaba leche evaporada, o la funda "Case Galaxy A15" cuando se
    // buscaba el celular, engaña más que decir "no encontrado": el tipo se exige aunque el modelo coincida.
    tipo: !identification.tipo || isOfType(identification.tipo, candidateTokens),
    presentacion: sameSize(identification.presentacion, candidateTitle),
  };
}

function evaluate(identification: ProductQuery, candidate: MatchCandidate): Evaluation {
  const candidateTokens = tokensOf(`${candidate.brand} ${candidate.productName}`);
  const checks = checksOf(identification, candidateTokens, `${candidate.brand} ${candidate.productName}`);
  if (!checks.marca) return { score: 0, rejected: 'marca' };
  if (!checks.modelo) return { score: 0, rejected: 'modelo' };
  if (!checks.tipo) return { score: 0, rejected: 'tipo' };
  // Comparar la Coca-Cola de 2.25 L con la de 600 ml engaña igual que mostrar otra marca: el contenido se exige.
  if (!checks.presentacion) return { score: 0, rejected: 'presentacion' };

  let score = jaccard(identificationTokensOf(identification), candidateTokens);

  // El pack x6 comparte categoría con la lata suelta: el bono no debe compensar la penalización.
  if (hasPackIndicator(candidateTokens) && !hasPackIndicator(identificationTokensOf(identification))) {
    score -= PACK_PENALTY;
  } else if (categoryAgrees(identification, candidate)) {
    score += CATEGORY_BONUS;
  }

  return { score: Math.max(score, 0), rejected: score < MATCH_THRESHOLD ? 'similitud' : undefined };
}

export function pickBestMatch<T extends MatchCandidate>(
  identification: ProductQuery,
  candidates: T[]
): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    const { score } = evaluate(identification, candidate);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return bestScore >= MATCH_THRESHOLD ? best : null;
}

/**
 * Explica en una frase por qué ninguna de las ofertas de una tienda sirvió, para no responder solo
 * «No disponible». Elige la causa más útil para la persona: primero «es lo que buscas pero otro modelo»
 * (misma marca y mismo tipo), luego «se parece poco», luego «misma marca pero otro producto», y al final
 * «otra marca». Devuelve null si no hay ofertas que explicar (la tienda no tiene resultados).
 */
export function explainNoMatch(identification: ProductQuery, candidates: readonly MatchCandidate[]): string | null {
  if (candidates.length === 0) {
    return null;
  }
  const all = candidates.map((candidate) => {
    const title = `${candidate.brand} ${candidate.productName}`;
    return checksOf(identification, tokensOf(title), title);
  });
  const hay = (n: number) => (n === 1 ? 'Hay 1 producto' : `Hay ${n} productos`);
  const count = (predicate: (c: Checks) => boolean) => all.filter(predicate).length;

  const otherModel = count((c) => c.marca && c.tipo && !c.modelo);
  if (otherModel > 0) {
    return `${hay(otherModel)} de esa marca, pero de otro modelo${identification.modelo ? ` (buscábamos ${identification.modelo})` : ''}.`;
  }
  const otherSize = count((c) => c.marca && c.tipo && c.modelo && !c.presentacion);
  if (otherSize > 0) {
    return `${hay(otherSize)} de esa marca, pero de otro tamaño${identification.presentacion ? ` (buscábamos ${identification.presentacion})` : ''}.`;
  }
  const alike = count((c) => c.marca && c.tipo && c.modelo);
  if (alike > 0) {
    return `${hay(alike)} de esa marca, pero ninguno se parece lo bastante a lo que escaneaste.`;
  }
  const sameBrand = count((c) => c.marca);
  if (sameBrand > 0) {
    return `${hay(sameBrand)} de esa marca, pero ninguno es ${identification.tipo ? `«${identification.tipo}»` : 'el mismo tipo de producto'}.`;
  }
  return `${hay(all.length)} parecidos, pero ninguno es de la marca ${identification.marca || 'buscada'}.`;
}
