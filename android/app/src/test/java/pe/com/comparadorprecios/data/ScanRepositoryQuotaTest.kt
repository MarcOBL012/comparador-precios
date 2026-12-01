package pe.com.comparadorprecios.data

import kotlinx.coroutines.test.runTest
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

class ScanRepositoryQuotaTest {

    /** Una API que siempre responde `code` con ese cuerpo JSON, como lo haría el backend. */
    private fun apiFailing(code: Int, body: String): ScanApi = object : ScanApi {
        private fun <T> fail(): Nothing = throw HttpException(
            Response.error<T>(code, body.toResponseBody("application/json".toMediaType()))
        )

        override suspend fun scan(request: ScanRequest): ScanResponse = fail<ScanResponse>()
        override suspend fun barcode(request: BarcodeRequest): ScanResponse = fail<ScanResponse>()
        override suspend fun usage(): UsageSnapshot = fail<UsageSnapshot>()
        override suspend fun prices(request: PricesRequest): PricesResponse = fail<PricesResponse>()
        override suspend fun insights(request: InsightsRequest): InsightsResponse = fail<InsightsResponse>()
        override suspend fun nearbyStores(request: NearbyStoresRequest): NearbyStoresResponse = fail<NearbyStoresResponse>()
        override suspend fun route(request: RouteRequest): RouteResponse = fail<RouteResponse>()
    }

    private val quotaBody = """
        {"error":"Llegaste a tu límite de 5 escaneos con IA de hoy.","codigo":"cuota_agotada",
         "cuota":{"plan":"free","reinicia":"2026-12-01T05:00:00.000Z",
                  "cuotas":{"scan_ia":{"usados":5,"limite":5,"restantes":0},
                            "insights_ia":{"usados":3,"limite":20,"restantes":17}}}}
    """.trimIndent()

    @Test
    fun `429 produce QuotaExceeded con el estado del cupo para mostrarlo`() = runTest {
        val repository = ScanRepository(apiFailing(429, quotaBody))
        try {
            repository.scan("uri")
            fail("debía lanzar QuotaExceeded")
        } catch (e: ScanError.QuotaExceeded) {
            assertEquals("Llegaste a tu límite de 5 escaneos con IA de hoy.", e.message)
            val cuota = e.cuota!!
            assertEquals("free", cuota.plan)
            assertFalse(cuota.isPremium)
            assertEquals(0, cuota.scans!!.restantes)
            assertEquals(17, cuota.insights!!.restantes)
            assertEquals("2026-12-01T05:00:00.000Z", cuota.reinicia)
        }
    }

    @Test
    fun `429 con un cuerpo ilegible igual avisa del limite, sin perder el error`() = runTest {
        val repository = ScanRepository(apiFailing(429, "<html>Too Many</html>"))
        try {
            repository.insights(Identification("a", "b", "c", "abarrotes", 1.0), "auto")
            fail("debía lanzar QuotaExceeded")
        } catch (e: ScanError.QuotaExceeded) {
            assertTrue(e.message!!.contains("límite"))
            assertNull(e.cuota)
        }
    }

    @Test
    fun `404 con codigo_no_encontrado produce BarcodeNotFound con el mensaje del servidor`() = runTest {
        val body = """{"error":"No encontramos ese código de barras en las tiendas.","codigo":"codigo_no_encontrado"}"""
        val repository = ScanRepository(apiFailing(404, body))
        try {
            repository.barcode("7751271034098")
            fail("debía lanzar BarcodeNotFound")
        } catch (e: ScanError.BarcodeNotFound) {
            assertEquals("No encontramos ese código de barras en las tiendas.", e.message)
        }
    }

    @Test
    fun `404 de cualquier otra cosa no se confunde con un codigo no encontrado`() = runTest {
        val repository = ScanRepository(apiFailing(404, "{}"))
        try {
            repository.barcode("7751271034098")
            fail("debía lanzar ScanError.Server")
        } catch (e: ScanError.Server) {
            assertTrue(e.message!!.contains("404"))
        }
    }

    @Test
    fun `502 en el codigo de barras dice que fallaron las tiendas, no que la foto era mala`() = runTest {
        val repository = ScanRepository(apiFailing(502, """{"error":"x","codigo":"servicio_externo"}"""))
        try {
            repository.barcode("7751271034098")
            fail("debía lanzar ScanError.Server")
        } catch (e: ScanError.Server) {
            assertTrue(e.message!!.contains("tiendas"))
        }
    }

    @Test
    fun `502 en el escaneo por foto sigue siendo IdentificationFailed`() = runTest {
        val repository = ScanRepository(apiFailing(502, "{}"))
        try {
            repository.scan("uri")
            fail("debía lanzar IdentificationFailed")
        } catch (e: ScanError.IdentificationFailed) {
            assertTrue(e.message!!.contains("mejor luz"))
        }
    }

    @Test
    fun `401 en el cupo cierra la sesion como en el resto de la app`() = runTest {
        val repository = ScanRepository(apiFailing(401, "{}"))
        try {
            repository.usage()
            fail("debía lanzar Unauthorized")
        } catch (e: ScanError.Unauthorized) {
            assertNotNull(e.message)
        }
    }

    @Test
    fun `lee el cupo y la respuesta del escaneo con cuota aunque falten campos`() {
        val usage = RetrofitProvider.json.decodeFromString<UsageSnapshot>(
            """{"plan":"premium","cuotas":{"scan_ia":{"usados":6,"limite":100,"restantes":94}},"reinicia":"2026-12-01T05:00:00.000Z"}"""
        )
        assertTrue(usage.isPremium)
        assertEquals(94, usage.scans!!.restantes)
        assertNull(usage.insights) // el servidor puede omitir métricas: no se rompe

        val scan = RetrofitProvider.json.decodeFromString<ScanResponse>(
            """{"identification":{"marca":"Gloria","nombre":"Leche","presentacion":"400g","categoria":"abarrotes","confianza":1.0},
                "tiendas":[],"busquedaWeb":"no_aplica","origen":"tienda","codigo":"7751271034098",
                "cuota":{"plan":"free","cuotas":{"scan_ia":{"usados":1,"limite":5,"restantes":4}},"reinicia":"x"}}"""
        )
        assertEquals("tienda", scan.origen)
        assertEquals(4, scan.cuota!!.scans!!.restantes)
        // Una respuesta de un servidor anterior (sin cuota) también se entiende.
        val old = RetrofitProvider.json.decodeFromString<ScanResponse>(
            """{"identification":{"marca":"a","nombre":"b","presentacion":"c","categoria":"d","confianza":0.9},"tiendas":[]}"""
        )
        assertNull(old.cuota)
    }
}
