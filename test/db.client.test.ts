import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRouter, releaseConnections } from '../lib/app';
import { closeSql, getSql } from '../lib/db/client';

const original = process.env.DATABASE_URL;

beforeEach(() => {
  // El cliente de postgres.js es perezoso: no abre ninguna conexión hasta la primera consulta.
  process.env.DATABASE_URL = 'postgresql://usuario:clave@127.0.0.1:1/ninguna';
});

afterEach(async () => {
  await closeSql();
  if (original === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = original;
});

describe('liberar conexiones (funciones congeladas por Vercel)', () => {
  it('reutiliza el cliente mientras no se cierre', () => {
    expect(getSql()).toBe(getSql());
  });

  it('closeSql olvida el cliente: la siguiente llamada abre uno nuevo', async () => {
    const before = getSql();
    await closeSql();
    expect(getSql()).not.toBe(before);
  });

  it('cerrar sin haber abierto nada no falla', async () => {
    await expect(closeSql()).resolves.toBeUndefined();
    await expect(closeSql()).resolves.toBeUndefined();
  });

  it('releaseConnections suelta también la composición cacheada de la API', async () => {
    const before = getRouter();
    expect(getRouter()).toBe(before);

    await releaseConnections();

    expect(getRouter()).not.toBe(before);
  });
});
