import { ValidationError } from '../errors.js';

/** Dígito verificador GS1 (módulo 10): pesos 3 y 1 alternados, empezando por 3 desde el dígito anterior al verificador. */
export function hasValidCheckDigit(digits: string): boolean {
  const body = digits.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = Number(body[body.length - 1 - i]);
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

/**
 * Valida un código de barras de producto (EAN-8, UPC-A, EAN-13 o GTIN-14) y lo lleva a la forma
 * con la que lo indexan las tiendas: UPC-A (12) se vuelve EAN-13 anteponiendo un 0.
 */
export function normalizeGtin(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new ValidationError('El campo "codigo" es obligatorio y debe ser el número del código de barras.');
  }
  const digits = raw.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits) || ![8, 12, 13, 14].includes(digits.length)) {
    throw new ValidationError('El código de barras debe tener 8, 12, 13 o 14 dígitos.');
  }
  if (!hasValidCheckDigit(digits)) {
    throw new ValidationError('El código de barras no es válido (el dígito verificador no coincide). Vuelve a escanearlo.');
  }
  if (digits.length === 12) return `0${digits}`;
  if (digits.length === 14 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}
