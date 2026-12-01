package pe.com.comparadorprecios.capture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BarcodeStabilizerTest {

    private val gloria = "7751271034098"
    private val cusquena = "7753749003353"

    private fun stabilizer(delivered: MutableList<String>) = BarcodeStabilizer { delivered += it }

    @Test
    fun `un codigo valido se acepta solo cuando se ve en dos fotogramas seguidos`() {
        val delivered = mutableListOf<String>()
        val s = stabilizer(delivered)

        s.accept(listOf(gloria))
        assertTrue("con una sola lectura todavia no", delivered.isEmpty())
        s.accept(listOf(gloria))

        assertEquals(listOf(gloria), delivered)
    }

    @Test
    fun `una lectura con el digito verificador errado nunca se acepta`() {
        val delivered = mutableListOf<String>()
        val s = stabilizer(delivered)

        repeat(5) { s.accept(listOf("7751271034097")) }

        assertTrue(delivered.isEmpty())
    }

    @Test
    fun `un fotograma sin codigo corta la racha (un destello no cuenta)`() {
        val delivered = mutableListOf<String>()
        val s = stabilizer(delivered)

        s.accept(listOf(gloria))
        s.accept(emptyList()) // se perdió el código
        s.accept(listOf(gloria))
        assertTrue(delivered.isEmpty())

        s.accept(listOf(gloria))
        assertEquals(listOf(gloria), delivered)
    }

    @Test
    fun `si cambia de codigo la racha empieza de nuevo con el nuevo`() {
        val delivered = mutableListOf<String>()
        val s = stabilizer(delivered)

        s.accept(listOf(gloria))
        s.accept(listOf(cusquena))
        assertTrue(delivered.isEmpty())
        s.accept(listOf(cusquena))

        assertEquals(listOf(cusquena), delivered)
    }

    @Test
    fun `con varios codigos a la vista toma el primero valido`() {
        val delivered = mutableListOf<String>()
        val s = stabilizer(delivered)

        s.accept(listOf("1234567890123", gloria))
        s.accept(listOf("1234567890123", gloria))

        assertEquals(listOf(gloria), delivered)
    }

    @Test
    fun `entrega una sola vez y luego ignora todo hasta reiniciar`() {
        val delivered = mutableListOf<String>()
        val s = stabilizer(delivered)

        repeat(4) { s.accept(listOf(gloria)) }
        s.accept(listOf(cusquena))
        s.accept(listOf(cusquena))
        assertEquals(listOf(gloria), delivered)
        assertTrue(s.isDelivered)

        s.reset()
        assertFalse(s.isDelivered)
        s.accept(listOf(cusquena))
        s.accept(listOf(cusquena))
        assertEquals(listOf(gloria, cusquena), delivered)
    }
}
