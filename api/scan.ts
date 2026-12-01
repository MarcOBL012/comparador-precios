import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleScan } from '../lib/scanHandler.js';
import { ValidationError, IdentificationError, QuotaExceededError } from '../lib/errors.js';
import { authenticate } from '../lib/auth.js';
import { toErrorResult } from '../lib/http/respond.js';
import { getUsage } from '../lib/usage/runtime.js';
import type { UsageService } from '../lib/usage/service.js';

export const maxDuration = 60;

/** Si el contador no se puede construir (p. ej. falta DATABASE_URL) el escaneo sigue sin cupo, no se cae. */
function usageOrNull(): UsageService | null {
  try {
    return getUsage();
  } catch (err) {
    console.error('Cuota deshabilitada en /api/scan:', err);
    return null;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método no permitido. Usa POST.' });
    return;
  }

  const user = await authenticate(req);
  if (!user) {
    res.status(401).json({ error: 'No autenticado. Inicia sesión para escanear.' });
    return;
  }

  try {
    const usage = usageOrNull();
    const result = await handleScan(req.body, {
      quota: usage ? { reserve: () => usage.reserve(user.clerkId, 'scan_ia') } : undefined,
    });
    // El cupo que queda viaja en la misma respuesta: la app actualiza su contador sin otra llamada.
    const cuota = usage ? await usage.status(user.clerkId).catch(() => undefined) : undefined;
    res.status(200).json(cuota ? { ...result, cuota } : result);
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      const result = toErrorResult(err);
      for (const [name, value] of Object.entries(result.headers ?? {})) res.setHeader(name, value);
      res.status(result.status).json(result.body);
      return;
    }
    console.error('POST /api/scan failed:', err);
    if (err instanceof IdentificationError && err.cause) {
      console.error('IdentificationError cause:', err.cause);
    }
    if (err instanceof ValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof IdentificationError) {
      res.status(502).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
}
