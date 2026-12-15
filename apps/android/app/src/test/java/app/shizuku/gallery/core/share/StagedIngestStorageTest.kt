package app.shizuku.gallery.core.share

import android.graphics.Bitmap
import app.shizuku.gallery.core.network.ShizukuApiException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class StagedIngestStorageTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun stagesImageStreamIntoPrivateDirectoryComputesBoundsAndDeletesSafely() = runTest {
        val stagedDir = tempFolder.newFolder("staged_ingest")
        val storage = StagedIngestStorage(stagedDir = stagedDir)

        val pngBytes = ByteArrayOutputStream().use { out ->
            val bmp = Bitmap.createBitmap(120, 80, Bitmap.Config.ARGB_8888)
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
            bmp.recycle()
            out.toByteArray()
        }

        val staged = storage.stageFromStream("image/png") { ByteArrayInputStream(pngBytes) }
        assertTrue(staged.stagedFile.exists())
        assertTrue(staged.fileUri.startsWith("file://"))
        assertEquals(pngBytes.size.toLong(), staged.sizeBytes)
        assertEquals("image/png", staged.mimeType)
        assertEquals(120, staged.width)
        assertEquals(80, staged.height)

        assertTrue(storage.deleteIfOwned(staged.fileUri))
        assertFalse(staged.stagedFile.exists())
    }

    @Test
    fun rejectsOversizeStreamAboveLimitAndRemovesPartialTempFile() = runTest {
        val stagedDir = tempFolder.newFolder("staged_limit")
        val storage = StagedIngestStorage(stagedDir = stagedDir, maxBytes = 64L)
        val oversize = ByteArray(128) { 7 }

        try {
            storage.stageFromStream("image/jpeg") { ByteArrayInputStream(oversize) }
            fail("Expected PAYLOAD_TOO_LARGE when staged stream exceeds maxBytes")
        } catch (err: ShizukuApiException) {
            assertEquals(413, err.httpStatus)
            assertEquals("PAYLOAD_TOO_LARGE", err.code)
        }

        assertEquals(0, stagedDir.listFiles()?.size ?: 0)
    }

    @Test
    fun deleteIfOwnedRefusesFilesOutsideStagedDirectory() {
        val stagedDir = tempFolder.newFolder("staged_owned")
        val outsideFile = File(tempFolder.newFolder("outside"), "user-photo.jpg").apply {
            writeBytes(byteArrayOf(1, 2, 3))
        }
        val storage = StagedIngestStorage(stagedDir = stagedDir)

        assertFalse(storage.deleteIfOwned(outsideFile.absolutePath))
        assertFalse(storage.deleteIfOwned("file://${stagedDir.absolutePath}/../outside/user-photo.jpg"))
        assertTrue("External user file must never be deleted", outsideFile.exists())
    }

    @Test
    fun requireDecodableImageRejectsNonImageBytesAndDeletesTempFile() = runTest {
        val stagedDir = tempFolder.newFolder("staged_non_image")
        val storage = StagedIngestStorage(stagedDir = stagedDir)
        val plainText = "not an image payload".toByteArray()

        try {
            storage.stageFromStream(
                mimeType = "application/octet-stream",
                requireDecodableImage = true,
            ) { ByteArrayInputStream(plainText) }
            fail("Expected UNSUPPORTED_MEDIA when requireDecodableImage sees non-image bytes")
        } catch (err: ShizukuApiException) {
            assertEquals(400, err.httpStatus)
            assertEquals("UNSUPPORTED_MEDIA", err.code)
        }

        assertEquals(0, stagedDir.listFiles()?.size ?: 0)
    }

    @Test
    fun requireDecodableImageAcceptsValidPngWithUnknownMimeAndCorrectsMimeType() = runTest {
        val stagedDir = tempFolder.newFolder("staged_sniffed_png")
        val storage = StagedIngestStorage(stagedDir = stagedDir)
        val pngBytes = ByteArrayOutputStream().use { out ->
            val bmp = Bitmap.createBitmap(18, 12, Bitmap.Config.ARGB_8888)
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
            bmp.recycle()
            out.toByteArray()
        }

        val staged = storage.stageFromStream(
            mimeType = "application/octet-stream",
            requireDecodableImage = true,
        ) { ByteArrayInputStream(pngBytes) }

        assertTrue(staged.stagedFile.exists())
        assertEquals("image/png", staged.mimeType)
        assertEquals(18, staged.width)
        assertEquals(12, staged.height)
    }

    @Test
    fun rejectedOnStagedCallbackDeletesStagedFileAndThrowsCancellation() = runTest {
        val stagedDir = tempFolder.newFolder("staged_rejected_owner")
        val storage = StagedIngestStorage(stagedDir = stagedDir)
        val pngBytes = ByteArrayOutputStream().use { out ->
            val bmp = Bitmap.createBitmap(16, 16, Bitmap.Config.ARGB_8888)
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
            bmp.recycle()
            out.toByteArray()
        }

        try {
            storage.stageFromStream(
                mimeType = "image/png",
                onStaged = { false },
            ) { ByteArrayInputStream(pngBytes) }
            fail("Expected CancellationException when onStaged rejects ownership")
        } catch (_: CancellationException) {
            // Expected cancellation path when owning session already terminated.
        }

        assertEquals(0, stagedDir.listFiles()?.size ?: 0)
    }
}
