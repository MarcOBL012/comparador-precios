import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleInsights } from '../lib/extrasHandler.js';
import { QuotaExceededError, ValidationError } from '../lib/errors.js';
import { authenticate } from '../lib/auth.js';
import { toErrorResult } from '../lib/http/respond.js';
import { getUsage } from '../lib/usage/runtime.js';
import type { UsageService } from '../lib/usage/service.js';

export const maxDuration = 30;

/** Si el contador no se puede construir (p. ej. falta DATABASE_URL) los consejos siguen sin cupo, no se caen. */
function usageOrNull(): UsageService | null {
  try {
    return getUsage();
  } catch (err) {
    console.error('Cuota deshabilitada en /api/insights:', err);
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
    res.status(401).json({ error: 'No autenticado. Inicia sesión para ver datos del producto.' });
    return;
  }

  try {
    const usage = usageOrNull();
    res.status(200).json(
      await handleInsights(req.body, {
        quota: usage ? { reserve: () => usage.reserve(user.clerkId, 'insights_ia') } : undefined,
      })
    );
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      const result = toErrorResult(err);
      for (const [name, value] of Object.entries(result.headers ?? {})) res.setHeader(name, value);
      res.status(result.status).json(result.body);
      return;
    }
    if (err instanceof ValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    console.error('POST /api/insights failed:', err);
    res.status(502).json({ error: 'No se pudieron generar datos del producto.' });
  }
}
