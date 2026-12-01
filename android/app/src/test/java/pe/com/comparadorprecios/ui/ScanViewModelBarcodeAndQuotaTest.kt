package pe.com.comparadorprecios.ui

import androidx.arch.core.executor.testing.InstantTaskExecutorRule
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mock
import org.mockito.junit.MockitoJUnitRunner
import org.mockito.kotlin.anyOrNull
import org.mockito.kotlin.eq
import org.mockito.kotlin.never
import org.mockito.kotlin.verify
import org.mockito.kotlin.whenever
import pe.com.comparadorprecios.data.Identification
import pe.com.comparadorprecios.data.MetricUsage
import pe.com.comparadorprecios.data.ScanError
import pe.com.comparadorprecios.data.ScanRepository
import pe.com.comparadorprecios.data.ScanResponse
import pe.com.comparadorprecios.data.StoreResult
import pe.com.comparadorprecios.data.UsageSnapshot

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(MockitoJUnitRunner::class)
class ScanViewModelBarcodeAndQuotaTest {

    @get:Rule
    val instantTask = InstantTaskExecutorRule()

    @Mock
    lateinit var repository: ScanRepository

    private val dispatcher = StandardTestDispatcher()
    private val code = "7751271034098"

    @Before
    fun setup() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val identification = Identification("GLORIA", "Leche Entera UHT Bolsa", "800ml", "abarrotes", 1.0)
    private fun usage(used: Int, limit: Int = 5, plan: String = "free") = UsageSnapshot(
        plan = plan,
        cuotas = mapOf("scan_ia" to MetricUsage(used, limit, limit - used)),
        reinicia = "2026-12-01T05:00:00.000Z",
    )

    @Test
    fun `el codigo de barras identifica sin IA y deja las tiendas ordenadas por precio`() = runTest(dispatcher) {
        whenever(repository.barcode(eq(code), anyOrNull())).thenReturn(
            ScanResponse(
                identification,
                listOf(
                    StoreResult("Wong", "encontrado", "Leche GLORIA 800ml", 4.6, "https://wong.pe/1"),
                    StoreResult("Plaza Vea", "encontrado", "Leche GLORIA 800ml", 4.2, "https://plazavea.com.pe/1"),
                ),
                origen = "tienda",
            )
        )
        val vm = ScanViewModel(repository)

        vm.scanBarcode(code)
        dispatcher.scheduler.advanceUntilIdle()

        val state = vm.state.value as ScanUiState.Success
        assertEquals(listOf("Plaza Vea", "Wong"), state.tiendas.map { it.tienda })
        // Lo importante del ahorro: por esta vía NUNCA se llama a la IA (a la foto).
        verify(repository, never()).scan(org.mockito.kotlin.any(), anyOrNull(), anyOrNull())
    }

    @Test
    fun `si ninguna tienda tiene el codigo queda en BarcodeNotFound con el codigo leido`() = runTest(dispatcher) {
        whenever(repository.barcode(eq(code), anyOrNull())).thenThrow(ScanError.BarcodeNotFound("No encontramos ese código"))
        val vm = ScanViewModel(repository)

        vm.scanBarcode(code)
        dispatcher.scheduler.advanceUntilIdle()

        assertEquals(ScanUiState.BarcodeNotFound(code, "No encontramos ese código"), vm.state.value)
    }

    @Test
    fun `al agotarse el cupo muestra la pantalla de limite y recuerda el cupo`() = runTest(dispatcher) {
        whenever(repository.scan(eq("uri"), anyOrNull(), anyOrNull()))
            .thenThrow(ScanError.QuotaExceeded("Llegaste a tu límite", usage(5)))
        val vm = ScanViewModel(repository)

        vm.scan("uri")
        dispatcher.scheduler.advanceUntilIdle()

        val state = vm.state.value as ScanUiState.QuotaExceeded
        assertEquals("Llegaste a tu límite", state.message)
        assertEquals(0, state.cuota!!.scans!!.restantes)
        assertEquals(5, vm.usage.value!!.scans!!.usados) // el indicador de la cámara también se actualiza
    }

    @Test
    fun `un escaneo exitoso actualiza el cupo con lo que respondio el servidor, sin otra llamada`() = runTest(dispatcher) {
        whenever(repository.scan(eq("uri"), anyOrNull(), anyOrNull()))
            .thenReturn(ScanResponse(identification, emptyList(), cuota = usage(3)))
        val vm = ScanViewModel(repository)
        assertNull(vm.usage.value)

        vm.scan("uri")
        dispatcher.scheduler.advanceUntilIdle()

        assertEquals(2, vm.usage.value!!.scans!!.restantes)
        verify(repository, never()).usage()
    }

    @Test
    fun `refreshUsage lee el cupo, y si falla conserva el ultimo valor sin romper nada`() = runTest(dispatcher) {
        whenever(repository.usage()).thenReturn(usage(1)).thenThrow(ScanError.Network("sin conexión"))
        val vm = ScanViewModel(repository)

        vm.refreshUsage()
        dispatcher.scheduler.advanceUntilIdle()
        assertEquals(4, vm.usage.value!!.scans!!.restantes)

        vm.refreshUsage() // ahora sin red
        dispatcher.scheduler.advanceUntilIdle()
        assertEquals(4, vm.usage.value!!.scans!!.restantes)
        assertTrue(vm.state.value is ScanUiState.Idle)
    }

    @Test
    fun `no lanza dos escaneos a la vez, mientras carga ignora un segundo codigo`() = runTest(dispatcher) {
        whenever(repository.barcode(eq(code), anyOrNull())).thenReturn(ScanResponse(identification, emptyList()))
        val vm = ScanViewModel(repository)

        vm.scanBarcode(code)
        vm.scanBarcode(code)
        dispatcher.scheduler.advanceUntilIdle()

        verify(repository).barcode(eq(code), anyOrNull())
    }
}
