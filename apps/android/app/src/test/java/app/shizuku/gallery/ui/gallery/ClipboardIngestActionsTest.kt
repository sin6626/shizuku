package app.shizuku.gallery.ui.gallery

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.graphics.Bitmap
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import app.shizuku.gallery.ShizukuContainer
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.media.PassThroughImageTranscoder
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.ocr.NoOpPendingOcrEngine
import app.shizuku.gallery.core.ocr.OcrResult
import app.shizuku.gallery.core.ocr.OnDeviceOcrEngine
import app.shizuku.gallery.core.queue.AndroidUploadContentResolver
import app.shizuku.gallery.core.queue.ShizukuDatabase
import app.shizuku.gallery.core.queue.UploadContentResolver
import app.shizuku.gallery.core.queue.UploadProcessor
import app.shizuku.gallery.core.queue.UploadQueueRepository
import app.shizuku.gallery.core.share.ClipboardGateway
import app.shizuku.gallery.core.share.ClipboardMetadata
import app.shizuku.gallery.core.share.ClipboardRawClip
import app.shizuku.gallery.core.share.ClipboardRawItem
import app.shizuku.gallery.core.share.ForwardShareManager
import app.shizuku.gallery.core.share.StagedIngestStorage
import app.shizuku.gallery.ui.share.ShareIngestUiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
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
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

private const val CLIPBOARD_TEST_AUTHORITY = "com.example.clipboardtest.provider"

class ClipboardTestImageProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun getType(uri: Uri): String? {
        val name = uri.lastPathSegment ?: return null
        return mimeByName[name]
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val name = uri.lastPathSegment ?: throw FileNotFoundException("Missing segment: $uri")
        onOpenEntered[name]?.countDown()
        openGates[name]?.await(10, TimeUnit.SECONDS)
        if (name in securityDeniedNames) {
            throw SecurityException("Permission revoked for $uri")
        }
        val file = filesByName[name] ?: throw FileNotFoundException("Missing file for $uri")
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?,
    ): Cursor? = null

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

    override fun update(
        uri: Uri,
        values: ContentValues?,
        selection: String?,
        selectionArgs: Array<out String>?,
    ): Int = 0

    companion object {
        val filesByName = ConcurrentHashMap<String, File>()
        val mimeByName = ConcurrentHashMap<String, String>()
        val securityDeniedNames = ConcurrentHashMap.newKeySet<String>()
        val onOpenEntered = ConcurrentHashMap<String, CountDownLatch>()
        val openGates = ConcurrentHashMap<String, CountDownLatch>()

        fun reset() {
            openGates.values.forEach { it.countDown() }
            filesByName.clear()
            mimeByName.clear()
            securityDeniedNames.clear()
            onOpenEntered.clear()
            openGates.clear()
        }
    }
}

private class FakeClipboardGateway : ClipboardGateway {
    @Volatile
    var metadata: ClipboardMetadata? = null

    @Volatile
    var rawClip: ClipboardRawClip? = null

    val peekCalls = AtomicInteger(0)
    val readCalls = AtomicInteger(0)

    override fun peekMetadata(): ClipboardMetadata? {
        peekCalls.incrementAndGet()
        return metadata
    }

    override fun readPrimaryClip(): ClipboardRawClip? {
        readCalls.incrementAndGet()
        return rawClip
    }

