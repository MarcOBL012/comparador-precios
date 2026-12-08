package pe.com.comparadorprecios.ui

import pe.com.comparadorprecios.data.Identification
import pe.com.comparadorprecios.data.StoreResult
import pe.com.comparadorprecios.data.UsageSnapshot

/** Estados de la pantalla de escaneo → resultados (spec + HANDOFF). */
sealed interface ScanUiState {
    data object Idle : ScanUiState
    data object Loading : ScanUiState

    /** El mensaje viene de ScanError.Unauthorized (ScanRepository) para mostrarlo antes de cerrar sesión. */
    data class Unauthorized(
        val message: String = "Tu sesión expiró. Inicia sesión de nuevo.",
    ) : ScanUiState

    /** Confianza baja → el backend devolvió tiendas: []. Reintentar o ingreso manual. */
    data class LowConfidence(val identification: Identification, val mensaje: String? = null) : ScanUiState

    /** Comparación lista. `tiendas` ya viene ordenada para mostrar (ver PriceSorting). */
    data class Success(
        val identification: Identification,
        val tiendas: List<StoreResult>,
        /** El backend omitió la búsqueda web porque el celular avisó batería baja. */
        val webSearchSkipped: Boolean = false,
        /** Por qué ninguna tienda lo tenía, ya redactado por el backend; null si alguna sí. */
        val sinResultados: String? = null,
    ) : ScanUiState

    data class Error(val message: String) : ScanUiState

    /** Se agotó el cupo diario de IA (HTTP 429). `cuota` trae el plan y el uso para mostrarlo. */
    data class QuotaExceeded(val message: String, val cuota: UsageSnapshot?) : ScanUiState

    /** Ninguna tienda reconoce ese código de barras: se ofrece identificarlo con una foto. */
    data class BarcodeNotFound(val code: String, val message: String) : ScanUiState
}
