package pe.com.comparadorprecios.util

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GtinTest {

    @Test
    fun `acepta codigos reales de productos que venden las tiendas peruanas (prefijo 775)`() {
        assertTrue(Gtin.isValid("7751271034098")) // leche Gloria
        assertTrue(Gtin.isValid("7753749003353")) // cerveza Cusqueña
    }

    @Test
    fun `acepta EAN-8 y UPC-A`() {
        assertTrue(Gtin.isValid("96385074"))
        assertTrue(Gtin.isValid("036000291452"))
    }

    @Test
    fun `rechaza una lectura con el digito verificador errado (la camara leyo mal un numero)`() {
        assertFalse(Gtin.isValid("7751271034097"))
        assertFalse(Gtin.isValid("7751271034088"))
    }

    @Test
    fun `rechaza lo que no es un codigo`() {
        assertFalse(Gtin.isValid(""))
        assertFalse(Gtin.isValid("12345"))
        assertFalse(Gtin.isValid("77512710340981234")) // demasiado largo
        assertFalse(Gtin.isValid("77512ABC34098"))
    }
}
