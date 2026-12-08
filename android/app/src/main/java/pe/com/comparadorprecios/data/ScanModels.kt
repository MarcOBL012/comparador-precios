package pe.com.comparadorprecios.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** Contexto del dispositivo que el backend usa para decidir cuánto buscar (ver lib/searchStores.ts). */
@Serializable
data class DeviceContextPayload(
    val ahorroBateria: Boolean,
)

/** Request — el backend exige data URI completa con 1 de 4 tipos y base64 sin saltos. */
@Serializable
data class ScanRequest(
    val image: String,
    val contexto: DeviceContextPayload? = null,
    /** Categoría marcada antes de la foto; null = que la IA decida sola. */
    val categoria: String? = null,
)

/** Identificación visual devuelta por el backend (Plan 1). */
@Serializable
data class Identification(
    val marca: String,
    val nombre: String,
    val presentacion: String,
    val categoria: String,
    val confianza: Double,
    // Escaneos guardados antes de que el backend devolviera el tipo no lo traen.
    val tipo: String = "",
    /** Código o nombre de modelo tal como está impreso; "" si no tiene o es un escaneo antiguo. */
    val modelo: String = "",
    /** Ficha del producto según su categoría (RAM, talla, sabor...); solo viene en escaneos nuevos. */
    val especificaciones: List<Spec> = emptyList(),
)

/** Una característica del producto, ej. atributo "RAM" y valor "8 GB". */
@Serializable
data class Spec(
    val atributo: String,
    val valor: String,
)

/**
 * Resultado por tienda. `estado` es exactamente uno de
 * "encontrado" | "no_encontrado" | "error" (contrato backend, Plan 2).
 */
@Serializable
data class StoreResult(
    val tienda: String,
    val estado: String,
    val producto: String? = null,
    val precio: Double? = null,
    val url: String? = null,
    val mensaje: String? = null,
    /**
     * "web" = precio visto en Google Shopping. "busqueda_web" = último recurso: un link de una
     * búsqueda normal, SIN precio confirmado (ver lib/stores/googleSearch.ts en el backend).
     * null = consultado directo a la tienda.
     */
    val fuente: String? = null,
    /** Solo con "no_encontrado": por qué ningún producto de la tienda sirvió. */
    val motivo: String? = null,
) {
    val isFound: Boolean get() = estado == "encontrado"
    val isFromWeb: Boolean get() = fuente == "web"
    val isFromWebSearchFallback: Boolean get() = fuente == "busqueda_web"
}

@Serializable
data class ScanResponse(
    val identification: Identification,
    // Confianza baja → el backend devuelve [] (no se buscaron tiendas) y `lowConfidence = true`.
    val tiendas: List<StoreResult> = emptyList(),
    val busquedaWeb: String = WEB_SEARCH_NOT_APPLICABLE,
    /** El backend decide si la confianza fue baja; null = backend antiguo, se usa el umbral local. */
    val lowConfidence: Boolean? = null,
    /** Explicación unificada de por qué no hubo precios (o por qué no se buscó) y qué probar. */
    val sinResultados: String? = null,
    /** Cupo diario de IA que queda tras este escaneo; el backend lo agrega a /api/scan. */
    val cuota: UsageSnapshot? = null,
    /** Solo en /api/barcode: "tienda" u "openfoodfacts". */
    val origen: String? = null,
)

/** Búsqueda por código de barras: no usa IA, así que no gasta el cupo diario. */
@Serializable
data class BarcodeRequest(
    val codigo: String,
    val contexto: DeviceContextPayload? = null,
)

@Serializable
data class PricesRequest(
    val identification: Identification,
    val contexto: DeviceContextPayload? = null,
)

@Serializable
data class PricesResponse(
    val tiendas: List<StoreResult> = emptyList(),
    val busquedaWeb: String = WEB_SEARCH_NOT_APPLICABLE,
    val sinResultados: String? = null,
)

@Serializable
data class ErrorBody(
    val error: String = "",
    /** Código estable del error: "codigo_no_encontrado", "cuota_agotada"... */
    val codigo: String = "",
    /** Solo en `cuota_agotada` (HTTP 429): cuánto lleva la persona hoy. */
    val cuota: UsageSnapshot? = null,
)

/** Uso de una métrica de IA en el día. */
@Serializable
data class MetricUsage(
    val usados: Int = 0,
    val limite: Int = 0,
    val restantes: Int = 0,
)

/** Plan y cupo diario de IA (GET /api/v1/usage). */
@Serializable
data class UsageSnapshot(
    val plan: String = PLAN_FREE,
    val cuotas: Map<String, MetricUsage> = emptyMap(),
    /** Medianoche de Lima, en ISO. */
    val reinicia: String = "",
) {
    val isPremium: Boolean get() = plan == PLAN_PREMIUM
    val scans: MetricUsage? get() = cuotas[METRIC_SCAN]
    val insights: MetricUsage? get() = cuotas[METRIC_INSIGHTS]
}

const val PLAN_FREE = "free"
const val PLAN_PREMIUM = "premium"
const val METRIC_SCAN = "scan_ia"
const val METRIC_INSIGHTS = "insights_ia"

const val WEB_SEARCH_NOT_APPLICABLE = "no_aplica"
const val WEB_SEARCH_SKIPPED_FOR_BATTERY = "omitida_por_bateria"

/**
 * Solo de respaldo para un backend que aún no manda `lowConfidence`: el backend es quien decide
 * (CONFIDENCE_THRESHOLD = 0.5 en lib/scanHandler.ts).
 */
const val LOW_CONFIDENCE_THRESHOLD = 0.5

fun Identification.isLowConfidence(): Boolean = confianza < LOW_CONFIDENCE_THRESHOLD

val Identification.title: String get() = "$marca $nombre $presentacion".trim()
