package app.shizuku.gallery.ui.gallery

import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.os.Build
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.ocr.NoOpPendingOcrEngine
import app.shizuku.gallery.core.queue.ShizukuDatabase
import app.shizuku.gallery.core.queue.UploadQueueRepository
import app.shizuku.gallery.core.queue.openTestDatabase
import app.shizuku.gallery.core.share.AndroidClipboardGateway
import app.shizuku.gallery.core.share.ClipboardGateway
import app.shizuku.gallery.core.share.ClipboardMetadata
import app.shizuku.gallery.core.share.ClipboardRawClip
import app.shizuku.gallery.core.share.ClipboardRawItem
import app.shizuku.gallery.core.share.ForwardShareManager
import app.shizuku.gallery.core.share.StagedIngestStorage
import app.shizuku.gallery.core.share.clearRobolectricFileProviderCache
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

private data class WrittenClipboardImage(
    val uri: Uri,
    val mimeType: String,
    val label: String,
)

private class RecordingClipboardGateway(
    private val stripExtrasOnPeek: Boolean = false,
    private val writeFailure: Throwable? = null,
) : ClipboardGateway {
    val writes = CopyOnWriteArrayList<WrittenClipboardImage>()
    val peekCalls = AtomicInteger(0)
    val readCalls = AtomicInteger(0)

    @Volatile
    var currentMetadata: ClipboardMetadata? = null

    @Volatile
    var currentClip: ClipboardRawClip? = null

    private val timestampCounter = AtomicInteger(10_000)

    override fun peekMetadata(): ClipboardMetadata? {
        peekCalls.incrementAndGet()
        return currentMetadata
    }

    override fun readPrimaryClip(): ClipboardRawClip? {
        readCalls.incrementAndGet()
        return currentClip
    }

    override fun writeImageUri(uri: Uri, mimeType: String, label: String): ClipboardMetadata {
        writeFailure?.let { throw it }
        writes.add(WrittenClipboardImage(uri = uri, mimeType = mimeType, label = label))
        val ts = timestampCounter.incrementAndGet().toLong()
        val metadata = ClipboardMetadata(
            mimeTypes = listOf(mimeType, "text/uri-list"),
            timestamp = ts,
            label = label,
            isSelfCopied = !stripExtrasOnPeek,
        )
        currentMetadata = metadata
        currentClip = ClipboardRawClip(
            metadata = metadata,
            items = listOf(ClipboardRawItem(uri = uri)),
        )
        return metadata
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ViewerExportActionsTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    private lateinit var context: Context
    private lateinit var server: MockWebServer
    private lateinit var database: ShizukuDatabase
    private lateinit var dataStoreScope: CoroutineScope
    private lateinit var actionScope: CoroutineScope
    private lateinit var configStore: ShizukuConfigStore
    private lateinit var apiClient: ShizukuApiClient
    private lateinit var stagedStorage: StagedIngestStorage
    private lateinit var queueRepository: UploadQueueRepository

    private val pngBytes = byteArrayOf(
        0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    )

    /** The display print in the app's cache: written locally, the server is never asked. */
    private val displayPrint: suspend (AdminMediaDto, File) -> Unit = { _, file -> file.writeBytes(pngBytes) }

    @Before
    fun setUp() {
        clearRobolectricFileProviderCache()
        context = ApplicationProvider.getApplicationContext()
        WorkManagerTestInitHelper.initializeTestWorkManager(
            context,
            Configuration.Builder().setExecutor(SynchronousExecutor()).build(),
        )
        database = openTestDatabase(context)
        server = MockWebServer()
        server.start()

        dataStoreScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        actionScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val dsFile = File(tempFolder.newFolder("ds"), "viewer_export_test.preferences_pb")
        val dataStore = PreferenceDataStoreFactory.create(scope = dataStoreScope) { dsFile }
        configStore = ShizukuConfigStore(dataStore)
        runBlocking {
            configStore.save(server.url("").toString().trimEnd('/'), "shz_viewer_copy_token")
        }
        apiClient = ShizukuApiClient(configProvider = { configStore.currentConfig() })
        stagedStorage = StagedIngestStorage(tempFolder.newFolder("staged_ingest"))
        queueRepository = UploadQueueRepository(
            dao = database.pendingUploadDao(),
            workManager = WorkManager.getInstance(context),
            stagedStorage = stagedStorage,
        )
    }

    @After
    fun tearDown() {
        actionScope.cancel()
        dataStoreScope.cancel()
        database.close()
        server.shutdown()
        clearRobolectricFileProviderCache()
    }

    @Test
    fun copyImageWritesFileProviderUriWithExactMimeConvergesApi33FeedbackAndShowsBannerOnApi32(): Unit = runBlocking {
        val media = sampleMedia(id = "01JCOPYOK000000000000001", mimeType = "image/png")
        enqueueOriginalSuccess(media.id, "image/png", pngBytes)

        val forwardDir = File(context.cacheDir, ForwardShareManager.FORWARD_DIR_NAME).apply { mkdirs() }
        val forwardManager = ForwardShareManager(forwardCacheDir = forwardDir)
        val recorder = RecordingClipboardGateway()
        val galleryState = MutableStateFlow(
            GalleryUiState(
                config = configStore.currentConfig(),
                configLoaded = true,
                mediaItems = listOf(media),
                viewerMediaId = media.id,
            ),
        )

        var selfCopiedMeta: ClipboardMetadata? = null
        val api34Actions = ViewerExportActions(
            apiClient = apiClient,
            forwardShareManager = forwardManager,
            clipboardGateway = recorder,
            galleryState = galleryState,
            scope = actionScope,
            buildContentUri = { prepared -> forwardManager.buildContentUri(context, prepared) },
            onSelfImageCopied = { selfCopiedMeta = it },
            copyDisplayTo = displayPrint,
            sdkIntProvider = { Build.VERSION_CODES.UPSIDE_DOWN_CAKE },
            copiedIndicatorDurationMs = 80L,
        )

        api34Actions.onViewerMediaChanged(media.id)
        api34Actions.copyImage(media)
        awaitCondition { api34Actions.copyImageStatus.value == CopyImageStatus.Copied(media.id) }

        assertEquals(1, recorder.writes.size)
        val written = recorder.writes.single()
        assertEquals("content", written.uri.scheme)
        assertEquals("${context.packageName}.fileprovider", written.uri.authority)
        assertTrue(written.uri.toString().contains("/shared_forward/"))
        assertTrue(written.uri.toString().endsWith(".png"))
        assertEquals("image/png", written.mimeType)
        assertNotNull(selfCopiedMeta)
        // Android 13+ relies on the system clipboard preview + inline button state; no redundant top banner.
        assertNull(galleryState.value.feedback)

        // Inline copied state resets cleanly after indicator duration.
        awaitCondition { api34Actions.copyImageStatus.value == CopyImageStatus.Idle }

        // Android 12 (API 32) has no system clipboard preview overlay -> emits concise in-app banner too.
        enqueueOriginalSuccess(media.id, "image/png", pngBytes)
        val api32Actions = ViewerExportActions(
            apiClient = apiClient,
            forwardShareManager = forwardManager,
            clipboardGateway = recorder,
            galleryState = galleryState,
            scope = actionScope,
            buildContentUri = { prepared -> forwardManager.buildContentUri(context, prepared) },
            onSelfImageCopied = {},
            copyDisplayTo = displayPrint,
            sdkIntProvider = { Build.VERSION_CODES.S_V2 },
            copiedIndicatorDurationMs = 80L,
        )
        api32Actions.onViewerMediaChanged(media.id)
        api32Actions.copyImage(media)
        awaitCondition { galleryState.value.feedback != null }
        assertFalse(galleryState.value.feedback!!.isError)
        assertEquals("已复制图片到剪贴板", galleryState.value.feedback!!.message)
        forwardManager.clearAll()
        Unit
    }

    @Test
    fun copyImageGuardsRapidDoubleTapAndCancelsWithoutCrossPictureWriteOnPageChangeOrClose(): Unit = runBlocking {
        val mediaA = sampleMedia(id = "01JCOPYA0000000000000001", mimeType = "image/png")
        val mediaB = sampleMedia(id = "01JCOPYB0000000000000002", mimeType = "image/png")

        // The display print is slow to come out of the cache: each copy waits at its own gate.
        var entered = CountDownLatch(1)
        var release = CountDownLatch(1)
        val displayCalls = AtomicInteger(0)
        val slowDisplayPrint: suspend (AdminMediaDto, File) -> Unit = { _, file ->
            displayCalls.incrementAndGet()
            val (inside, gate) = entered to release
            inside.countDown()
            withContext(Dispatchers.IO) { gate.await(10, TimeUnit.SECONDS) }
            file.writeBytes(pngBytes)
        }

        val forwardManager = ForwardShareManager(tempFolder.newFolder("shared_forward_race"))
        val recorder = RecordingClipboardGateway()
        val galleryState = MutableStateFlow(
            GalleryUiState(
                config = configStore.currentConfig(),
                configLoaded = true,
                mediaItems = listOf(mediaA, mediaB),
                viewerMediaId = mediaA.id,
            ),
        )
        val actions = ViewerExportActions(
            apiClient = apiClient,
            forwardShareManager = forwardManager,
            clipboardGateway = recorder,
            galleryState = galleryState,
            scope = actionScope,
            buildContentUri = { prepared -> Uri.parse("content://${context.packageName}.fileprovider/shared_forward/${prepared.file.name}") },
            onSelfImageCopied = {},
            copyDisplayTo = slowDisplayPrint,
        )

        actions.onViewerMediaChanged(mediaA.id)
        actions.copyImage(mediaA)
        assertEquals(CopyImageStatus.Copying(mediaA.id), actions.copyImageStatus.value)
        assertTrue("Copying should start off the main thread", entered.await(5, TimeUnit.SECONDS))

        // Rapid double taps while copying must be ignored.
        actions.copyImage(mediaA)
        actions.copyImage(mediaA)
        assertEquals(1, displayCalls.get())

        // User swipes to media B while media A is still being copied -> cancels A and never writes A to clipboard.
        galleryState.value = galleryState.value.copy(viewerMediaId = mediaB.id)
        actions.onViewerMediaChanged(mediaB.id)
        assertEquals(CopyImageStatus.Idle, actions.copyImageStatus.value)
        release.countDown()
        Thread.sleep(150)

        assertEquals("Swiping away must never write stale picture A to clipboard", 0, recorder.writes.size)
        assertEquals(CopyImageStatus.Idle, actions.copyImageStatus.value)
        assertNull(galleryState.value.feedback)

        // Repeat with closing the viewer mid-copy.
        entered = CountDownLatch(1)
        release = CountDownLatch(1)
        actions.copyImage(mediaB)
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        galleryState.value = galleryState.value.copy(viewerMediaId = null)
        actions.onViewerMediaChanged(null)
        release.countDown()
        Thread.sleep(150)

        assertEquals("Closing viewer must never write stale picture B to clipboard", 0, recorder.writes.size)
        assertEquals(CopyImageStatus.Idle, actions.copyImageStatus.value)
    }

    @Test
    fun copyImageSurfacesChineseErrorOnDownloadOrClipboardFailureAndRecoversButtonState(): Unit = runBlocking {
        val media = sampleMedia(id = "01JCOPYERR00000000000001", mimeType = "image/png")

        val forwardManager = ForwardShareManager(tempFolder.newFolder("shared_forward_err"))
        val recorder = RecordingClipboardGateway()
        val galleryState = MutableStateFlow(
            GalleryUiState(
                config = configStore.currentConfig(),
                configLoaded = true,
                mediaItems = listOf(media),
                viewerMediaId = media.id,
            ),
        )
        val actions = ViewerExportActions(
            apiClient = apiClient,
            forwardShareManager = forwardManager,
            clipboardGateway = recorder,
            galleryState = galleryState,
            scope = actionScope,
            buildContentUri = { prepared -> Uri.parse("content://${context.packageName}.fileprovider/shared_forward/${prepared.file.name}") },
            onSelfImageCopied = {},
            copyDisplayTo = { _, _ -> throw IllegalStateException("没取到这张图，复制不了") },
        )

        actions.onViewerMediaChanged(media.id)
        actions.copyImage(media)
        awaitCondition { galleryState.value.feedback != null }
        assertTrue(galleryState.value.feedback!!.isError)
        assertEquals("没取到这张图，复制不了", galleryState.value.feedback!!.message)
        assertEquals(CopyImageStatus.Idle, actions.copyImageStatus.value)
        assertEquals(0, recorder.writes.size)

        // Clipboard write error recovers cleanly as well.
        galleryState.value = galleryState.value.copy(feedback = null)
        enqueueOriginalSuccess(media.id, "image/png", pngBytes)
        val failingGateway = RecordingClipboardGateway(writeFailure = IllegalStateException("系统剪贴板暂不可用"))
        val failingActions = ViewerExportActions(
            apiClient = apiClient,
            forwardShareManager = forwardManager,
            clipboardGateway = failingGateway,
            galleryState = galleryState,
            scope = actionScope,
            buildContentUri = { prepared -> Uri.parse("content://${context.packageName}.fileprovider/shared_forward/${prepared.file.name}") },
            onSelfImageCopied = {},
            copyDisplayTo = displayPrint,
        )
        failingActions.onViewerMediaChanged(media.id)
        failingActions.copyImage(media)
        awaitCondition { galleryState.value.feedback != null }
        assertTrue(galleryState.value.feedback!!.isError)
        assertEquals("系统剪贴板暂不可用", galleryState.value.feedback!!.message)
        assertEquals(CopyImageStatus.Idle, failingActions.copyImageStatus.value)
    }

    @Test
    fun selfCopiedImageNeverTriggersAutoPasteBannerOrManualReIngestEvenIfExtrasStripped(): Unit = runBlocking {
        val media = sampleMedia(id = "01JSELF00000000000000001", mimeType = "image/png")

        // Case 1: Real AndroidClipboardGateway + real FileProvider (with ClipDescription extras intact).
        val clipboardManager = context.getSystemService(ClipboardManager::class.java)
        clipboardManager.clearPrimaryClip()
        val realForwardManager = ForwardShareManager(context)
        val realGateway = AndroidClipboardGateway(context)
        val galleryState = MutableStateFlow(
            GalleryUiState(
                config = configStore.currentConfig(),
                configLoaded = true,
                mediaItems = listOf(media),
                viewerMediaId = media.id,
            ),
        )
        val ingestActions = ClipboardIngestActions(
            contentResolver = context.contentResolver,
            clipboardGateway = realGateway,
            configStore = configStore,
            apiClient = apiClient,
            stagedStorage = stagedStorage,
            ocrEngine = NoOpPendingOcrEngine,
            uploadQueueRepository = queueRepository,
            galleryState = galleryState,
            scope = actionScope,
            selfPackageName = context.packageName,
        )
        val exportActions = ViewerExportActions(
            apiClient = apiClient,
            forwardShareManager = realForwardManager,
            clipboardGateway = realGateway,
            galleryState = galleryState,
            scope = actionScope,
            buildContentUri = { prepared -> realForwardManager.buildContentUri(context, prepared) },
            onSelfImageCopied = ingestActions::markSelfCopiedImage,
            copyDisplayTo = displayPrint,
        )

        try {
            enqueueOriginalSuccess(media.id, "image/png", pngBytes)
            exportActions.onViewerMediaChanged(media.id)
            exportActions.copyImage(media)
            awaitCondition { exportActions.copyImageStatus.value == CopyImageStatus.Copied(media.id) }

            // User closes viewer and returns to main wall -> auto paste banner must stay hidden.
            exportActions.onViewerMediaChanged(null)
            galleryState.value = galleryState.value.copy(viewerMediaId = null)
            ingestActions.onWallForegroundEligibleChanged(true)
            Thread.sleep(100)
            assertFalse("Returning to wall after copying own image must never show paste banner", ingestActions.bannerVisible.value)

            // Even manual paste refuses own FileProvider URI instead of re-ingesting.
            ingestActions.pasteManually()
            awaitCondition { galleryState.value.feedback != null }
            assertNull(ingestActions.ingestSheetState.value)
            assertTrue(galleryState.value.feedback!!.isError)
            assertTrue(galleryState.value.feedback!!.message.contains("Shizuku"))
        } finally {
            realForwardManager.clearAll()
        }

        // Case 2: Vendor ROM strips ClipDescription.extras -> snapshot suppression still prevents banner
        // with 0 readPrimaryClip() calls, and a later external copy restores normal banner behavior.
        val strippedGateway = RecordingClipboardGateway(stripExtrasOnPeek = true)
        val strippedGalleryState = MutableStateFlow(
            GalleryUiState(
                config = configStore.currentConfig(),
                configLoaded = true,
                mediaItems = listOf(media),
                viewerMediaId = media.id,
            ),
        )
        val strippedIngest = ClipboardIngestActions(
            contentResolver = context.contentResolver,
            clipboardGateway = strippedGateway,
            configStore = configStore,
            apiClient = apiClient,
            stagedStorage = stagedStorage,
            ocrEngine = NoOpPendingOcrEngine,
            uploadQueueRepository = queueRepository,
            galleryState = strippedGalleryState,
            scope = actionScope,
            selfPackageName = "app.shizuku.gallery",
        )
        val strippedExport = ViewerExportActions(
            apiClient = apiClient,
            forwardShareManager = ForwardShareManager(tempFolder.newFolder("shared_forward_stripped")),
            clipboardGateway = strippedGateway,
            galleryState = strippedGalleryState,
            scope = actionScope,
            buildContentUri = { prepared ->
                Uri.parse("content://0@app.shizuku.gallery.fileprovider/shared_forward/${prepared.file.name}")
            },
            onSelfImageCopied = strippedIngest::markSelfCopiedImage,
            copyDisplayTo = displayPrint,
        )

        enqueueOriginalSuccess(media.id, "image/png", pngBytes)
        strippedExport.onViewerMediaChanged(media.id)
        strippedExport.copyImage(media)
        awaitCondition { strippedExport.copyImageStatus.value == CopyImageStatus.Copied(media.id) }

        strippedExport.onViewerMediaChanged(null)
        strippedGalleryState.value = strippedGalleryState.value.copy(viewerMediaId = null)
        strippedIngest.onWallForegroundEligibleChanged(true)
        Thread.sleep(100)
        assertFalse(strippedIngest.bannerVisible.value)
        assertEquals(0, strippedGateway.readCalls.get())

        // External app later copies a new image -> banner pops up normally with 0 readPrimaryClip() calls.
        strippedIngest.onWallForegroundEligibleChanged(false)
        strippedGateway.currentMetadata = ClipboardMetadata(
            mimeTypes = listOf("image/jpeg"),
            timestamp = 99_999L,
            label = "X Photo",
            isSelfCopied = false,
        )
        strippedIngest.onWallForegroundEligibleChanged(true)
        awaitCondition { strippedIngest.bannerVisible.value }
        assertEquals(0, strippedGateway.readCalls.get())
    }

    @Test
    fun copyingTakesThePictureOnScreenAndNeverAsksTheServer(): Unit = runBlocking {
        val media = sampleMedia(id = "01JCOPYLOCAL000000000001", mimeType = "image/jpeg")
        val forwardManager = ForwardShareManager(tempFolder.newFolder("shared_forward_local"))
        val recorder = RecordingClipboardGateway()
        val galleryState = MutableStateFlow(
            GalleryUiState(
                config = configStore.currentConfig(),
                configLoaded = true,
                mediaItems = listOf(media),
                viewerMediaId = media.id,
            ),
        )
        val asked = mutableListOf<String>()
        val actions = ViewerExportActions(
            apiClient = apiClient,
            forwardShareManager = forwardManager,
            clipboardGateway = recorder,
            galleryState = galleryState,
            scope = actionScope,
            buildContentUri = { prepared -> Uri.parse("content://${context.packageName}.fileprovider/shared_forward/${prepared.file.name}") },
            onSelfImageCopied = {},
            copyDisplayTo = { picture, file ->
                asked += picture.id
                displayPrint(picture, file)
            },
        )
        val requestsBefore = server.requestCount

        actions.onViewerMediaChanged(media.id)
        actions.copyImage(media)
        awaitCondition { actions.copyImageStatus.value == CopyImageStatus.Copied(media.id) }

        assertEquals("Copying asks nothing of the server", requestsBefore, server.requestCount)
        assertEquals(listOf(media.id), asked)
        assertEquals("The bytes say PNG, whatever the original was", "image/png", recorder.writes.single().mimeType)
    }

    @Test
    fun forwardingHandsOverThePictureOnScreenWithoutAskingTheServer(): Unit = runBlocking {
        val media = sampleMedia(id = "01JFORWARD00000000000001", mimeType = "image/webp")
        val forwardManager = ForwardShareManager(tempFolder.newFolder("shared_forward_display"))
        val galleryState = MutableStateFlow(GalleryUiState(config = configStore.currentConfig(), mediaItems = listOf(media)))
        val actions = ViewerExportActions(
            apiClient = apiClient,
            forwardShareManager = forwardManager,
            clipboardGateway = RecordingClipboardGateway(),
            galleryState = galleryState,
            scope = actionScope,
            buildContentUri = { prepared -> Uri.fromFile(prepared.file) },
            onSelfImageCopied = {},
            copyDisplayTo = displayPrint,
        )
        var handedOver: File? = null

        actions.prepareForwardShare(media) { handedOver = it.file }
        awaitCondition { handedOver != null }

        assertEquals("Forwarding asks nothing of the server", 0, server.requestCount)
        assertTrue(handedOver!!.readBytes().contentEquals(pngBytes))
        assertFalse(galleryState.value.isForwarding)
    }

    @Test
    fun savingDownloadsTheOriginalPutsItInTheAlbumAndKeepsNoCopy(): Unit = runBlocking {
        val media = sampleMedia(id = "01JSAVE00000000000000001", mimeType = "image/png")
        enqueueOriginalSuccess(media.id, "image/png", pngBytes)
        val forwardDir = tempFolder.newFolder("shared_forward_save")
        val galleryState = MutableStateFlow(GalleryUiState(config = configStore.currentConfig(), mediaItems = listOf(media)))
        val saved = CopyOnWriteArrayList<ByteArray>()
        val actions = ViewerExportActions(
            apiClient = apiClient,
            forwardShareManager = ForwardShareManager(forwardDir),
            clipboardGateway = RecordingClipboardGateway(),
            galleryState = galleryState,
            scope = actionScope,
            buildContentUri = { prepared -> Uri.fromFile(prepared.file) },
            onSelfImageCopied = {},
            copyDisplayTo = { _, _ -> error("Saving never takes the display print") },
            putInAlbum = { prepared -> saved += prepared.file.readBytes() },
        )

        actions.saveToAlbum(media)
        awaitCondition { galleryState.value.feedback != null }

        assertFalse(galleryState.value.feedback!!.isError)
        assertTrue("The original from the server", saved.single().contentEquals(pngBytes))
        assertEquals("Asked for a fresh original, then downloaded it", 2, server.requestCount)
        assertEquals("No private copy is left behind", 0, forwardDir.listFiles()!!.size)
        assertFalse(galleryState.value.isSavingToAlbum)
    }

    private fun enqueueOriginalSuccess(mediaId: String, mimeType: String, bytes: ByteArray) {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(detailBody(mediaId, mimeType, bytes.size)),
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(Buffer().write(bytes)),
        )
    }

    private fun detailBody(mediaId: String, mimeType: String, sizeBytes: Int): String =
        """
        {
          "media": {
            "id": "$mediaId",
            "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            "mediaType": "image",
            "mimeType": "$mimeType",
            "sizeBytes": $sizeBytes,
            "width": 1200,
            "height": 1600,
            "thumbUrl": "/_mock-s3/private/thumb.webp",
            "displayUrl": "/_mock-s3/private/display.webp",
            "originalUrl": "/_mock-s3/private/original.png?sig=fresh",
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
        """.trimIndent()

    private fun sampleMedia(id: String, mimeType: String): AdminMediaDto =
        AdminMediaDto(
            id = id,
            sha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            mediaType = "image",
            mimeType = mimeType,
            sizeBytes = pngBytes.size.toLong(),
            width = 1200,
            height = 1600,
            thumbUrl = "/_mock-s3/private/thumb.webp",
            displayUrl = "/_mock-s3/private/display.webp",
            originalUrl = null,
            thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI",
            visibility = "private",
            publicSynced = false,
            createdAt = 1700000000000L,
            updatedAt = 1700000000000L,
        )

    private fun awaitCondition(timeoutMs: Long = 5_000L, predicate: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            ShadowLooper.idleMainLooper()
            if (predicate()) {
                return
            }
            Thread.sleep(15)
        }
        throw AssertionError("Timed out waiting for ViewerExportActionsTest condition")
    }
}
