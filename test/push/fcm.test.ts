import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ANDROID_CHANNEL_ID, createFcmSenderFromEnv, FcmSender, parseServiceAccount } from '../../lib/push/fcm';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const account = { project_id: 'comparador-demo', client_email: 'push@comparador-demo.iam.gserviceaccount.com', private_key: privateKey };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** Responde al intercambio de token y luego a cada envío con lo que se le indique. */
function fakeHttp(sendResponses: Array<() => Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  let send = 0;
  const http = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    if (String(url).includes('oauth2.googleapis.com')) {
      return json(200, { access_token: 'acceso-1', expires_in: 3600 });
    }
    return sendResponses[send++]();
  }) as unknown as typeof fetch;
  return { http, calls };
}

describe('parseServiceAccount', () => {
  const raw = JSON.stringify(account);

  it('acepta el JSON tal cual o en base64', () => {
    expect(parseServiceAccount(raw).project_id).toBe('comparador-demo');
    expect(parseServiceAccount(Buffer.from(raw).toString('base64')).client_email).toBe(account.client_email);
  });

  it('rechaza una cuenta incompleta', () => {
    expect(() => parseServiceAccount(JSON.stringify({ project_id: 'x' }))).toThrow(/project_id, client_email y private_key/);
  });
});

describe('createFcmSenderFromEnv', () => {
  it('sin variable no hay push (la app sigue funcionando sin notificaciones)', () => {
    expect(createFcmSenderFromEnv({})).toBeNull();
  });

  it('con una variable inválida se desactiva en vez de tumbar la API', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(createFcmSenderFromEnv({ FCM_SERVICE_ACCOUNT: 'no es json' })).toBeNull();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('con una cuenta válida crea el sender', () => {
    expect(createFcmSenderFromEnv({ FCM_SERVICE_ACCOUNT: JSON.stringify(account) })).toBeInstanceOf(FcmSender);
  });
});

describe('FcmSender', () => {
  const message = { title: '¡Llegó a tu precio!', body: 'Gloria Leche a S/ 4.50 en Wong', data: { alertId: '7' } };

  it('firma un JWT RS256 que se puede verificar con la clave pública y envía por la API v1', async () => {
    const { http, calls } = fakeHttp([() => json(200, { name: 'projects/x/messages/1' })]);

    const result = await new FcmSender(account, http).send('token-del-celular', message);

    expect(result).toBe('sent');
    const assertion = new URLSearchParams(String(calls[0].init.body)).get('assertion')!;
    const [header, claims, signature] = assertion.split('.');
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
    });
    expect(createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature, 'base64url'))).toBe(true);

    expect(calls[1].url).toBe('https://fcm.googleapis.com/v1/projects/comparador-demo/messages:send');
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe('Bearer acceso-1');
    expect(JSON.parse(String(calls[1].init.body))).toEqual({
      message: {
        token: 'token-del-celular',
        notification: { title: message.title, body: message.body },
        data: { alertId: '7' },
        android: { priority: 'HIGH', notification: { channel_id: ANDROID_CHANNEL_ID } },
      },
    });
  });

  it('reutiliza el token de acceso mientras no venza', async () => {
    const { http, calls } = fakeHttp([() => json(200, {}), () => json(200, {})]);
    const sender = new FcmSender(account, http);

    await sender.send('a', message);
    await sender.send('b', message);

    expect(calls.filter((c) => c.url.includes('oauth2')).length).toBe(1);
  });

  it('un token que FCM ya no reconoce se reporta como inválido, sin lanzar error', async () => {
    const unregistered = () => json(404, { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } });
    const { http } = fakeHttp([unregistered]);

    expect(await new FcmSender(account, http).send('viejo', message)).toBe('invalid_token');
  });

  it('un error del servidor lanza para que el despachador de eventos lo reintente', async () => {
    const { http } = fakeHttp([() => json(503, { error: { message: 'UNAVAILABLE' } })]);

    await expect(new FcmSender(account, http).send('t', message)).rejects.toThrow(/FCM respondió 503/);
  });

  it('si el intercambio de token falla, lanza un error entendible', async () => {
    const http = vi.fn(async () => json(400, { error: 'invalid_grant' })) as unknown as typeof fetch;

    await expect(new FcmSender(account, http).send('t', message)).rejects.toThrow(/OAuth respondió 400/);
  });
});
