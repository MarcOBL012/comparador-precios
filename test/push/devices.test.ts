import { describe, expect, it } from 'vitest';
import { buildRouter } from '../../lib/app';
import { DeviceController, type DeviceRepository } from '../../lib/push/devices';

const ID = '3f6c1b52-9a0e-4d0c-8a54-6f1f2c1d7e10';
const TOKEN = 'fcm_token_de_prueba_con_mas_de_20_caracteres';

/** Repositorio en memoria: lo que se prueba aquí es el contrato HTTP, la base se prueba aparte. */
class FakeRepo {
  registered: Array<{ clerkId: string; token: string }> = [];
  existing = false;
  owns = true;
  async register(clerkId: string, token: string) {
    this.registered.push({ clerkId, token });
    return { device: { id: ID, plataforma: 'android' as const, registradoEn: '2026-12-08T00:00:00.000Z' }, creado: !this.existing };
  }
  async revoke() {
    return this.owns;
  }
}

const setup = () => {
  const repo = new FakeRepo();
  const router = buildRouter(
    { watches: {} as never, devices: new DeviceController(repo as unknown as DeviceRepository) },
    async ({ headers }) => (headers.authorization === 'Bearer ok' ? { clerkId: 'user_1' } : null)
  );
  const call = (method: string, path: string, body?: unknown, auth = true) =>
    router.dispatch({ method, path, query: {}, headers: auth ? { authorization: 'Bearer ok' } : {}, body });
  return { repo, call };
};

describe('API de dispositivos', () => {
  it('registrar un token nuevo responde 201 con Location', async () => {
    const { repo, call } = setup();
    const res = await call('POST', '/devices', { token: TOKEN });

    expect(res.status).toBe(201);
    expect(res.headers?.Location).toBe(`/api/v1/devices/${ID}`);
    expect(res.body).toMatchObject({ id: ID, plataforma: 'android' });
    expect(repo.registered).toEqual([{ clerkId: 'user_1', token: TOKEN }]);
  });

  it('volver a registrar el mismo token es idempotente: 200', async () => {
    const { repo, call } = setup();
    repo.existing = true;
    expect((await call('POST', '/devices', { token: TOKEN })).status).toBe(200);
  });

  it('rechaza tokens vacíos, cortos, con campos de más o plataformas que no existen', async () => {
    const { call } = setup();
    expect((await call('POST', '/devices', { token: '' })).status).toBe(400);
    expect((await call('POST', '/devices', { token: 'corto' })).status).toBe(400);
    expect((await call('POST', '/devices', { token: TOKEN, extra: 1 })).status).toBe(400);
    expect((await call('POST', '/devices', { token: TOKEN, plataforma: 'ios' })).status).toBe(400);
    expect((await call('POST', '/devices', undefined)).status).toBe(400);
  });

  it('exige sesión', async () => {
    const { call } = setup();
    expect((await call('POST', '/devices', { token: TOKEN }, false)).status).toBe(401);
    expect((await call('DELETE', `/devices/${ID}`, undefined, false)).status).toBe(401);
  });

  it('revocar un dispositivo propio responde 204 y uno ajeno o inexistente 404', async () => {
    const { repo, call } = setup();
    expect((await call('DELETE', `/devices/${ID}`)).status).toBe(204);
    repo.owns = false;
    expect((await call('DELETE', `/devices/${ID}`)).status).toBe(404);
  });

  it('un id mal formado es 400, no un error de base de datos', async () => {
    const { call } = setup();
    expect((await call('DELETE', '/devices/no-es-uuid')).status).toBe(400);
  });
});
