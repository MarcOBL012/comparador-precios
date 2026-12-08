package pe.com.comparadorprecios.push

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.mockito.kotlin.any
import org.mockito.kotlin.mock
import org.mockito.kotlin.never
import org.mockito.kotlin.verify
import org.mockito.kotlin.whenever
import pe.com.comparadorprecios.data.DeviceView
import pe.com.comparadorprecios.data.RegisterDeviceRequest
import pe.com.comparadorprecios.data.WatchApi

class PushRegistrarTest {

    private class FakeStore(override var deviceId: String? = null, override var permissionAsked: Boolean = false) : PushStore

    private val api: WatchApi = mock()

    private fun registrar(store: PushStore = FakeStore(), available: Boolean = true, token: String? = "tok-123") =
        PushRegistrar(api, store, isAvailable = { available }, fetchToken = { token })

    @Test
    fun `registra el token de Firebase en el backend y recuerda el id del dispositivo`() = runTest {
        whenever(api.registerDevice(any())).thenReturn(DeviceView(id = "dev-1"))
        val store = FakeStore()

        assertTrue(registrar(store).register())

        verify(api).registerDevice(RegisterDeviceRequest("tok-123"))
        assertEquals("dev-1", store.deviceId)
    }

    @Test
    fun `sin Firebase configurado no hace nada ni llama a la red`() = runTest {
        assertFalse(registrar(available = false).register())

        verify(api, never()).registerDevice(any())
    }

    @Test
    fun `si Firebase no entrega token no registra`() = runTest {
        assertFalse(registrar(token = null).register())

        verify(api, never()).registerDevice(any())
    }

    @Test
    fun `usa el token que le pasa el servicio cuando Firebase lo rota`() = runTest {
        whenever(api.registerDevice(any())).thenReturn(DeviceView(id = "dev-2"))

        assertTrue(registrar(token = "otro").register(knownToken = "tok-nuevo"))

        verify(api).registerDevice(RegisterDeviceRequest("tok-nuevo"))
    }

    @Test
    fun `un fallo de red al registrar no es un error visible, solo devuelve false`() = runTest {
        whenever(api.registerDevice(any())).thenThrow(RuntimeException("sin red"))

        assertFalse(registrar().register())
    }

    @Test
    fun `al cerrar sesion da de baja el dispositivo y olvida su id`() = runTest {
        val store = FakeStore(deviceId = "dev-1")

        registrar(store).unregister()

        verify(api).unregisterDevice("dev-1")
        assertNull(store.deviceId)
    }

    @Test
    fun `cerrar sesion sin dispositivo registrado no llama al backend`() = runTest {
        registrar(FakeStore(deviceId = null)).unregister()

        verify(api, never()).unregisterDevice(any())
    }

    @Test
    fun `si la baja falla por falta de red igual olvida el id local`() = runTest {
        whenever(api.unregisterDevice(any())).thenThrow(RuntimeException("sin red"))
        val store = FakeStore(deviceId = "dev-1")

        registrar(store).unregister()

        assertNull(store.deviceId)
    }
}
