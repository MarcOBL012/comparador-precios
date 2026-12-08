import { describe, expect, it } from 'vitest';
import { explainNoMatch, pickBestMatch } from '../lib/matching';
import { cleanSpecs, MAX_SPECS } from '../lib/productIdentification';
import { explainEmpty, ROUTES, routeFor } from '../lib/searchStores';
import type { StoreResult } from '../lib/stores/types';
import { promptFor, SPEC_GUIDE } from '../lib/identifyProduct';
import { CATEGORIAS } from '../lib/productIdentification';

const ZAPATILLA = { marca: 'Nike', nombre: 'Phantom GX 2 FJ2587', modelo: 'FJ2587', presentacion: '', categoria: 'moda', tipo: 'zapatillas' };

describe('matching de moda', () => {
  it('«zapatillas» y «tenis» son el mismo tipo de producto para el buscador', () => {
    const best = pickBestMatch(ZAPATILLA, [{ productName: 'Tenis Nike Phantom GX 2 FJ2587 Negro', brand: 'Nike' }]);
    expect(best?.productName).toBe('Tenis Nike Phantom GX 2 FJ2587 Negro');
  });

  it('«chimpunes» encuentra «Zapatillas de Fútbol» pero no una pelota de fútbol de la misma marca', () => {
    const chimpunes = { ...ZAPATILLA, nombre: 'Phantom 6 Low', modelo: 'Phantom 6', tipo: 'chimpunes' };
    const best = pickBestMatch(chimpunes, [
      { productName: 'Pelota de Fútbol Nike Phantom Talla 5 Blanca', brand: 'Nike' },
      { productName: 'Zapatillas De Futbol Nike Hombre Phantom 6 Low Negro', brand: 'Nike' },
    ]);
    expect(best?.productName).toBe('Zapatillas De Futbol Nike Hombre Phantom 6 Low Negro');
    expect(pickBestMatch(chimpunes, [{ productName: 'Pelota de Fútbol Nike Phantom Talla 5 Blanca', brand: 'Nike' }])).toBeNull();
  });

  it('chimpún, botín y guayo se reconocen entre sí', () => {
    const best = pickBestMatch({ ...ZAPATILLA, tipo: 'chimpun' }, [{ productName: 'Botin Nike Phantom GX 2 FJ2587', brand: 'Nike' }]);
    expect(best?.productName).toBe('Botin Nike Phantom GX 2 FJ2587');
  });

  it('un código de modelo distinto no se acepta aunque la marca y el tipo coincidan', () => {
    const best = pickBestMatch(ZAPATILLA, [{ productName: 'Zapatillas Nike Phantom GX 2 FJ9999', brand: 'Nike' }]);
    expect(best).toBeNull();
  });
});

describe('explainNoMatch', () => {
  it('no explica nada si no hubo productos que comparar', () => {
    expect(explainNoMatch(ZAPATILLA, [])).toBeNull();
  });

  it('nombra el modelo cuando la marca coincide pero el modelo no', () => {
    const text = explainNoMatch(ZAPATILLA, [{ productName: 'Zapatillas Nike Phantom GX 2 FJ9999', brand: 'Nike' }]);
    expect(text).toBe('Hay 1 producto de esa marca, pero de otro modelo (buscábamos FJ2587).');
  });

  it('prefiere decir «otro modelo» cuando la tienda sí tiene ese tipo de producto de la marca', () => {
    const galaxy = { marca: 'Samsung', nombre: 'Galaxy A15', modelo: 'A15', presentacion: '', categoria: 'tecnologia', tipo: 'celular' };
    const text = explainNoMatch(galaxy, [
      { productName: 'Lavadora Samsung EcoBubble WA15CG5441BDPE', brand: 'Samsung' },
      { productName: 'Celular Samsung Galaxy A17 256GB 8GB', brand: 'Samsung' },
      { productName: 'Celular Samsung Galaxy A07s 64GB', brand: 'Samsung' },
    ]);
    expect(text).toBe('Hay 2 productos de esa marca, pero de otro modelo (buscábamos A15).');
  });

  it('nombra el tipo cuando es la misma marca pero otro producto', () => {
    const text = explainNoMatch(ZAPATILLA, [{ productName: 'Mochila Nike Brasilia', brand: 'Nike' }, { productName: 'Gorra Nike Club', brand: 'Nike' }]);
    expect(text).toBe('Hay 2 productos de esa marca, pero ninguno es «zapatillas».');
  });
});

