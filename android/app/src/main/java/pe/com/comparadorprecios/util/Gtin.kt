package pe.com.comparadorprecios.util

/**
 * Validación de códigos de barras de producto (EAN-8, UPC-A, EAN-13 y GTIN-14).
 *
 * La cámara a veces lee mal un dígito (desenfoque, reflejo). El último dígito de un código es un
 * verificador calculado con los demás: si no coincide, la lectura se descarta en el celular y ni
 * siquiera se llama al servidor. Es la misma regla que valida el backend (lib/barcode/ean.ts).
 */
object Gtin {
    private val VALID_LENGTHS = setOf(8, 12, 13, 14)

    fun isValid(code: String): Boolean {
        if (code.length !in VALID_LENGTHS || !code.all { it in '0'..'9' }) return false
        // Pesos 3 y 1 alternados empezando por 3 desde el dígito anterior al verificador.
        val sum = code.dropLast(1).reversed().mapIndexed { index, digit ->
            (digit - '0') * if (index % 2 == 0) 3 else 1
        }.sum()
        return (10 - sum % 10) % 10 == code.last() - '0'
    }
}
