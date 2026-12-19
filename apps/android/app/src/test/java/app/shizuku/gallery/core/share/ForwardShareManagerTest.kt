package app.shizuku.gallery.core.share

import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.network.ShizukuApiException
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ForwardShareManagerTest {
    @Rule
    @JvmField
    val tempFolder = TemporaryFolder()

    private lateinit var context: Context
    private lateinit var server: MockWebServer
    private lateinit var apiClient: ShizukuApiClient

    @Before
    fun setUp() {
        clearRobolectricFileProviderCache()
        context = ApplicationProvider.getApplicationContext()
        server = MockWebServer()
        server.start()
        val baseUrl = server.url("").toString().trimEnd('/')
        apiClient = ShizukuApiClient(
            configProvider = { ShizukuConfig(serverBaseUrl = baseUrl, apiToken = "shz_forward_token") },
        )
    }

    @After
    fun tearDown() {
        clearRobolectricFileProviderCache()
        server.shutdown()
    }

    @Test
    fun prepareForwardFileDownloadsOriginalToPrivateCacheWithoutLeakingTokenAndNeverTouchesMediaStore() = runTest {
        val cacheDir = tempFolder.newFolder("shared_forward")
        val manager = ForwardShareManager(forwardCacheDir = cacheDir)
        val expectedBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 10, 20, 30, 40)

        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "media": {
                        "id": "01JFORWARD00000000000001",
                        "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                        "mediaType": "image",
                        "mimeType": "image/png",
                        "sizeBytes": ${expectedBytes.size},
                        "width": 1200,
                        "height": 1600,
                        "thumbUrl": "/_mock-s3/private/thumb.webp",
                        "displayUrl": "/_mock-s3/private/display.webp",
                        "originalUrl": "/_mock-s3/private/original.png?sig=signed123",
                        "thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI",
                        "visibility": "private",
                        "publicSynced": false,
                        "tags": [],
                        "collectionIds": [],
                        "createdAt": 1700000000000,
                        "updatedAt": 1700000000000
                      },
                      "collections": []
                    }
                    """.trimIndent(),
                ),
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(Buffer().write(expectedBytes)),
        )

        val stubMedia = sampleMedia(id = "01JFORWARD00000000000001", originalUrl = null)
        val prepared = manager.prepareForwardFile(stubMedia, apiClient)

        assertTrue("Downloaded file must live inside private forward cache dir", prepared.file.parentFile == cacheDir)
        assertTrue(prepared.file.exists())
        assertEquals("image/png", prepared.mimeType)
        assertArrayEquals(expectedBytes, prepared.file.readBytes())

        val detailReq = server.takeRequest()
        assertEquals("/api/v1/media/01JFORWARD00000000000001", detailReq.path)
        assertEquals("Bearer shz_forward_token", detailReq.getHeader("Authorization"))

        val downloadReq = server.takeRequest()
        assertEquals("/_mock-s3/private/original.png?sig=signed123", downloadReq.path)
        assertNull("Signed object download must not leak Bearer token", downloadReq.getHeader("Authorization"))
    }

    @Test
    fun prepareForwardFileCleansUpPartialFileAndSurfacesErrorOnFailure() = runTest {
        val cacheDir = tempFolder.newFolder("shared_forward_err")
        val manager = ForwardShareManager(forwardCacheDir = cacheDir)
        server.enqueue(MockResponse().setResponseCode(502).setBody("upstream failed"))

        val mediaWithOriginal = sampleMedia(
            id = "01JFORWARDERR00000000001",
            originalUrl = "/_mock-s3/private/broken.jpg",
        )
        try {
            manager.prepareForwardFile(mediaWithOriginal, apiClient)
            fail("Expected ShizukuApiException on HTTP 502 download failure")
        } catch (err: ShizukuApiException) {
            assertEquals(502, err.httpStatus)
        }
        assertEquals(0, cacheDir.listFiles()?.size ?: 0)
    }

    @Test
    fun prepareForwardFileNeverSilentlyDowngradesToDisplayUrlWhenOriginalFetchFailsOrMissing() = runTest {
        val cacheDir = tempFolder.newFolder("shared_forward_no_downgrade")
        val manager = ForwardShareManager(forwardCacheDir = cacheDir)

        // Case 1: detail API fails with 500 -> must throw loudly and never hit displayUrl
        server.enqueue(
            MockResponse()
                .setResponseCode(500)
                .setBody("""{"error":{"code":"INTERNAL_ERROR","message":"签发原图链接失败"}}"""),
        )
        try {
            manager.prepareForwardFile(
                media = sampleMedia(id = "01JFORWARDNOFALLBACK0001", originalUrl = null),
                apiClient = apiClient,
            )
            fail("Expected ShizukuApiException when detail API fails")
        } catch (err: ShizukuApiException) {
            assertEquals(500, err.httpStatus)
            assertEquals("签发原图链接失败", err.message)
        }
        assertEquals("Must not issue a fallback download request for displayUrl", 1, server.requestCount)
        server.takeRequest()

        // Case 2: detail API succeeds without originalUrl -> must throw ORIGINAL_UNAVAILABLE
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "media": {
                        "id": "01JFORWARDNOFALLBACK0002",
                        "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                        "mediaType": "image",
                        "mimeType": "image/jpeg",
                        "sizeBytes": 2048,
                        "width": 1200,
                        "height": 1600,
                        "thumbUrl": "/_mock-s3/private/thumb.webp",
                        "displayUrl": "/_mock-s3/private/display.webp",
                        "originalUrl": null,
                        "thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI",
                        "visibility": "private",
                        "publicSynced": false,
                        "tags": [],
                        "collectionIds": [],
                        "createdAt": 1700000000000,
                        "updatedAt": 1700000000000
                      },
                      "collections": []
                    }
                    """.trimIndent(),
                ),
        )
        try {
            manager.prepareForwardFile(
                media = sampleMedia(id = "01JFORWARDNOFALLBACK0002", originalUrl = null),
                apiClient = apiClient,
            )
            fail("Expected ORIGINAL_UNAVAILABLE when originalUrl is null")
        } catch (err: ShizukuApiException) {
            assertEquals("ORIGINAL_UNAVAILABLE", err.code)
        }
        assertEquals("Must not silently download displayUrl when originalUrl is absent", 2, server.requestCount)
        assertEquals(0, cacheDir.listFiles()?.size ?: 0)
    }

    @Test
    fun cleanupExpiredDeletesOnlyStaleFilesBeyondTtl() {
        val cacheDir = tempFolder.newFolder("shared_forward_ttl")
        val now = 1_750_000_000_000L
        val ttl = 24L * 60L * 60L * 1000L
        val stale = File(cacheDir, "stale.png").apply {
            writeBytes(byteArrayOf(1, 2, 3))
            setLastModified(now - ttl - 10_000L)
        }
        val fresh = File(cacheDir, "fresh.png").apply {
            writeBytes(byteArrayOf(4, 5, 6))
            setLastModified(now - 60_000L)
        }

        val manager = ForwardShareManager(
            forwardCacheDir = cacheDir,
            clockMs = { now },
            ttlMs = ttl,
        )
        val removed = manager.cleanupExpired()
        assertEquals(1, removed)
        assertFalse(stale.exists())
        assertTrue(fresh.exists())
    }

    @Test
    fun buildShareChooserIntentUsesScopedFileProviderContentUriWithReadGrant() {
        val appForwardDir = File(context.cacheDir, ForwardShareManager.FORWARD_DIR_NAME).apply { mkdirs() }
        val file = File(appForwardDir, "shizuku_sample.webp").apply { writeBytes(byteArrayOf(1, 2, 3, 4)) }
        try {
            val manager = ForwardShareManager(context)
            val chooser = manager.buildShareChooserIntent(
                context = context,
                prepared = PreparedForwardMedia(file = file, mimeType = "image/webp"),
            )
            assertEquals(Intent.ACTION_CHOOSER, chooser.action)
            @Suppress("DEPRECATION")
            val target = chooser.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            assertNotNull(target)
            assertEquals(Intent.ACTION_SEND, target!!.action)
            assertEquals("image/webp", target.type)
            assertTrue((target.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0)

            @Suppress("DEPRECATION")
            val streamUri = target.getParcelableExtra<android.net.Uri>(Intent.EXTRA_STREAM)
            assertNotNull(streamUri)
            assertEquals("content", streamUri!!.scheme)
            assertEquals("${context.packageName}.fileprovider", streamUri.authority)
            assertTrue(streamUri.toString().contains("/shared_forward/shizuku_sample.webp"))
        } finally {
            file.delete()
        }
    }

    @Test
    fun prepareForwardFileMatchesRealImageMagicBytesExtensionForExactFileProviderMime() = runTest {
        val cacheDir = tempFolder.newFolder("shared_forward_magic")
        val virtualNow = 1_760_000_000_000L
        val manager = ForwardShareManager(forwardCacheDir = cacheDir, clockMs = { virtualNow })
        val realWebpHeader = byteArrayOf(
            'R'.code.toByte(), 'I'.code.toByte(), 'F'.code.toByte(), 'F'.code.toByte(),
            0x20, 0x00, 0x00, 0x00,
            'W'.code.toByte(), 'E'.code.toByte(), 'B'.code.toByte(), 'P'.code.toByte(),
            0x56, 0x50, 0x38, 0x20,
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(Buffer().write(realWebpHeader)),
        )

        // Server claims image/jpeg, but actual downloaded bytes are WebP -> file is renamed to .webp.
        val prepared = manager.prepareForwardFile(
            media = sampleMedia(id = "01JMAGICWEBP000000000001", originalUrl = "/_mock-s3/private/raw.bin")
                .copy(mimeType = "image/jpeg"),
            apiClient = apiClient,
        )

        assertEquals("image/webp", prepared.mimeType)
        assertTrue("Expected .webp extension, got ${prepared.file.name}", prepared.file.name.endsWith(".webp"))
        assertTrue(prepared.file.exists())
        assertEquals(virtualNow, prepared.file.lastModified())
        assertArrayEquals(realWebpHeader, prepared.file.readBytes())
        assertEquals(1, cacheDir.listFiles()?.size ?: 0)
    }

    @Test
    fun cleanupExpiredEnforcesMaxCountAndMaxBytesWhileProtectingExcludedNewestFile() {
        val cacheDir = tempFolder.newFolder("shared_forward_bounds")
        val now = 1_750_000_000_000L
        val ttl = 24L * 60L * 60L * 1000L

        val oldest = File(cacheDir, "a_oldest.jpg").apply {
            writeBytes(ByteArray(600))
            setLastModified(now - 30_000L)
        }
        val middle = File(cacheDir, "b_middle.png").apply {
            writeBytes(ByteArray(600))
            setLastModified(now - 20_000L)
        }
        val newer = File(cacheDir, "c_newer.webp").apply {
            writeBytes(ByteArray(600))
            setLastModified(now - 10_000L)
        }
        val justCopied = File(cacheDir, "d_just_copied.gif").apply {
            writeBytes(ByteArray(1_500))
            setLastModified(now - 1_000L)
        }

        val manager = ForwardShareManager(
            forwardCacheDir = cacheDir,
            clockMs = { now },
            ttlMs = ttl,
            maxFileCount = 2,
            maxCacheBytes = 1_000L,
        )

        val removed = manager.cleanupExpired(nowMs = now, excludeFile = justCopied)
        assertEquals(3, removed)
        assertFalse(oldest.exists())
        assertFalse(middle.exists())
        assertFalse(newer.exists())
        assertTrue("Newly copied file must never be evicted even if larger than cap", justCopied.exists())
    }

    private fun sampleMedia(id: String, originalUrl: String?): AdminMediaDto =
        AdminMediaDto(
            id = id,
            sha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            mediaType = "image",
            mimeType = "image/png",
            sizeBytes = 1024L,
            width = 1200,
            height = 1600,
            thumbUrl = "/_mock-s3/private/thumb.webp",
            displayUrl = "/_mock-s3/private/display.webp",
            originalUrl = originalUrl,
            thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI",
            visibility = "private",
            publicSynced = false,
            createdAt = 1700000000000L,
            updatedAt = 1700000000000L,
        )
}
