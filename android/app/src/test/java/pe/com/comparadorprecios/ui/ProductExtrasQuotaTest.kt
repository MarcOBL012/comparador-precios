package pe.com.comparadorprecios.ui

import androidx.arch.core.executor.testing.InstantTaskExecutorRule
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mock
import org.mockito.junit.MockitoJUnitRunner
import org.mockito.kotlin.any
import org.mockito.kotlin.whenever
import pe.com.comparadorprecios.data.Identification
import pe.com.comparadorprecios.data.InsightsMode
import pe.com.comparadorprecios.data.InsightsModeStore
import pe.com.comparadorprecios.data.ScanError
import pe.com.comparadorprecios.data.ScanRepository

private class QuotaModeStore : InsightsModeStore {
    override val mode = MutableStateFlow(InsightsMode.AUTO)
    override suspend fun setMode(mode: String) {
        this.mode.value = mode
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(MockitoJUnitRunner::class)
class ProductExtrasQuotaTest {

    @get:Rule
    val instantTask = InstantTaskExecutorRule()

    @Mock
    lateinit var repository: ScanRepository

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setup() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    @Test
    fun `al agotarse el cupo de consejos queda en QuotaExceeded (no es un error y reintentar no sirve)`() = runTest(dispatcher) {
        whenever(repository.insights(any(), any(), any()))
            .thenThrow(ScanError.QuotaExceeded("Llegaste a tu límite de 20 consultas de hoy.", null))

        val vm = ProductExtrasViewModel(
            identification = Identification("Gloria", "Leche evaporada", "400g", "abarrotes", 0.9),
            chains = emptyList(),
            repository = repository,
            modeStore = QuotaModeStore(),
            locationProvider = { null },
            profileInterests = flowOf(emptySet()),
        )
        dispatcher.scheduler.advanceUntilIdle()

        assertEquals(InsightsUiState.QuotaExceeded("Llegaste a tu límite de 20 consultas de hoy."), vm.insights.value)
    }
}