    fun setClip(clip: ClipboardRawClip?) {
        rawClip = clip
        metadata = clip?.metadata
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ClipboardIngestActionsTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    private lateinit var context: Context
    private lateinit var server: MockWebServer
    private lateinit var database: ShizukuDatabase
    private lateinit var workManager: WorkManager
    private lateinit var dataStoreScope: CoroutineScope
    private lateinit var actionScope: CoroutineScope
    private lateinit var configStore: ShizukuConfigStore
    private lateinit var apiClient: ShizukuApiClient
    private lateinit var stagedDir: File
    private lateinit var stagedStorage: StagedIngestStorage
    private lateinit var queueRepository: UploadQueueRepository
    private lateinit var fakeGateway: FakeClipboardGateway

    @Before
    fun setUp() {
        ClipboardTestImageProvider.reset()
        context = ApplicationProvider.getApplicationContext()
        Robolectric.buildContentProvider(ClipboardTestImageProvider::class.java)
            .create(CLIPBOARD_TEST_AUTHORITY)

        WorkManagerTestInitHelper.initializeTestWorkManager(
            context,
            Configuration.Builder().setExecutor(SynchronousExecutor()).build(),
        )
        workManager = WorkManager.getInstance(context)
        database = Room.inMemoryDatabaseBuilder(context, ShizukuDatabase::class.java)
            .allowMainThreadQueries()
            .build()

        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                return when {
                    path == "/api/v1/collections" && request.method == "GET" -> MockResponse()
                        .setResponseCode(200)
                        .setBody("""{"items":[{"id":"col_1","slug":"cobalt","name":"蓝白研究","mediaCount":2,"createdAt":1700000000000,"updatedAt":1700000000000}]}""")

                    path == "/api/v1/collections" && request.method == "POST" -> MockResponse()
                        .setResponseCode(201)
                        .setBody("""{"collection":{"id":"col_new","slug":"new-col","name":"剪贴板新合集","mediaCount":0,"createdAt":1700000001000,"updatedAt":1700000001000}}""")

                    path.startsWith("/api/v1/media") && request.method == "GET" -> MockResponse()
                        .setResponseCode(200)
                        .setBody("""{"items":[],"nextCursor":null}""")

                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()

        dataStoreScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        actionScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val dsFile = File(tempFolder.newFolder("ds"), "clipboard_actions_test.preferences_pb")
        val dataStore = PreferenceDataStoreFactory.create(scope = dataStoreScope) { dsFile }
        configStore = ShizukuConfigStore(dataStore)
        apiClient = ShizukuApiClient(configProvider = { configStore.currentConfig() })
        stagedDir = tempFolder.newFolder("staged_ingest")
        stagedStorage = StagedIngestStorage(stagedDir)
        queueRepository = UploadQueueRepository(
            dao = database.pendingUploadDao(),
            workManager = workManager,
            stagedStorage = stagedStorage,
        )
        fakeGateway = FakeClipboardGateway()
    }

    @After
    fun tearDown() {
        actionScope.cancel()
        dataStoreScope.cancel()
        ClipboardTestImageProvider.reset()
        database.close()
        server.shutdown()
    }

    @Test
    fun preflightNeverCallsReadPrimaryClipPersistsPositiveTimestampAndKeepsZeroTimestampInMemoryOnly() = runBlocking {
        val configured = ShizukuConfig(
            serverBaseUrl = server.url("").toString().trimEnd('/'),
            apiToken = "shz_test_token",
        )
        val galleryState = MutableStateFlow(GalleryUiState(config = configured, configLoaded = true))
        val actions = createActions(galleryState)

        // Generic MIME declarations never show auto banner and never call readPrimaryClip().
        fakeGateway.metadata = ClipboardMetadata(listOf("text/uri-list"), 1000L, "raw")
        actions.onWallForegroundEligibleChanged(true)
        assertFalse(actions.bannerVisible.value)
        assertEquals(0, fakeGateway.readCalls.get())

        // Concrete image/* with positive timestamp shows banner with 0 readPrimaryClip() calls.
        actions.onWallForegroundEligibleChanged(false)
        fakeGateway.metadata = ClipboardMetadata(listOf("image/png"), 2000L, "X Photo")
        actions.onWallForegroundEligibleChanged(true)
        awaitCondition { actions.bannerVisible.value }
        assertEquals(0, fakeGateway.readCalls.get())

        // Temporarily leaving normal wall hides banner without suppressing the snapshot.
        actions.onWallForegroundEligibleChanged(false)
        assertFalse(actions.bannerVisible.value)
        actions.onWallForegroundEligibleChanged(true)
        awaitCondition { actions.bannerVisible.value }
        assertEquals(0, fakeGateway.readCalls.get())

        // Dismissing persists timestamp > 0 signature across a fresh ClipboardIngestActions instance.
        actions.dismissBanner()
        assertFalse(actions.bannerVisible.value)
        awaitCondition { runBlocking { configStore.currentLastHandledClipboardSignature() != null } }

        val freshActions = createActions(galleryState)
        freshActions.onWallForegroundEligibleChanged(true)
        // Give async DataStore lookup a chance to settle; banner must stay hidden.
        Thread.sleep(100)
        assertFalse(freshActions.bannerVisible.value)
        assertEquals(0, fakeGateway.readCalls.get())

        // A newer positive timestamp re-opens the banner.
        freshActions.onWallForegroundEligibleChanged(false)
        fakeGateway.metadata = ClipboardMetadata(listOf("image/png"), 3000L, "X Photo 2")
        freshActions.onWallForegroundEligibleChanged(true)
        awaitCondition { freshActions.bannerVisible.value }
        assertEquals(0, fakeGateway.readCalls.get())

        // Degenerate timestamp <= 0 is memory-only and must never overwrite DataStore.
        val persistedBefore = configStore.currentLastHandledClipboardSignature()
        freshActions.onWallForegroundEligibleChanged(false)
        fakeGateway.metadata = ClipboardMetadata(listOf("image/jpeg"), 0L, "ROM")
        freshActions.onWallForegroundEligibleChanged(true)
        assertTrue(freshActions.bannerVisible.value)

        freshActions.dismissBanner()
        assertFalse(freshActions.bannerVisible.value)
        assertEquals(persistedBefore, configStore.currentLastHandledClipboardSignature())

        // Same ts=0 snapshot stays suppressed in memory until clipboard turns non-image or empty.
        freshActions.onWallForegroundEligibleChanged(false)
        freshActions.onWallForegroundEligibleChanged(true)
        assertFalse(freshActions.bannerVisible.value)

        // Copying a public link in viewer (text/plain) clears stale banner & resets ts<=0 memory suppression.
        freshActions.onWallForegroundEligibleChanged(false)
        fakeGateway.metadata = ClipboardMetadata(listOf("text/plain"), 3500L, "Shizuku 公开链接")
        freshActions.onWallForegroundEligibleChanged(true)
        assertFalse(freshActions.bannerVisible.value)

        freshActions.onWallForegroundEligibleChanged(false)
        fakeGateway.metadata = ClipboardMetadata(listOf("image/jpeg"), 0L, "ROM")
        freshActions.onWallForegroundEligibleChanged(true)
        assertTrue(freshActions.bannerVisible.value)
        assertEquals(0, fakeGateway.readCalls.get())

        // Unconfigured app hides banner cleanly.
        galleryState.value = GalleryUiState(config = ShizukuConfig(), configLoaded = true)
        freshActions.hideBanner()
        freshActions.refreshClipboardPeek()
        assertFalse(freshActions.bannerVisible.value)
        assertEquals(0, fakeGateway.readCalls.get())
    }

    @Test
    fun manualPastePreselectsCollectionSyncsNewCollectionCommitsPrivatelyWithoutToastAndIgnoresSuppression() =
        runBlocking {
            val baseUrl = server.url("").toString().trimEnd('/')
            configStore.save(baseUrl, "shz_test_token")
            val activeCol = AdminCollectionDto(
                id = "col_1",
                slug = "cobalt",
                name = "蓝白研究",
                mediaCount = 2,
                createdAt = 1_700_000_000_000L,
                updatedAt = 1_700_000_000_000L,
            )
            val galleryState = MutableStateFlow(
                GalleryUiState(
                    config = configStore.currentConfig(),
                    configLoaded = true,
                    collections = listOf(activeCol),
                    selectedCollection = activeCol,
                ),
            )
            val actions = createActions(galleryState)

            val uri = registerPng("x_photo.png", mime = "image/png")
            fakeGateway.setClip(
                ClipboardRawClip(
                    metadata = ClipboardMetadata(listOf("image/png"), 5000L, "X"),
                    items = listOf(ClipboardRawItem(uri = uri, text = "原图 https://x.com/test/status/42")),
                ),
            )

            // User dismisses auto banner first; manual paste must still work regardless of suppression.
            actions.onWallForegroundEligibleChanged(true)
            awaitCondition { actions.bannerVisible.value }
            actions.dismissBanner()
            assertFalse(actions.bannerVisible.value)

            actions.pasteManually()
            awaitCondition { actions.ingestSheetState.value?.stagingInProgress == false }

            // Repeated trigger while sheet is active must be a no-op (no duplicate getPrimaryClip).
            assertEquals(1, fakeGateway.readCalls.get())
            actions.pasteManually()
            actions.pasteFromBanner()
            assertEquals(1, fakeGateway.readCalls.get())

            val readySheet = actions.ingestSheetState.value!!
            assertEquals(setOf("col_1"), readySheet.selectedCollectionIds)
            assertEquals("https://x.com/test/status/42", readySheet.sourceUrlDraft)
            assertEquals(1, readySheet.images.size)
            assertTrue(readySheet.images.first().previewUri.startsWith("file://"))

            // Creating a collection inside the sheet syncs back to the main wall collections list.
            actions.createIngestCollection("剪贴板新合集")
            awaitCondition { galleryState.value.collections.any { it.id == "col_new" } }
            awaitCondition { "col_new" in (actions.ingestSheetState.value?.selectedCollectionIds ?: emptySet()) }

            actions.submitIngest()
            awaitCondition { actions.ingestSheetState.value == null }

            // Commit must NOT emit a redundant top "已加入上传队列" UiFeedback banner.
            assertNull(galleryState.value.feedback)

            val queued = queueRepository.observeQueue().first()
            assertEquals(1, queued.size)
            val row = queued.first()
            assertEquals(ClipboardIngestActions.SOURCE_APP_CLIPBOARD, row.sourceApp)
            assertTrue(row.localUri!!.startsWith("file://"))
            assertTrue(row.localUri!!.contains(stagedDir.absolutePath))
            assertFalse(row.localUri!!.startsWith("content://"))
            assertTrue(stagedFiles().isNotEmpty())
        }

    @Test
    fun unknownGenericMimeValidatesViaDecodeGateAndDeletesNonImageWithoutOpeningEmptySheet() = runBlocking {
        val baseUrl = server.url("").toString().trimEnd('/')
        configStore.save(baseUrl, "shz_test_token")
        val galleryState = MutableStateFlow(
            GalleryUiState(config = configStore.currentConfig(), configLoaded = true),
        )
        val actions = createActions(galleryState)

        // 1. Opaque application/octet-stream holding plain text -> decode fails, temp deleted, no sheet, clear error.
        val fakeBlobUri = registerRawBytes("opaque_blob", "plain text not an image".toByteArray(), mime = null)
        fakeGateway.setClip(
            ClipboardRawClip(
                metadata = ClipboardMetadata(listOf("application/octet-stream"), 6001L, "cache"),
                items = listOf(ClipboardRawItem(uri = fakeBlobUri)),
            ),
        )

        actions.pasteManually()
        awaitCondition { galleryState.value.feedback != null }
        assertNull(actions.ingestSheetState.value)
        assertTrue(galleryState.value.feedback!!.isError)
        assertEquals("剪贴板里的内容不是图片", galleryState.value.feedback!!.message)
        assertTrue("Non-image decode failure must leave 0 staged files", stagedFiles().isEmpty())

        // 2. Opaque application/octet-stream holding real PNG bytes -> decode succeeds and opens sheet.
        galleryState.value = galleryState.value.copy(feedback = null)
        val realPngBlobUri = registerPng("real_blob_without_ext", mime = null)
        fakeGateway.setClip(
            ClipboardRawClip(
                metadata = ClipboardMetadata(listOf("application/octet-stream"), 6002L, "cache"),
                items = listOf(ClipboardRawItem(uri = realPngBlobUri)),
            ),
        )

        actions.pasteManually()
        awaitCondition { actions.ingestSheetState.value?.stagingInProgress == false }
        val sheet = actions.ingestSheetState.value!!
        assertEquals(1, sheet.images.size)
        assertEquals("image/png", sheet.images.first().mimeType)
        assertEquals(1, stagedFiles().size)

        // Dismissing the sheet deletes uncommitted staged files and records signature.
        actions.dismissIngestSheet()
        assertNull(actions.ingestSheetState.value)
        assertTrue("Dismissing uncommitted sheet must clean staged files", stagedFiles().isEmpty())
    }

    @Test
    fun securityExceptionAndSafetyBlocksSurfaceChineseFeedbackAndSuppressBannerRetryLoop() = runBlocking {
        val baseUrl = server.url("").toString().trimEnd('/')
        configStore.save(baseUrl, "shz_test_token")
        val galleryState = MutableStateFlow(
            GalleryUiState(config = configStore.currentConfig(), configLoaded = true),
        )
        val actions = createActions(galleryState)

        // Empty clipboard -> clear feedback, no empty sheet.
        fakeGateway.setClip(null)
        actions.pasteManually()
        awaitCondition { galleryState.value.feedback != null }
        assertNull(actions.ingestSheetState.value)
        assertTrue(galleryState.value.feedback!!.isError)
        assertEquals("剪贴板里还没有图片", galleryState.value.feedback!!.message)

        // Self FileProvider (.debug) -> rejected without opening sheet.
        galleryState.value = galleryState.value.copy(feedback = null)
        fakeGateway.setClip(
            ClipboardRawClip(
                metadata = ClipboardMetadata(listOf("image/jpeg"), 7001L, "forward"),
                items = listOf(
                    ClipboardRawItem(
                        uri = Uri.parse("content://app.shizuku.gallery.debug.fileprovider/forward_share/a.jpg"),
                    ),
                ),
            ),
        )
        actions.pasteManually()
        awaitCondition { galleryState.value.feedback != null }
        assertNull(actions.ingestSheetState.value)
        assertTrue(galleryState.value.feedback!!.isError)
        assertTrue(galleryState.value.feedback!!.message.contains("Shizuku"))

        // openInputStream SecurityException via banner -> 0 non-null sheet emissions (no flicker),
        // double-tap blocked during in-flight staging, "再复制一次" feedback, 0 files, and signature suppressed.
        galleryState.value = galleryState.value.copy(feedback = null)
        val revokedUri = registerSecurityDeniedImage("revoked.png", mime = "image/png")
        val enteredOpen = CountDownLatch(1)
        val releaseOpen = CountDownLatch(1)
        ClipboardTestImageProvider.onOpenEntered["revoked.png"] = enteredOpen
        ClipboardTestImageProvider.openGates["revoked.png"] = releaseOpen
        fakeGateway.setClip(
            ClipboardRawClip(
                metadata = ClipboardMetadata(listOf("image/png"), 7002L, "Gallery"),
                items = listOf(ClipboardRawItem(uri = revokedUri)),
            ),
        )
        actions.onWallForegroundEligibleChanged(true)
        awaitCondition { actions.bannerVisible.value }

        val observedSheets = CopyOnWriteArrayList<ShareIngestUiState?>()
        val sheetCollector = launch(Dispatchers.Unconfined, start = CoroutineStart.UNDISPATCHED) {
            actions.ingestSheetState.collect { observedSheets.add(it) }
        }
        try {
            val readCountBeforeBanner = fakeGateway.readCalls.get()
            actions.pasteFromBanner()
            assertTrue("openFile should be reached during staging", enteredOpen.await(5, TimeUnit.SECONDS))

            // While staging is pending, sheet must remain null and rapid taps must not re-read clipboard.
            assertNull(actions.ingestSheetState.value)
            assertEquals(readCountBeforeBanner + 1, fakeGateway.readCalls.get())
            actions.pasteManually()
            actions.pasteFromBanner()
            assertEquals(readCountBeforeBanner + 1, fakeGateway.readCalls.get())

            releaseOpen.countDown()
            awaitCondition { galleryState.value.feedback != null }
        } finally {
            releaseOpen.countDown()
            sheetCollector.cancel()
        }
        assertNull(actions.ingestSheetState.value)
        assertTrue(
            "Concrete image/* SecurityException must emit 0 non-null ShareIngestUiState values",
            observedSheets.filterNotNull().isEmpty(),
        )
        assertTrue(galleryState.value.feedback!!.isError)
        assertTrue(galleryState.value.feedback!!.message.contains("再复制一次"))
        assertTrue(stagedFiles().isEmpty())

        // Banner must not loop back up for the failed snapshot.
        awaitCondition { runBlocking { configStore.currentLastHandledClipboardSignature() != null } }
        actions.onWallForegroundEligibleChanged(false)
        actions.onWallForegroundEligibleChanged(true)
        Thread.sleep(100)
        assertFalse(actions.bannerVisible.value)
    }

    @Test
    fun galleryControllerOnClearedCancelsActiveClipboardSessionAndCleansStagedFiles() = runBlocking {
        val baseUrl = server.url("").toString().trimEnd('/')
        configStore.save(baseUrl, "shz_test_token")
        val uri = registerPng("vm_clear.png", mime = "image/png")
        fakeGateway.setClip(
            ClipboardRawClip(
                metadata = ClipboardMetadata(listOf("image/png"), 8001L, "X"),
                items = listOf(ClipboardRawItem(uri = uri)),
            ),
        )

        val resolver = AndroidUploadContentResolver(context)
        val forwardShareManager = ForwardShareManager(tempFolder.newFolder("forward"))
        val processor = UploadProcessor(
            dao = database.pendingUploadDao(),
            apiClient = apiClient,
            contentResolver = resolver,
            imageTranscoder = PassThroughImageTranscoder,
            ocrEngine = NoOpPendingOcrEngine,
            stagedStorage = stagedStorage,
        )
        val container = object : ShizukuContainer {
            override val appContext: Context get() = context
            override val configStore: ShizukuConfigStore get() = this@ClipboardIngestActionsTest.configStore
            override val apiClient: ShizukuApiClient get() = this@ClipboardIngestActionsTest.apiClient
            override val database: ShizukuDatabase get() = this@ClipboardIngestActionsTest.database
            override val contentResolver: UploadContentResolver get() = resolver
            override val clipboardGateway: ClipboardGateway get() = fakeGateway
            override val stagedStorage: StagedIngestStorage get() = this@ClipboardIngestActionsTest.stagedStorage
            override val forwardShareManager: ForwardShareManager get() = forwardShareManager
            override val imageTranscoder = PassThroughImageTranscoder
            override val ocrEngine: OnDeviceOcrEngine = NoOpPendingOcrEngine
            override val uploadProcessor: UploadProcessor get() = processor
            override val uploadQueueRepository: UploadQueueRepository get() = queueRepository
        }

        val viewModelStore = ViewModelStore()
        val controller = ViewModelProvider(
            viewModelStore,
            GalleryController.Factory(container),
        )[GalleryController::class.java]
        controller.start()
        awaitCondition { controller.state.value.config.isConfigured }

        controller.clipboard.pasteManually()
        awaitCondition { controller.clipboard.ingestSheetState.value?.stagingInProgress == false }
        assertEquals(1, stagedFiles().size)

        // Clearing ViewModelStore triggers real GalleryController.onCleared().
        viewModelStore.clear()
        ShadowLooper.idleMainLooper()
        assertNull(controller.clipboard.ingestSheetState.value)
        assertTrue("GalleryController.onCleared must delete uncommitted staged files", stagedFiles().isEmpty())
    }

    @Test
    fun mainWallNormalStateAndMigratedPhotoPickerIngestRemainIntact() = runBlocking {
        val base = GalleryUiState(
            config = ShizukuConfig("https://shizuku.example.com", "shz_token"),
            configLoaded = true,
        )
        assertTrue(base.isMainWallNormal)
        assertFalse(base.copy(configLoaded = false).isMainWallNormal)
        assertFalse(base.copy(config = ShizukuConfig()).isMainWallNormal)
        assertFalse(base.copy(searchActive = true).isMainWallNormal)
        assertFalse(base.copy(selectedMediaIds = setOf("m1")).isMainWallNormal)
        assertFalse(base.copy(selectingNone = true).isMainWallNormal)
        assertFalse(base.copy(viewerMediaId = "m1").isMainWallNormal)
        assertFalse(base.copy(showSettings = true).isMainWallNormal)
        assertFalse(base.copy(showTrash = true).isMainWallNormal)
        assertFalse(base.copy(showQueueSheet = true).isMainWallNormal)
        assertFalse(base.copy(showBatchCollectionSheet = true).isMainWallNormal)

        val activeCol = AdminCollectionDto(
            id = "col_1",
            slug = "cobalt",
            name = "蓝白研究",
            mediaCount = 2,
            createdAt = 1_700_000_000_000L,
            updatedAt = 1_700_000_000_000L,
        )
        val galleryState = MutableStateFlow(base.copy(selectedCollection = activeCol))
        val actions = createActions(galleryState)
        val pickedUri = registerPng("picked.png", mime = "image/png")

        actions.enqueuePickedPhotos(context, listOf(pickedUri))
        awaitCondition { galleryState.value.feedback != null }
        assertFalse(galleryState.value.feedback!!.isError)
        assertEquals("已加入上传队列（1 张）", galleryState.value.feedback!!.message)

        val queued = queueRepository.observeQueue().first()
        assertEquals(1, queued.size)
        assertEquals("photo_picker", queued.first().sourceApp)
        assertTrue(queued.first().localUri!!.startsWith("file://"))
        assertTrue(queued.first().collectionIdsJson.contains("col_1"))
    }

    private fun createActions(
        galleryState: MutableStateFlow<GalleryUiState>,
    ): ClipboardIngestActions = ClipboardIngestActions(
        contentResolver = context.contentResolver,
        clipboardGateway = fakeGateway,
        configStore = configStore,
        apiClient = apiClient,
        stagedStorage = stagedStorage,
        ocrEngine = object : OnDeviceOcrEngine {
            override suspend fun recognize(file: File, mimeType: String) = OcrResult.Completed("识别文字")
        },
        uploadQueueRepository = queueRepository,
        galleryState = galleryState,
        scope = actionScope,
        selfPackageName = "app.shizuku.gallery.debug",
        onCollectionCreated = { created ->
            galleryState.value = galleryState.value.copy(
                collections = galleryState.value.collections + created,
            )
        },
    )

    private fun registerPng(name: String, mime: String?): Uri {
        val file = File(tempFolder.root, name)
        val bitmap = Bitmap.createBitmap(20, 14, Bitmap.Config.ARGB_8888)
        FileOutputStream(file).use { out ->
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        }
        bitmap.recycle()
        ClipboardTestImageProvider.filesByName[name] = file
        if (mime != null) {
            ClipboardTestImageProvider.mimeByName[name] = mime
        }
        return Uri.parse("content://$CLIPBOARD_TEST_AUTHORITY/$name")
    }

    private fun registerRawBytes(name: String, bytes: ByteArray, mime: String?): Uri {
        val file = File(tempFolder.root, name)
        file.writeBytes(bytes)
        ClipboardTestImageProvider.filesByName[name] = file
        if (mime != null) {
            ClipboardTestImageProvider.mimeByName[name] = mime
        }
        return Uri.parse("content://$CLIPBOARD_TEST_AUTHORITY/$name")
    }

    private fun registerSecurityDeniedImage(name: String, mime: String?): Uri {
        ClipboardTestImageProvider.securityDeniedNames.add(name)
        if (mime != null) {
            ClipboardTestImageProvider.mimeByName[name] = mime
        }
        return Uri.parse("content://$CLIPBOARD_TEST_AUTHORITY/$name")
    }

    private fun stagedFiles(): List<File> =
        stagedDir.listFiles()?.filter { it.isFile }.orEmpty()

    private fun awaitCondition(timeoutMs: Long = 5_000L, predicate: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            ShadowLooper.idleMainLooper()
            if (predicate()) {
                return
            }
            Thread.sleep(15)
        }
        throw AssertionError("Timed out waiting for ClipboardIngestActionsTest condition")
    }
}
