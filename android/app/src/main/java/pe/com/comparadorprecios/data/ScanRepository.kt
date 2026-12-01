package pe.com.comparadorprecios.data

import retrofit2.HttpException
import java.io.IOException

/** Errores de dominio mapeados desde HTTP — mensajes accionables en español. */
sealed class ScanError(message: String, cause: Throwable? = null) : RuntimeException(message, cause) {
    class Validation(message: String) : ScanError(message)
    class IdentificationFailed(message: String) : ScanError(message)
    class Unauthorized(message: String) : ScanError(message)
    class Server(message: String) : ScanError(message)
    class Network(message: String, cause: Throwable? = null) : ScanError(message, cause)

    /** HTTP 429: se agotó el cupo diario de IA. `cuota` trae el plan y el uso para mostrarlo. */
    class QuotaExceeded(message: String, val cuota: UsageSnapshot?) : ScanError(message)

    /** Ni las tiendas ni la base abierta conocen ese código: hay que identificarlo con una foto. */
    class BarcodeNotFound(message: String) : ScanError(message)
}

class ScanRepository(private val api: ScanApi) {
    suspend fun scan(
        imageDataUri: String,
        contexto: DeviceContextPayload? = null,
        categoria: String? = null,
    ): ScanResponse =
        mapErrors(
            validationMessage = { detail ->
                "La imagen no es válida. Toma otra foto (JPG/PNG, menos de ~3 MB). ${detail.orEmpty()}".trim()
            },
        ) { api.scan(ScanRequest(imageDataUri, contexto, categoria)) }

    /** Sin IA: busca el código exacto en las tiendas. No consume el cupo diario. */
    suspend fun barcode(code: String, contexto: DeviceContextPayload? = null): ScanResponse =
        mapErrors(
            validationMessage = { "No se leyó bien el código de barras. Vuelve a escanearlo." },
            badGatewayMessage = "No pudimos consultar las tiendas ahora. Reintenta en unos minutos.",
        ) { api.barcode(BarcodeRequest(code, contexto)) }

    /** Plan y cupo diario de IA, para el indicador de la cámara. */
    suspend fun usage(): UsageSnapshot =
        mapErrors(validationMessage = { "No se pudo leer tu cupo." }) { api.usage() }

    suspend fun prices(identification: Identification, contexto: DeviceContextPayload? = null): PricesResponse =
        mapErrors(
            validationMessage = { "No se pudo buscar este producto: faltan datos para identificarlo." },
        ) { api.prices(PricesRequest(identification, contexto)) }

    suspend fun insights(identification: Identification, modo: String, perfil: List<String> = emptyList()): InsightsResponse =
        mapErrors(
            validationMessage = { "Este producto no tiene datos suficientes para generar consejos." },
        ) { api.insights(InsightsRequest(identification, modo, perfil)) }

    suspend fun route(origen: GeoPoint, destino: GeoPoint): RouteResponse =
        mapErrors(
            validationMessage = { "No se pudo calcular la ruta con esas ubicaciones." },
        ) { api.route(RouteRequest(origen, destino)) }

    suspend fun nearbyStores(cadenas: List<String>, lat: Double, lng: Double): NearbyStoresResponse =
        mapErrors(
            validationMessage = { "No se pudo buscar tiendas con esa ubicación." },
        ) { api.nearbyStores(NearbyStoresRequest(cadenas, lat, lng)) }

    private suspend fun <T> mapErrors(
        validationMessage: (detail: String?) -> String,
        /** Qué decir si falla un servicio externo (502); por defecto, el de la identificación por foto. */
        badGatewayMessage: String? = null,
        call: suspend () -> T,
    ): T {
        try {
            return call()
        } catch (e: HttpException) {
            val raw = e.response()?.errorBody()?.string() // el cuerpo solo se puede leer una vez
            val detail = raw?.take(300)
            val body = raw?.let { runCatching { RetrofitProvider.json.decodeFromString<ErrorBody>(it) }.getOrNull() }
            throw when (e.code()) {
                400 -> ScanError.Validation(validationMessage(detail))
                401 -> ScanError.Unauthorized("Tu sesión expiró. Inicia sesión de nuevo.")
                404 -> if (body?.codigo == "codigo_no_encontrado") {
                    ScanError.BarcodeNotFound(body.error.ifBlank { "No encontramos ese código de barras." })
                } else {
                    ScanError.Server("No se encontró lo que buscabas (404).")
                }
                429 -> ScanError.QuotaExceeded(
                    body?.error?.takeIf { it.isNotBlank() } ?: "Llegaste a tu límite diario. Se reinicia a medianoche.",
                    body?.cuota,
                )
                502 -> if (badGatewayMessage != null) {
                    ScanError.Server(badGatewayMessage)
                } else {
                    ScanError.IdentificationFailed(
                        "No se pudo identificar el producto. Reintenta con mejor luz y el empaque visible."
                    )
                }
                else -> ScanError.Server("Error del servidor (${e.code()}). Reintenta en unos segundos.")
            }
        } catch (e: IOException) {
            throw ScanError.Network("Sin conexión o el servidor tardó demasiado. Revisa tu internet y reintenta.", e)
        }
    }
}
