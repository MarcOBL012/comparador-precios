import type { VercelRequest, VercelResponse } from '@vercel/node';
import { isAuthenticated } from '../lib/auth.js';
import { handleBarcode } from '../lib/barcode/handler.js';
import { NotFoundError, UpstreamError, ValidationError } from '../lib/errors.js';

export const maxDuration = 30;

/**
 * POST /api/barcode — identifica un producto por su código de barras. No usa IA (busca el código
 * exacto en las tiendas), por eso no cuenta contra el límite diario de escaneos con IA.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método no permitido. Usa POST.' });
    return;
  }

  if (!(await isAuthenticated(req))) {
    res.status(401).json({ error: 'No autenticado. Inicia sesión para escanear.' });
    return;
  }

  try {
    res.status(200).json(await handleBarcode(req.body));
  } catch (err) {
    if (err instanceof ValidationError) {
      res.status(400).json({ error: err.message, codigo: 'validacion' });
      return;
    }
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: err.message, codigo: 'codigo_no_encontrado' });
      return;
    }
    if (err instanceof UpstreamError) {
      console.error('POST /api/barcode: las tiendas no respondieron:', err.cause ?? err);
      res.status(502).json({ error: err.message, codigo: 'servicio_externo' });
      return;
    }
    console.error('POST /api/barcode failed:', err);
    res.status(500).json({ error: 'Error interno del servidor.', codigo: 'error_interno' });
  }
}
