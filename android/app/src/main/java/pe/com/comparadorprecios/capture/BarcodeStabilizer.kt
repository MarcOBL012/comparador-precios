package pe.com.comparadorprecios.capture

import pe.com.comparadorprecios.util.Gtin

/**
 * Regla de aceptación de una lectura de código de barras, sin depender de la cámara ni de ML Kit
 * (por eso se puede probar). Un código se acepta solo si:
 *
 *  1. tiene el dígito verificador correcto (descarta un dígito mal leído), y
 *  2. aparece en dos fotogramas seguidos (descarta un destello o un desenfoque pasajero).
 *
 * Y se entrega una sola vez: después de aceptar, ignora todo hasta [reset].
 */
class BarcodeStabilizer(private val onStable: (String) -> Unit) {
    private var lastCode: String? = null
    private var delivered = false

    /** Las lecturas de UN fotograma (puede haber varios códigos a la vista). */
    fun accept(readings: List<String>) {
        if (delivered) return
        val code = readings.firstOrNull { Gtin.isValid(it) }
        if (code == null) {
            lastCode = null // un fotograma sin código válido corta la racha
            return
        }
        if (code == lastCode) {
            delivered = true
            onStable(code)
        } else {
            lastCode = code
        }
    }

    fun reset() {
        lastCode = null
        delivered = false
    }

    val isDelivered: Boolean get() = delivered
}
