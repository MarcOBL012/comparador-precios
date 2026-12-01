package pe.com.comparadorprecios.ui

/**
 * Cómo se identifica el producto en la cámara.
 *
 *  · PHOTO: foto + IA (Gemini). Funciona con cualquier producto, pero cuenta contra el cupo diario.
 *  · BARCODE: código de barras + tiendas. No usa IA, así que es ilimitado y más exacto; solo falla si
 *    ninguna tienda tiene ese código (entonces se sugiere la foto).
 */
enum class ScanMode { PHOTO, BARCODE }
