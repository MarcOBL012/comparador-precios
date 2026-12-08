package pe.com.comparadorprecios.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import pe.com.comparadorprecios.data.DeviceContextPayload
import pe.com.comparadorprecios.data.ScanError
import pe.com.comparadorprecios.data.ScanRepository
import pe.com.comparadorprecios.data.ScanResponse
import pe.com.comparadorprecios.data.UsageSnapshot
import pe.com.comparadorprecios.data.WEB_SEARCH_SKIPPED_FOR_BATTERY
import pe.com.comparadorprecios.data.isLowConfidence
import pe.com.comparadorprecios.util.PriceSorting

class ScanViewModel(
    private val repository: ScanRepository,
) : ViewModel() {

    private val _state = MutableStateFlow<ScanUiState>(ScanUiState.Idle)
    val state: StateFlow<ScanUiState> = _state.asStateFlow()

    /** Plan y cupo diario de IA; null hasta que el servidor responde (o si no hay red). */
    private val _usage = MutableStateFlow<UsageSnapshot?>(null)
    val usage: StateFlow<UsageSnapshot?> = _usage.asStateFlow()

    fun reset() {
        _state.value = ScanUiState.Idle
    }

    /** Lee el cupo de hoy. Si falla, el indicador simplemente no se muestra: no es crítico. */
    fun refreshUsage() {
        viewModelScope.launch {
            try {
                _usage.value = repository.usage()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // sin red o servidor caído: se mantiene el último valor conocido
            }
        }
    }

    /**
     * Cierra sesión desde el estado Unauthorized usando viewModelScope (Activity-scoped,
     * NO scoped al composable) para que la corrutina de signOut() sobreviva aunque la rama
     * Unauthorized se recomponga/dispose (p.ej. si algo más resetea el estado mientras tanto).
     * Colocar el reset a Idle en un `finally` alrededor de una llamada suspend garantiza que
     * signOut() corra hasta completarse (o falle) antes de limpiar el estado, en vez de que un
     * reset síncrono cancele la corrutina en su primer punto de suspensión (ver MainActivity).
     */
    fun signOutAfterUnauthorized(signOut: suspend () -> Unit) {
        if (_state.value !is ScanUiState.Unauthorized) return
        viewModelScope.launch {
            try {
                signOut()
            } finally {
                _state.value = ScanUiState.Idle
            }
        }
    }

    /** Foto + IA: cuenta contra el cupo diario. */
    fun scan(imageDataUri: String, saveBattery: Boolean = false, categoria: String? = null) {
        launchScan { repository.scan(imageDataUri, DeviceContextPayload(ahorroBateria = saveBattery), categoria) }
    }

    /** Código de barras + tiendas: sin IA, no gasta cupo. */
    fun scanBarcode(code: String, saveBattery: Boolean = false) {
        launchScan(barcode = code) { repository.barcode(code, DeviceContextPayload(ahorroBateria = saveBattery)) }
    }

    private fun launchScan(barcode: String? = null, call: suspend () -> ScanResponse) {
        if (_state.value is ScanUiState.Loading) return
        _state.value = ScanUiState.Loading
        viewModelScope.launch {
            try {
                val response = call()
                response.cuota?.let { _usage.value = it }
                val lowConfidence = response.lowConfidence ?: response.identification.isLowConfidence()
                _state.value = if (lowConfidence) {
                    ScanUiState.LowConfidence(response.identification, response.sinResultados)
                } else {
                    ScanUiState.Success(
                        identification = response.identification,
                        tiendas = PriceSorting.sortForDisplay(response.tiendas),
                        webSearchSkipped = response.busquedaWeb == WEB_SEARCH_SKIPPED_FOR_BATTERY,
                        sinResultados = response.sinResultados,
                    )
                }
            } catch (e: ScanError.Unauthorized) {
                _state.value = ScanUiState.Unauthorized(
                    e.message ?: "Tu sesión expiró. Inicia sesión de nuevo."
                )
            } catch (e: ScanError.QuotaExceeded) {
                e.cuota?.let { _usage.value = it }
                _state.value = ScanUiState.QuotaExceeded(
                    e.message ?: "Llegaste a tu límite diario.",
                    e.cuota ?: _usage.value,
                )
            } catch (e: ScanError.BarcodeNotFound) {
                _state.value = ScanUiState.BarcodeNotFound(
                    code = barcode.orEmpty(),
                    message = e.message ?: "No encontramos ese código de barras.",
                )
            } catch (e: ScanError.Validation) {
                _state.value = ScanUiState.Error(
                    e.message ?: "La imagen no es válida. Toma otra foto."
                )
            } catch (e: ScanError.IdentificationFailed) {
                _state.value = ScanUiState.Error(
                    e.message ?: "No se pudo identificar el producto."
                )
            } catch (e: ScanError) {
                _state.value = ScanUiState.Error(e.message ?: "Ocurrió un error. Reintenta.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.value = ScanUiState.Error("Error inesperado. Reintenta.")
            }
        }
    }
}
