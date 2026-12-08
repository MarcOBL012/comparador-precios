import { createSign } from 'node:crypto';

export interface PushMessage {
  title: string;
  body: string;
  /** FCM solo acepta texto en `data`. */
  data?: Record<string, string>;
}

/**
 * `sent`: FCM aceptó el mensaje. `invalid_token`: el dispositivo ya no existe (app desinstalada o
 * token vencido) y hay que dejar de usar ese token. Cualquier otro problema lanza un error: es
 * transitorio y el despachador de eventos lo reintenta con espera creciente.
 */
export type PushResult = 'sent' | 'invalid_token';

export interface PushSender {
  send(token: string, message: PushMessage): Promise<PushResult>;
}

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

/** La cuenta de servicio de Firebase llega en una variable de entorno: JSON tal cual o en base64. */
export function parseServiceAccount(raw: string): ServiceAccount {
  const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  const parsed = JSON.parse(text) as Partial<ServiceAccount>;
  if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
    throw new Error('FCM_SERVICE_ACCOUNT debe traer project_id, client_email y private_key.');
  }
  return { project_id: parsed.project_id, client_email: parsed.client_email, private_key: parsed.private_key };
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const base64url = (input: Buffer | string) => Buffer.from(input).toString('base64url');

/** Canal de notificaciones de la app (lo crea `App.kt`): sin él Android 8+ no muestra el aviso. */
export const ANDROID_CHANNEL_ID = 'alertas_precio';

/**
 * Envío por la API HTTP v1 de Firebase Cloud Messaging, sin firebase-admin: solo se firma un JWT con la
 * clave de la cuenta de servicio, se cambia por un token de acceso (que se guarda hasta que vence) y
 * se llama a `messages:send`. Así no se suma una dependencia pesada a una función serverless.
 */
export class FcmSender implements PushSender {
  private cached: { token: string; expiresAt: number } | null = null;

  constructor(
    private readonly account: ServiceAccount,
    private readonly http: typeof fetch = fetch,
    private readonly now: () => number = Date.now
  ) {}

  private async accessToken(): Promise<string> {
    if (this.cached && this.cached.expiresAt - 60_000 > this.now()) {
      return this.cached.token;
    }
    const issuedAt = Math.floor(this.now() / 1000);
    const unsigned = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(
      JSON.stringify({ iss: this.account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: issuedAt, exp: issuedAt + 3600 })
    )}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(this.account.private_key);
    const response = await this.http(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${base64url(signature)}` }),
    });
    if (!response.ok) {
      throw new Error(`Google OAuth respondió ${response.status}: no se pudo obtener el token de FCM`);
    }
    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) {
      throw new Error('Google OAuth no devolvió access_token');
    }
    this.cached = { token: body.access_token, expiresAt: this.now() + (body.expires_in ?? 3600) * 1000 };
    return body.access_token;
  }

  async send(token: string, message: PushMessage): Promise<PushResult> {
    const response = await this.http(`https://fcm.googleapis.com/v1/projects/${this.account.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: message.title, body: message.body },
          data: message.data ?? {},
          android: { priority: 'HIGH', notification: { channel_id: ANDROID_CHANNEL_ID } },
        },
      }),
    });
    if (response.ok) {
      return 'sent';
    }
    const detail = await response.text().catch(() => '');
    // 404 UNREGISTERED o 400 con token inválido: el dispositivo ya no existe, reintentar no sirve.
    if (response.status === 404 || /UNREGISTERED|registration token is not a valid/i.test(detail)) {
      return 'invalid_token';
    }
    if (response.status === 401) {
      this.cached = null; // el token de acceso pudo vencer antes de lo anunciado: el reintento pedirá otro
    }
    throw new Error(`FCM respondió ${response.status}: ${detail.slice(0, 200)}`);
  }
}

/** null si no hay credenciales: sin FCM la app sigue igual, solo que sin notificaciones push. */
export function createFcmSenderFromEnv(env: NodeJS.ProcessEnv = process.env): FcmSender | null {
  const raw = env.FCM_SERVICE_ACCOUNT;
  if (!raw) {
    return null;
  }
  try {
    return new FcmSender(parseServiceAccount(raw));
  } catch (err) {
    console.error('FCM_SERVICE_ACCOUNT inválida; las notificaciones push quedan desactivadas:', err instanceof Error ? err.message : err);
    return null;
  }
}
