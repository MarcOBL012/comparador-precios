package pe.com.comparadorprecios.capture

import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage

/**
 * Detecta códigos de barras de producto en el video de la cámara con ML Kit, SIN internet y sin costo
 * (todo ocurre en el celular). La decisión de cuándo una lectura es confiable la toma
 * [BarcodeStabilizer]; esta clase solo conecta la cámara con ML Kit.
 */
class BarcodeAnalyzer(onBarcode: (String) -> Unit) : ImageAnalysis.Analyzer {

    private val scanner = BarcodeScanning.getClient(
        BarcodeScannerOptions.Builder()
            // Los códigos de los productos de supermercado: EAN-13 (775… es Perú), EAN-8 y UPC-A (importados).
            .setBarcodeFormats(Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8, Barcode.FORMAT_UPC_A)
            .build()
    )
    private val stabilizer = BarcodeStabilizer(onBarcode)

    @ExperimentalGetImage
    override fun analyze(imageProxy: ImageProxy) {
        val mediaImage = imageProxy.image
        if (mediaImage == null || stabilizer.isDelivered) {
            imageProxy.close()
            return
        }
        scanner.process(InputImage.fromMediaImage(mediaImage, imageProxy.imageInfo.rotationDegrees))
            .addOnSuccessListener { barcodes -> stabilizer.accept(barcodes.mapNotNull { it.rawValue }) }
            .addOnCompleteListener { imageProxy.close() }
    }

    /** Permite una nueva lectura (al volver a entrar al modo código de barras). */
    fun reset() = stabilizer.reset()

    fun close() = scanner.close()
}