describe('rutas con Shopstar', () => {
  it('moda consulta Oechsle, Shopstar y Plaza Vea', () => {
    expect(ROUTES.moda.tiendas).toEqual(['Oechsle', 'Shopstar', 'Plaza Vea']);
  });

  it('los supermercados no consultan tiendas por departamento', () => {
    expect(routeFor('abarrotes').tiendas).not.toContain('Shopstar');
  });
});

describe('explainEmpty', () => {
  const noEncontrado = (tienda: string, motivo?: string): StoreResult => ({ tienda, estado: 'no_encontrado', ...(motivo ? { motivo } : {}) });

  it('no dice nada si alguna tienda lo tiene', () => {
    const tiendas: StoreResult[] = [{ tienda: 'Plaza Vea', estado: 'encontrado', precio: 10 }, noEncontrado('Wong')];
    expect(explainEmpty(tiendas, 'no_aplica', false)).toBeUndefined();
  });

  it('une qué se consultó, el motivo de la tienda y qué probar', () => {
    const text = explainEmpty([noEncontrado('Oechsle', 'Hay 3 productos de esa marca, pero de otro modelo.'), noEncontrado('Promart')], 'realizada', true);
    expect(text).toContain('Consultamos Oechsle, Promart y ninguna tiene este producto.');
    expect(text).toContain('de otro modelo');
    expect(text).toContain('Tampoco apareció en Google Shopping.');
    expect(text).toContain('código de barras');
  });

  it('explica que se omitió la búsqueda web por batería', () => {
    expect(explainEmpty([noEncontrado('Oechsle')], 'omitida_por_bateria', true)).toContain('ahorrar batería');
  });

  it('explica que abarrotes no se busca en Google Shopping', () => {
    expect(explainEmpty([noEncontrado('Wong')], 'no_aplica', false)).toContain('Google Shopping no lista precios en Perú');
  });
});

describe('prompt de identificación', () => {
  it('pide especificaciones y cubre las 11 categorías con su guía', () => {
    const prompt = promptFor(null);
    expect(prompt).toContain('especificaciones');
    expect(prompt).toContain('modelo:');
    for (const categoria of CATEGORIAS) {
      expect(SPEC_GUIDE[categoria]).toBeTruthy();
      expect(prompt).toContain(`· ${categoria}:`);
    }
  });

  it('con categoría elegida repite su guía como pista', () => {
    expect(promptFor('tecnologia')).toContain(SPEC_GUIDE.tecnologia);
  });

  it('pide identificar por logotipo y forma cuando no hay empaque, en vez de rendirse', () => {
    expect(promptFor(null)).toMatch(/logotipo, forma, diseño/);
  });
});

describe('cleanSpecs', () => {
  it('descarta vacíos y atributos repetidos, y respeta el tope', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ atributo: `Dato ${i}`, valor: `v${i}` }));
    const clean = cleanSpecs([{ atributo: ' RAM ', valor: ' 8 GB ' }, { atributo: 'ram', valor: '16 GB' }, { atributo: 'Color', valor: '' }, ...many]);
    expect(clean[0]).toEqual({ atributo: 'RAM', valor: '8 GB' });
    expect(clean.some((s) => s.atributo === 'Color')).toBe(false);
    expect(clean).toHaveLength(MAX_SPECS);
  });

  it('acepta que la IA no devuelva nada', () => {
    expect(cleanSpecs(undefined)).toEqual([]);
  });
});
