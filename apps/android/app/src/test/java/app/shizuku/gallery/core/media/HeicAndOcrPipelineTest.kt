package app.shizuku.gallery.core.media

import app.shizuku.gallery.core.ocr.MlKitChineseOcrEngine
import app.shizuku.gallery.core.ocr.OcrResult
import app.shizuku.gallery.core.ocr.OcrTextCleaner
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HeicAndOcrPipelineTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun identifiesHeicAndHeifMimeTypesAndExtensionsAccurately() {
        assertTrue(AndroidHeicTranscoder.isHeicOrHeif("image/heic"))
        assertTrue(AndroidHeicTranscoder.isHeicOrHeif("image/HEIF"))
        assertTrue(AndroidHeicTranscoder.isHeicOrHeif("application/octet-stream", "IMG_001.HEIC"))
        assertFalse(AndroidHeicTranscoder.isHeicOrHeif("image/png", "sample.png"))
        assertFalse(AndroidHeicTranscoder.isHeicOrHeif("image/gif", "loop.gif"))
    }

    @Test
    fun nonHeicImagesPassThroughWithoutReEncoding() = runTest {
        val pngFile = File(tempFolder.newFolder("src"), "plain.png").apply {
            writeBytes(byteArrayOf(1, 2, 3, 4))
        }
        val outDir = tempFolder.newFolder("out")
        val transcoder = AndroidHeicTranscoder()

        val result = transcoder.transcodeIfNeeded(pngFile, "image/png", outDir)
        assertEquals(pngFile, result.file)
        assertEquals("image/png", result.mimeType)
        assertFalse(result.isTemporaryOutput)
        assertEquals(0, outDir.listFiles()?.size ?: 0)
    }

    @Test
    fun ocrTextCleanerNormalizesWhitespaceAndLineBreaks() {
        val raw = "  蓝白  画册 \r\n\r\n\r\n  Shizuku\t2026  \n"
        assertEquals("蓝白 画册\n\nShizuku 2026", OcrTextCleaner.clean(raw))
    }

    @Test
    fun mlKitEngineGracefullyDegradesToPendingWhenGmsModuleIsUnavailable() = runTest {
        val sampleFile = File(tempFolder.newFolder("ocr"), "img.png").apply {
            writeBytes(byteArrayOf(1, 2, 3, 4))
        }
        val engine = MlKitChineseOcrEngine(RuntimeEnvironment.getApplication())
        val result = engine.recognize(sampleFile, "image/png")
        assertTrue(
            "Unbundled ML Kit must degrade to Pending in headless JVM without GMS",
            result is OcrResult.Pending,
        )
    }
}
