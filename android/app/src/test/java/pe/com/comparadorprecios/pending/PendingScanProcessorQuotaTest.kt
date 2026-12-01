package pe.com.comparadorprecios.pending

import android.app.Application
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.kotlin.any
import org.mockito.kotlin.anyOrNull
import org.mockito.kotlin.mock
import org.mockito.kotlin.times
import org.mockito.kotlin.verify
import org.mockito.kotlin.whenever
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import pe.com.comparadorprecios.data.ScanError
import pe.com.comparadorprecios.data.ScanRepository
import pe.com.comparadorprecios.history.AppDatabase
import pe.com.comparadorprecios.history.HistoryRepository
import java.io.File

/** Con el cupo diario agotado, las fotos pendientes NO se pierden ni se marcan como fallidas. */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class)
class PendingScanProcessorQuotaTest {

    private lateinit var db: AppDatabase
    private lateinit var pending: PendingScanRepository
    private lateinit var processor: PendingScanProcessor
    private lateinit var imagesDir: File
    private val scans: ScanRepository = mock()

    @Before
    fun setup() {
        val context = ApplicationProvider.getApplicationContext<Application>()
        db = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).allowMainThreadQueries().build()
        imagesDir = File(context.cacheDir, "test-pending-quota-${System.nanoTime()}")
        pending = PendingScanRepository(db.pendingScanDao(), imagesDir)
        processor = PendingScanProcessor(pending, scans, HistoryRepository(db.historyDao()))
    }

    @After
    fun tearDown() {
        db.close()
        imagesDir.deleteRecursively()
    }

    @Test
    fun `al agotarse el cupo corta, deja la cola intacta y sin marcar error`() = runTest {
        whenever(scans.scan(any(), anyOrNull(), anyOrNull())).thenThrow(ScanError.QuotaExceeded("límite diario", null))
        pending.enqueue("data:image/jpeg;base64,AAA", null, categoria = null, createdAt = 1L)
        pending.enqueue("data:image/jpeg;base64,BBB", null, categoria = null, createdAt = 2L)
        pending.enqueue("data:image/jpeg;base64,CCC", null, categoria = null, createdAt = 3L)

        val result = processor.processAll(saveBattery = false)

        assertTrue(result.quotaExceeded)
        assertEquals(0, result.processed)
        assertEquals(0, result.failed) // no es culpa de la foto
        val left = pending.current()
        assertEquals(3, left.size) // ninguna se perdió
        assertTrue(left.all { it.lastError == null }) // y ninguna quedó marcada como fallida
        left.forEach { assertTrue(File(it.imagePath).exists()) }
        // No insiste con las demás: hoy tampoco pasarían, y cada intento es una llamada al servidor.
        verify(scans, times(1)).scan(any(), anyOrNull(), anyOrNull())
    }

    @Test
    fun `una cola vacia no marca cupo agotado`() = runTest {
        assertFalse(processor.processAll(saveBattery = false).quotaExceeded)
        assertNull(pending.current().firstOrNull())
    }
}
