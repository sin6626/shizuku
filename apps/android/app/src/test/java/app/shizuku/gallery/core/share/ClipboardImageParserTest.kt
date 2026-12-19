package app.shizuku.gallery.core.share

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ClipboardImageParserTest {
    @Test
    fun autoBannerPreflightStrictlyAcceptsConcreteImageMimesOnly() {
        val acceptedMimes = listOf(
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/gif",
            "image/heic",
            "image/heif",
            "IMAGE/PNG; charset=binary",
        )
        for (mime in acceptedMimes) {
            val candidate = ClipboardImageParser.inspectForAutoBanner(
                ClipboardMetadata(
                    mimeTypes = listOf(mime),
                    timestamp = 1_735_689_600_000L,
                    label = "Twitter Photo",
                ),
            )
            assertNotNull("Concrete image MIME $mime should trigger auto banner", candidate)
            assertTrue(candidate!!.signature.isPersistable)
        }

        val rejectedMimes = listOf(
            listOf("text/uri-list"),
            listOf("application/octet-stream"),
            listOf("*/*"),
            listOf("image/*"),
            listOf("text/plain"),
            listOf("video/mp4"),
            emptyList(),
        )
        for (mimes in rejectedMimes) {
            val candidate = ClipboardImageParser.inspectForAutoBanner(
                ClipboardMetadata(
                    mimeTypes = mimes,
                    timestamp = 1_735_689_600_000L,
                    label = "Generic",
                ),
            )
            assertNull("Non-concrete MIME $mimes must not trigger auto banner", candidate)
        }
        assertNull(ClipboardImageParser.inspectForAutoBanner(null))
    }

    @Test
    fun signatureReflectsTimestampSortedImageMimesLabelAndPersistability() {
        val sigA = ClipboardImageParser.buildSignature(
            ClipboardMetadata(
                mimeTypes = listOf("image/webp", "image/png", "text/plain"),
                timestamp = 1_700_000_000_000L,
                label = "  X photo  ",
            ),
        )
        val sigB = ClipboardImageParser.buildSignature(
            ClipboardMetadata(
                mimeTypes = listOf("IMAGE/PNG", "image/webp"),
                timestamp = 1_700_000_000_000L,
                label = "X photo",
            ),
        )
        assertEquals(sigA, sigB)
        assertTrue(sigA.isPersistable)

        val zeroTs = ClipboardImageParser.buildSignature(
            ClipboardMetadata(mimeTypes = listOf("image/png"), timestamp = 0L, label = null),
        )
        assertFalse(zeroTs.isPersistable)
    }

    @Test
    fun parseClipFollowsFourRowMimeTableAndRunsResolverOnIoDispatcher() = runBlocking {
        val ioExecutor = Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "clipboard-parser-io-test")
        }
        val ioDispatcher = ioExecutor.asCoroutineDispatcher()
        try {
            val resolverThread = AtomicReference<String>()

            // Row 1: concrete ContentResolver MIME accepted directly without decode gate.
            val concreteUri = Uri.parse("content://com.twitter.android.fileprovider/media/1001")
            val row1 = ClipboardImageParser.parseClip(
                clip = ClipboardRawClip(
                    metadata = ClipboardMetadata(listOf("image/jpeg"), 1001L, "X"),
                    items = listOf(ClipboardRawItem(uri = concreteUri)),
                ),
                resolveUriMime = {
                    resolverThread.set(Thread.currentThread().name)
                    "image/heic"
                },
                ioDispatcher = ioDispatcher,
            )
            assertTrue(row1 is ClipboardParseResult.Ready)
            assertTrue(
                "Expected resolver to run on IO dispatcher thread, got ${resolverThread.get()}",
                resolverThread.get().orEmpty().startsWith("clipboard-parser-io-test"),
            )
            val ready1 = row1 as ClipboardParseResult.Ready
            assertEquals(1, ready1.items.size)
            assertEquals("image/heic", ready1.items.first().fallbackMimeType)
            assertFalse(ready1.items.first().requireDecodableImage)

            // Explicit non-image MIME from ContentResolver is rejected immediately.
            val pdfUri = Uri.parse("content://com.example.docs/file/report")
            val rejectedPdf = ClipboardImageParser.parseClip(
                clip = ClipboardRawClip(
                    metadata = ClipboardMetadata(listOf("text/uri-list"), 1002L, null),
                    items = listOf(ClipboardRawItem(uri = pdfUri)),
                ),
                resolveUriMime = { "application/pdf" },
                ioDispatcher = ioDispatcher,
            )
            assertTrue(rejectedPdf is ClipboardParseResult.Rejected)
            assertEquals(
                ClipboardParseResult.RejectionReason.NOT_IMAGE,
                (rejectedPdf as ClipboardParseResult.Rejected).reason,
            )

            // Row 2/3/4 with known image extension accepted via Step 2.
            val extUri = Uri.parse("content://com.example.browser/cache/snapshot.webp")
            val extResult = ClipboardImageParser.parseClip(
                clip = ClipboardRawClip(
                    metadata = ClipboardMetadata(listOf("text/uri-list"), 1003L, null),
                    items = listOf(ClipboardRawItem(uri = extUri)),
                ),
                resolveUriMime = { "application/octet-stream" },
                ioDispatcher = ioDispatcher,
            )
            val readyExt = extResult as ClipboardParseResult.Ready
            assertEquals("image/webp", readyExt.items.first().fallbackMimeType)
            assertFalse(readyExt.items.first().requireDecodableImage)

            // Row 2/3/4 without metadata or image extension enables strict decode gate (Step 3).
            val genericMimes = listOf("text/uri-list", "application/octet-stream", "*/*")
            for (genericMime in genericMimes) {
                val opaqueUri = Uri.parse("content://com.example.provider/blob/99")
                val result = ClipboardImageParser.parseClip(
                    clip = ClipboardRawClip(
                        metadata = ClipboardMetadata(listOf(genericMime), 1004L, null),
                        items = listOf(ClipboardRawItem(uri = opaqueUri)),
                    ),
                    resolveUriMime = { null },
                    ioDispatcher = ioDispatcher,
                )
                val ready = result as ClipboardParseResult.Ready
                assertNull(ready.items.first().fallbackMimeType)
                assertTrue(
                    "Generic MIME $genericMime without extension must require decode gate",
                    ready.items.first().requireDecodableImage,
                )
            }
        } finally {
            ioExecutor.shutdownNow()
        }
    }

    @Test
    fun parseClipSupportsMultipleImagesDeduplicatesAndExtractsSourceUrl() = runBlocking {
        val uri1 = Uri.parse("content://com.twitter.android.fileprovider/media/1.png")
        val uri2 = Uri.parse("content://com.twitter.android.fileprovider/media/2.gif")
        val uri3 = Uri.parse("content://com.twitter.android.fileprovider/media/3.heif")
        val clip = ClipboardRawClip(
            metadata = ClipboardMetadata(listOf("image/png", "image/gif", "image/heif"), 2001L, "Photos"),
            items = listOf(
                ClipboardRawItem(uri = uri1, text = "看看这张图 https://x.com/shizuku/status/12345。"),
                ClipboardRawItem(uri = uri1),
                ClipboardRawItem(uri = uri2),
                ClipboardRawItem(uri = uri3),
            ),
        )

        val result = ClipboardImageParser.parseClip(
            clip = clip,
            resolveUriMime = { uri ->
                when (uri) {
                    uri1 -> "image/png"
                    uri2 -> "image/gif"
                    uri3 -> "image/heif"
                    else -> null
                }
            },
        ) as ClipboardParseResult.Ready

        assertEquals(listOf(uri1, uri2, uri3), result.items.map { it.uri })
        assertEquals(listOf("image/png", "image/gif", "image/heif"), result.items.map { it.fallbackMimeType })
        assertEquals("https://x.com/shizuku/status/12345", result.sourceUrl)
    }

    @Test
    fun parseClipRejectsFileUrisSelfFileProviderAndPermissionDenied() = runBlocking {
        val fileUri = Uri.parse("file:///sdcard/DCIM/camera.jpg")
        val fileResult = ClipboardImageParser.parseClip(
            clip = ClipboardRawClip(
                metadata = ClipboardMetadata(listOf("image/jpeg"), 3001L, null),
                items = listOf(ClipboardRawItem(uri = fileUri)),
            ),
            resolveUriMime = { "image/jpeg" },
        ) as ClipboardParseResult.Rejected
        assertEquals(ClipboardParseResult.RejectionReason.UNSAFE_FILE_URI, fileResult.reason)

        val selfCases = listOf(
            "app.shizuku.gallery" to "content://app.shizuku.gallery.fileprovider/shared_forward/pic.jpg",
            "app.shizuku.gallery.debug" to "content://app.shizuku.gallery.debug.fileprovider/shared_forward/pic.png",
            "app.shizuku.gallery" to "content://0@app.shizuku.gallery.fileprovider/shared_forward/pic.webp",
            "app.shizuku.gallery.debug" to "content://0@app.shizuku.gallery.debug.fileprovider/shared_forward/pic.gif",
            "app.shizuku.gallery" to "content://app.shizuku.gallery.fileprovider/forward_share/pic.jpg",
            "app.shizuku.gallery.debug" to "content://app.shizuku.gallery.debug.fileprovider/forward_share/pic.jpg",
            "app.shizuku.gallery" to "content://0@app.shizuku.gallery.fileprovider/forward_share/pic.jpg",
            "app.shizuku.gallery.debug" to "content://0@app.shizuku.gallery.debug.fileprovider/forward_share/pic.jpg",
        )
        for ((selfPkg, rawUri) in selfCases) {
            val result = ClipboardImageParser.parseClip(
                clip = ClipboardRawClip(
                    metadata = ClipboardMetadata(listOf("image/jpeg"), 3002L, null),
                    items = listOf(ClipboardRawItem(uri = Uri.parse(rawUri))),
                ),
                resolveUriMime = { "image/jpeg" },
                selfPackageName = selfPkg,
            ) as ClipboardParseResult.Rejected
            assertEquals(
                "Self authority $rawUri for $selfPkg must be rejected",
                ClipboardParseResult.RejectionReason.SELF_FILE_PROVIDER,
                result.reason,
            )
        }

        val deniedUri = Uri.parse("content://media/external/images/media/42")
        val deniedResult = ClipboardImageParser.parseClip(
            clip = ClipboardRawClip(
                metadata = ClipboardMetadata(listOf("image/jpeg"), 3003L, null),
                items = listOf(ClipboardRawItem(uri = deniedUri)),
            ),
            resolveUriMime = { throw SecurityException("Provider denied getType") },
        ) as ClipboardParseResult.Rejected
        assertEquals(ClipboardParseResult.RejectionReason.PERMISSION_DENIED, deniedResult.reason)
        assertTrue(deniedResult.message.contains("再复制一次"))

        val plainTextResult = ClipboardImageParser.parseClip(
            clip = ClipboardRawClip(
                metadata = ClipboardMetadata(listOf("text/plain"), 3004L, null),
                items = listOf(ClipboardRawItem(uri = null, text = "https://example.com")),
            ),
            resolveUriMime = { null },
        ) as ClipboardParseResult.Rejected
        assertEquals(ClipboardParseResult.RejectionReason.NOT_IMAGE, plainTextResult.reason)

        val emptyResult = ClipboardImageParser.parseClip(
            clip = null,
            resolveUriMime = { null },
        )
        assertTrue(emptyResult is ClipboardParseResult.Empty)
    }

    @Test
    fun androidClipboardGatewayReadsMetadataAndPrimaryClipFromSystemClipboard() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val clipboardManager = context.getSystemService(ClipboardManager::class.java)
        clipboardManager.clearPrimaryClip()

        val gateway = AndroidClipboardGateway(context)
        assertNull(gateway.peekMetadata())
        assertNull(gateway.readPrimaryClip())

        val firstUri = Uri.parse("content://com.twitter.android.fileprovider/media/photo_1.png")
        val secondUri = Uri.parse("content://com.twitter.android.fileprovider/media/photo_2.webp")
        val clip = ClipData(
            ClipDescription("X Photos", arrayOf("image/png", "image/webp")),
            ClipData.Item("原帖 https://x.com/alice/status/99", null, firstUri),
        )
        clip.addItem(ClipData.Item(secondUri))
        clipboardManager.setPrimaryClip(clip)

        val metadata = gateway.peekMetadata()
        assertNotNull(metadata)
        assertEquals(listOf("image/png", "image/webp"), metadata!!.mimeTypes)
        assertEquals("X Photos", metadata.label)

        val raw = gateway.readPrimaryClip()
        assertNotNull(raw)
        assertEquals(2, raw!!.items.size)
        assertEquals(firstUri, raw.items[0].uri)
        assertEquals("原帖 https://x.com/alice/status/99", raw.items[0].text)
        assertEquals(secondUri, raw.items[1].uri)
    }

    @Test
    fun androidClipboardGatewayWriteImageUriSetsExactImageMimeAndSelfCopiedFlagBlockingAutoBanner(): Unit = runBlocking {
        clearRobolectricFileProviderCache()
        val context = ApplicationProvider.getApplicationContext<Context>()
        val clipboardManager = context.getSystemService(ClipboardManager::class.java)
        clipboardManager.clearPrimaryClip()

        val forwardDir = java.io.File(context.cacheDir, ForwardShareManager.FORWARD_DIR_NAME).apply { mkdirs() }
        val formats = listOf(
            "shizuku_copy_test.jpg" to "image/jpeg",
            "shizuku_copy_test.png" to "image/png",
            "shizuku_copy_test.webp" to "image/webp",
            "shizuku_copy_test.gif" to "image/gif",
        )
        val forwardManager = ForwardShareManager(context)
        val gateway = AndroidClipboardGateway(context)

        try {
            for ((filename, expectedMime) in formats) {
                val file = java.io.File(forwardDir, filename).apply { writeBytes(byteArrayOf(1, 2, 3, 4)) }
                try {
                    val uri = forwardManager.buildContentUri(
                        context = context,
                        prepared = PreparedForwardMedia(file = file, mimeType = expectedMime),
                    )
                    val written = gateway.writeImageUri(uri = uri, mimeType = expectedMime)
                    assertNotNull("Expected metadata after writeImageUri for $filename", written)
                    assertTrue("Expected isSelfCopied=true for $filename", written!!.isSelfCopied)
                    assertTrue(
                        "Expected concrete MIME $expectedMime in ${written.mimeTypes}",
                        written.mimeTypes.any { it.equals(expectedMime, ignoreCase = true) },
                    )

                    val peeked = gateway.peekMetadata()
                    assertNotNull(peeked)
                    assertTrue(peeked!!.isSelfCopied)
                    assertNull(
                        "Self-copied image $filename must never trigger auto paste banner",
                        ClipboardImageParser.inspectForAutoBanner(peeked),
                    )

                    val raw = gateway.readPrimaryClip()
                    assertNotNull(raw)
                    assertEquals(uri, raw!!.items.single().uri)

                    val parsed = ClipboardImageParser.parseClip(
                        clip = raw,
                        resolveUriMime = { context.contentResolver.getType(it) },
                        selfPackageName = context.packageName,
                    ) as ClipboardParseResult.Rejected
                    assertEquals(ClipboardParseResult.RejectionReason.SELF_FILE_PROVIDER, parsed.reason)
                } finally {
                    file.delete()
                }
            }
        } finally {
            clearRobolectricFileProviderCache()
        }
        Unit
    }

    @Test
    fun androidClipboardGatewayWrapsSecurityExceptionOnWriteImageUriWithChineseMessage() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val gateway = AndroidClipboardGateway(
            context = context,
            setPrimaryClipAction = { _, _ -> throw SecurityException("Background clipboard write denied") },
        )
        val uri = Uri.parse("content://${context.packageName}.fileprovider/shared_forward/sample.png")

        val thrown = try {
            gateway.writeImageUri(uri = uri, mimeType = "image/png")
            null
        } catch (err: IllegalStateException) {
            err
        }

        assertNotNull("Expected SecurityException to be wrapped as IllegalStateException", thrown)
        assertEquals("写入系统剪贴板失败，请保持应用在前台重试", thrown!!.message)
        assertTrue(thrown.cause is SecurityException)
    }
}
