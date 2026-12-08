import { describe, expect, it } from 'vitest';
import { explainNoMatch, pickBestMatch } from '../lib/matching';

const COCA = { marca: 'Coca-Cola', nombre: 'Sabor Original', presentacion: '2.25L', categoria: 'bebidas', tipo: 'gaseosa' };
const pick = (query: typeof COCA, titles: string[]) =>
  pickBestMatch(query, titles.map((productName) => ({ productName, brand: query.marca })))?.productName ?? null;

describe('el emparejamiento exige el mismo contenido neto', () => {
  it('no confunde una botella de 2.25 L con una de 600 ml, 1 L o 3 L', () => {
    expect(
      pick(COCA, [
        'Gaseosa COCA COLA Sabor Original Botella 600ml',
        'Gaseosa COCA COLA Sabor Original Botella 1L',
        'Gaseosa Coca Cola Sabor Original Botella 3L',
      ])
    ).toBeNull();
  });

  it('elige la del tamaño correcto aunque haya otras primero', () => {
    expect(pick(COCA, ['Gaseosa Coca Cola Sabor Original 3L', 'Gaseosa Coca Cola Sabor Original Botella 2.25 Lt'])).toBe(
      'Gaseosa Coca Cola Sabor Original Botella 2.25 Lt'
    );
  });

  it('tolera diferencias chicas de etiquetado: 400 g y 390 g son la misma lata', () => {
    const leche = { marca: 'Gloria', nombre: 'Leche evaporada', presentacion: '400g', categoria: 'abarrotes', tipo: 'leche evaporada' };
    expect(pick(leche as never, ['Leche Evaporada Entera Gloria Lata 390g'])).toBe('Leche Evaporada Entera Gloria Lata 390g');
  });

  it('distingue 900 ml de 1 L (10 % de diferencia)', () => {
    const aceite = { marca: 'Primor', nombre: 'Aceite vegetal', presentacion: '1L', categoria: 'abarrotes', tipo: 'aceite' };
    expect(pick(aceite as never, ['Aceite Vegetal PRIMOR Premium Botella 900ml'])).toBeNull();
  });

  it('entiende kilos, gramos y decimales con coma', () => {
    const arroz = { marca: 'Costeño', nombre: 'Arroz extra', presentacion: '5 kg', categoria: 'abarrotes', tipo: 'arroz' };
    expect(pick(arroz as never, ['Arroz Extra COSTEÑO Bolsa 5000 g', 'Arroz Extra COSTEÑO Bolsa 750g'])).toBe('Arroz Extra COSTEÑO Bolsa 5000 g');
    const gaseosa = { ...COCA, marca: 'Inca Kola', nombre: 'Sin azúcar', presentacion: '1,5L' };
    expect(pick(gaseosa, ['Gaseosa Inca Kola Sin Azúcar Botella 1.5 Lt'])).toBe('Gaseosa Inca Kola Sin Azúcar Botella 1.5 Lt');
  });

  it('un título en gramos no sirve cuando se busca un volumen: «aceite 1 L» no es «atún en aceite 140 g»', () => {
    const aceite = { marca: 'Primor', nombre: 'Aceite vegetal', presentacion: '1L', categoria: 'abarrotes', tipo: 'aceite' };
    expect(pick(aceite as never, ['Filete de Atún PRIMOR en Aceite Vegetal Lata 140g'])).toBeNull();
    expect(pick(aceite as never, ['Aceite Vegetal PRIMOR Premium Botella 1L'])).not.toBeNull();
  });

  it('un detergente en polvo de 2 kg no se confunde con uno líquido de 3.7 L', () => {
    const ariel = { marca: 'Ariel', nombre: 'Detergente en polvo', presentacion: '2kg', categoria: 'limpieza', tipo: 'detergente' };
    expect(pick(ariel as never, ['Detergente Líquido ARIEL Limpieza Profunda Botella 3.7L'])).toBeNull();
    expect(pick(ariel as never, ['Detergente en Polvo Ariel 2 kilos Pro Cuidado'])).not.toBeNull();
  });

  it('sin contenido en alguno de los dos lados no hay nada que comparar (celulares, electrodomésticos, escaneos sin tamaño)', () => {
    const sinTamano = { ...COCA, presentacion: '' };
    expect(pick(sinTamano, ['Gaseosa COCA COLA Sabor Original Botella 600ml'])).not.toBeNull();
    const licuadora = { marca: 'Oster', nombre: 'Licuadora', presentacion: '1.5L', categoria: 'electrohogar', tipo: 'licuadora' };
    expect(pick(licuadora as never, ['Licuadora Oster BLST3AR2G053 Xpert'])).not.toBeNull();
  });

  it('no lee tamaños dentro de códigos de modelo: «BLST3AR2G053» no tiene 2 g', () => {
    const licuadora = { marca: 'Oster', nombre: 'Licuadora', presentacion: '1.5L', categoria: 'electrohogar', tipo: 'licuadora' };
    expect(pick(licuadora as never, ['Licuadora OSTER BLST3AR2G053 Xpert'])).not.toBeNull();
  });

  it('explica que la tienda tiene el producto pero en otro tamaño', () => {
    const text = explainNoMatch(COCA, [
      { productName: 'Gaseosa COCA COLA Sabor Original Botella 600ml', brand: 'Coca-Cola' },
      { productName: 'Gaseosa COCA COLA Sabor Original Botella 1L', brand: 'Coca-Cola' },
    ]);
    expect(text).toBe('Hay 2 productos de esa marca, pero de otro tamaño (buscábamos 2.25L).');
  });
});
