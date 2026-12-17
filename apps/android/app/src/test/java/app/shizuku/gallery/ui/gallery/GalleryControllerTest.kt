package app.shizuku.gallery.ui.gallery

import android.content.Context
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import app.shizuku.gallery.core.cache.WallCache
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.config.ThemeMode
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.network.ShizukuJson
import app.shizuku.gallery.core.ocr.OcrResult
import app.shizuku.gallery.core.ocr.OnDeviceOcrEngine
import app.shizuku.gallery.core.queue.ShizukuDatabase
import app.shizuku.gallery.core.queue.UploadQueueRepository
import app.shizuku.gallery.core.share.ForwardShareManager
import app.shizuku.gallery.core.share.StagedIngestStorage
import app.shizuku.gallery.ui.viewer.computeViewerPullScale
import app.shizuku.gallery.ui.viewer.shouldDismissViewerPull
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.rules.Timeout
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class GalleryControllerTest {
    @Rule
    @JvmField
    val tempFolder = TemporaryFolder()

    @Rule
    @JvmField
    val globalTimeout: Timeout = Timeout(30, TimeUnit.SECONDS)

    private lateinit var context: Context
    private lateinit var server: MockWebServer
    private lateinit var database: ShizukuDatabase
    private lateinit var workManager: WorkManager
    private lateinit var dataStoreScope: CoroutineScope
    private lateinit var controllerScope: CoroutineScope
    private lateinit var configStore: ShizukuConfigStore
    private lateinit var controller: GalleryController

    /** A coroutine of the controller that died; without this a test would only see the state never coming. */
    private val crashes = CopyOnWriteArrayList<Throwable>()

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        WorkManagerTestInitHelper.initializeTestWorkManager(
            context,
            Configuration.Builder().setExecutor(SynchronousExecutor()).build(),
        )
        workManager = WorkManager.getInstance(context)
        database = Room.inMemoryDatabaseBuilder(context, ShizukuDatabase::class.java)
            .allowMainThreadQueries()
            .build()

        server = MockWebServer()
        server.start()

        dataStoreScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        controllerScope = CoroutineScope(
            SupervisorJob() + Dispatchers.Default + CoroutineExceptionHandler { _, err -> crashes.add(err) },
        )
        val dsFile = File(tempFolder.newFolder("ds"), "gallery_controller_test.preferences_pb")
        val dataStore = PreferenceDataStoreFactory.create(scope = dataStoreScope) { dsFile }
        configStore = ShizukuConfigStore(dataStore)
        val apiClient = ShizukuApiClient(configProvider = { configStore.currentConfig() })
        val stagedStorage = StagedIngestStorage(tempFolder.newFolder("staged"))
        val forwardShareManager = ForwardShareManager(tempFolder.newFolder("forward"))
        val queueRepo = UploadQueueRepository(
            dao = database.pendingUploadDao(),
            workManager = workManager,
            stagedStorage = stagedStorage,
        )

        controller = GalleryController(
            configStore = configStore,
            apiClient = apiClient,
            uploadQueueRepository = queueRepo,
            stagedStorage = stagedStorage,
            forwardShareManager = forwardShareManager,
            wallCache = WallCache(database.mediaCacheDao()),
            ocrEngine = object : OnDeviceOcrEngine {
                override suspend fun recognize(file: File, mimeType: String) = OcrResult.Completed("蓝晒笔记")
            },
            contentResolver = context.contentResolver,
            scopeOverride = controllerScope,
            searchDebounceMs = 0L,
        )
        controller.start()
        // Repeated start() across configuration changes must stay idempotent
        controller.start()
        // The app is up once it has read its settings. A first `data` read that DataStore (up to 1.2)
        // races with a write takes the write's version without its value and so never sees that write.
        runBlocking { waitUntil { controller.state.value.configLoaded } }
    }

    @After
    fun tearDown() {
        controllerScope.cancel()
        dataStoreScope.cancel()
        database.close()
        server.shutdown()
    }

    @Test
    fun testConnectionSurfacesAuthErrorAndSaveSettingsLoadsGalleryPaginationSearchAndBatchActions() = runBlocking {
        val baseUrl = server.url("").toString().trimEnd('/')
        val recordedBodies = CopyOnWriteArrayList<Pair<String, String>>()

        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val auth = request.getHeader("Authorization")
                if (auth != "Bearer shz_ok") {
                    return MockResponse()
                        .setResponseCode(401)
                        .setBody("""{"error":{"code":"UNAUTHORIZED","message":"Token 已失效"}}""")
                }
                val path = request.path.orEmpty()
                val body = request.body.readUtf8()
                recordedBodies.add("${request.method} $path" to body)

                return when {
                    path.startsWith("/api/v1/collections") -> MockResponse()
                        .setResponseCode(200)
                        .setBody("""{"items":[${collectionJson("c1", "cobalt", "蓝白研究")}]}""")

                    path == "/api/v1/media/batch" && request.method == "POST" -> MockResponse()
                        .setResponseCode(200)
                        .setBody("""{"affectedCount":2}""")

                    path == "/api/v1/media/m2" && request.method == "PATCH" -> MockResponse()
                        .setResponseCode(200)
                        .setBody("""{"media":${mediaJson("m2", "public", title = "更新标题")},"collections":[]}""")

                    path.startsWith("/api/v1/media") && path.contains("cursor=cur_2") -> MockResponse()
                        .setResponseCode(200)
                        .setBody("""{"items":[${mediaJson("m3", "private")}],"nextCursor":null}""")

                    path.startsWith("/api/v1/media") && path.contains("q=") -> MockResponse()
                        .setResponseCode(200)
                        .setBody("""{"items":[${mediaJson("m2", "public")}],"nextCursor":null}""")

                    path.startsWith("/api/v1/media") -> MockResponse()
                        .setResponseCode(200)
                        .setBody("""{"items":[${mediaJson("m1", "private")},${mediaJson("m2", "public")}],"nextCursor":"cur_2"}""")

                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        // 1. Test connection surfaces 401 cleanly without swallowing
        controller.testConnection(baseUrl, "shz_bad")
        waitUntil { controller.state.value.connectionTest is ConnectionTestState.Failure }
        val failState = controller.state.value.connectionTest as ConnectionTestState.Failure
        assertEquals("Token 已失效", failState.message)

        // 2. Test connection succeeds with valid token
        controller.testConnection(baseUrl, "shz_ok")
        waitUntil { controller.state.value.connectionTest is ConnectionTestState.Success }

        // 3. Save settings triggers initial media + collections load
        controller.saveSettings(baseUrl, "shz_ok")
        waitUntil { controller.state.value.mediaItems.size == 2 && controller.state.value.collections.size == 1 }
        assertEquals("cur_2", controller.state.value.nextCursor)

        // 4. Cursor pagination appends page 2 cleanly
        controller.loadNextPage()
        waitUntil { controller.state.value.mediaItems.size == 3 }
        assertTrue(recordedBodies.any { it.first.contains("cursor=cur_2") })

        // 5. Multi-select batch visibility updates state accurately
        controller.enterSelection("m1")
        controller.toggleSelection("m3")
        assertEquals(setOf("m1", "m3"), controller.state.value.selectedMediaIds)

        controller.batchSetVisibility(MediaVisibility.PUBLIC)
        waitUntil { !controller.state.value.isSelectionMode && !controller.state.value.isMutating }
        assertEquals("public", controller.state.value.mediaItems.first { it.id == "m1" }.visibility)
        assertTrue(
            recordedBodies.any { (req, body) ->
                req == "POST /api/v1/media/batch" && body.contains("set_visibility")
            },
        )

        // 6. 1-char & 3+-char Chinese search queries hit /api/v1/media?q=...
        controller.openSearch()
        controller.updateSearchQuery("蓝")
        waitUntil { controller.state.value.mediaItems.size == 1 }
        assertTrue(recordedBodies.any { it.first.contains("q=") })
        assertEquals("蓝", controller.state.value.loaded?.query)

        // 7. Single-item metadata edit sends PATCH /api/v1/media/:id
        controller.saveMediaMetadata(
            mediaId = "m2",
            title = "更新标题",
            tagsDraft = "#极简 蓝白",
            note = "新备注",
            collectionIds = listOf("c1"),
        )
        waitUntil { controller.state.value.mediaItems.firstOrNull()?.title == "更新标题" }
        assertTrue(
            recordedBodies.any { (req, body) ->
                req == "PATCH /api/v1/media/m2" && body.contains("更新标题") && body.contains("极简")
            },
        )
    }

    @Test
    fun viewerPullScaleAndDismissThresholdFollowContinuitySpec() {
        assertEquals(1.0f, computeViewerPullScale(0f), 0.001f)
        assertEquals(0.82f, computeViewerPullScale(1f), 0.001f)
        assertEquals(0.91f, computeViewerPullScale(0.5f), 0.001f)

        assertFalse(shouldDismissViewerPull(dragOffsetPx = 120f, velocityPxPerSec = 0f, dismissThresholdPx = 324f))
        assertTrue(shouldDismissViewerPull(dragOffsetPx = 324f, velocityPxPerSec = 0f, dismissThresholdPx = 324f))
        assertTrue(shouldDismissViewerPull(dragOffsetPx = 40f, velocityPxPerSec = 1000f, dismissThresholdPx = 324f))
    }

    @Test
    fun collectionsAndMediaDetailFailuresSurfaceErrorsInsteadOfSwallowing() = runBlocking {
        assertTrue("GalleryController must be an AndroidX ViewModel", controller is androidx.lifecycle.ViewModel)
        val baseUrl = server.url("").toString().trimEnd('/')
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                return when {
                    path.startsWith("/api/v1/collections") -> MockResponse()
                        .setResponseCode(500)
                        .setBody("""{"error":{"code":"INTERNAL_ERROR","message":"合集服务暂时不可用"}}""")

                    path == "/api/v1/media/m1" -> MockResponse()
                        .setResponseCode(503)
                        .setBody("""{"error":{"code":"UNAVAILABLE","message":"详情接口暂时不可用"}}""")

                    path.startsWith("/api/v1/media") -> MockResponse()
                        .setResponseCode(200)
                        .setBody("""{"items":[${mediaJson("m1", "private")}],"nextCursor":null}""")

                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        controller.saveSettings(baseUrl, "shz_ok")
        waitUntil { controller.state.value.collectionsError == "合集服务暂时不可用" && controller.state.value.mediaItems.size == 1 }
        assertEquals("合集服务暂时不可用", controller.state.value.collectionsError)

        controller.openViewer("m1")
        waitUntil { controller.state.value.feedback?.isError == true }
        assertEquals("详情接口暂时不可用", controller.state.value.feedback?.message)
    }

    private fun serve(answer: (RecordedRequest) -> String?) {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                answer(request)?.let { MockResponse().setBody(it) } ?: MockResponse().setResponseCode(404)
        }
    }

    private suspend fun connect() = controller.saveSettings(server.url("").toString().trimEnd('/'), "shz_ok")

    /** What the phone has on the wall when the app starts without any answer from the server. */
    @Test
    fun theLastWallIsUpBeforeTheServerAnswers() = runBlocking {
        val baseUrl = server.url("").toString().trimEnd('/')
        val known = ShizukuJson.decodeFromString(AdminMediaDto.serializer(), mediaJson("m1", "private"))
        WallCache(database.mediaCacheDao()).write(baseUrl, listOf(known))
        serve { null }
        // Saved before, as on a start; connect() would also say "saved", which may land after the failure.
        configStore.save(baseUrl, "shz_ok")
        waitUntil { controller.state.value.mediaItems.map { it.id } == listOf("m1") }
        waitUntil { controller.state.value.feedback?.isError == true }
        assertEquals(listOf("m1"), controller.state.value.mediaItems.map { it.id })
    }

    @Test
    fun openingAPictureKeepsTheAddressesItIsShownFrom() = runBlocking {
        fun signed(media: String, minute: String) = media
            .replace("/_mock-s3/private/", "https://x.r2.cloudflarestorage.com/")
            .replace(".webp\"", ".webp?X-Amz-Date=20261204T12${minute}00Z&X-Amz-Expires=900\"")
        serve { request ->
            val path = request.path.orEmpty()
            when {
                path.startsWith("/api/v1/collections") -> """{"items":[]}"""
                path == "/api/v1/media/m1" ->
                    """{"media":${signed(mediaJson("m1", "private", title = "新标题"), "05")},"collections":[]}"""
                else -> """{"items":[${signed(mediaJson("m1", "private"), "00")}],"nextCursor":null}"""
            }
        }
        connect()
        waitUntil { controller.state.value.mediaItems.size == 1 }
        val before = controller.state.value.mediaItems.single()
        controller.openViewer("m1")
        waitUntil { controller.state.value.mediaItems.single().title == "新标题" }
        val after = controller.state.value.mediaItems.single()
        assertTrue(before.thumbUrl.contains("X-Amz-Date=20261204T120000Z"))
        assertEquals(before.thumbUrl, after.thumbUrl)
        assertEquals(before.displayUrl, after.displayUrl)
    }

    @Test
    fun picturesThrownAwayComeBackToTheirPlaces() = runBlocking {
        val batches = CopyOnWriteArrayList<String>()
        serve { request ->
            val path = request.path.orEmpty()
            when {
                path == "/api/v1/media/batch" -> {
                    batches.add(request.body.readUtf8())
                    """{"affectedCount":2}"""
                }

                path.startsWith("/api/v1/collections") -> """{"items":[]}"""
                else -> """{"items":[${(1..4).joinToString { mediaJson("m$it", "private") }}],"nextCursor":null}"""
            }
        }
        connect()
        waitUntil { controller.state.value.mediaItems.size == 4 }
        controller.toggleSelectAll()
        assertTrue(controller.state.value.allSelected)
        controller.toggleSelectAll()
        assertEquals(emptySet<String>(), controller.state.value.selectedMediaIds)
        assertTrue("Taking everything off does not end the selecting", controller.state.value.isSelectionMode)
        controller.clearSelection()
        assertFalse(controller.state.value.isSelectionMode)

        controller.trash.throwAway(setOf("m1", "m3"))
        waitUntil { controller.state.value.mediaItems.map { it.id } == listOf("m2", "m4") }
        waitUntil { !controller.state.value.isMutating }
        assertTrue(controller.state.value.feedback?.canUndo == true)
        controller.trash.undo()
        waitUntil { controller.state.value.mediaItems.map { it.id } == listOf("m1", "m2", "m3", "m4") }
        assertTrue(batches[0].contains("trash") && batches[1].contains("restore") && batches[1].contains("m3"))
    }

    @Test
    fun aCollectionIsMadeOnThePhoneAndATextReadAfterwards() = runBlocking {
        val bodies = CopyOnWriteArrayList<String>()
        serve { request ->
            val path = request.path.orEmpty()
            val body = request.body.readUtf8()
            bodies.add("${request.method} $path $body")
            when {
                path == "/api/v1/collections" && request.method == "POST" ->
                    """{"collection":${collectionJson("c9", "col-9", "海边")}}"""

                path == "/api/v1/collections" -> """{"items":[]}"""
                path == "/api/v1/media/m1/ocr" ->
                    """{"media":${mediaJson("m1", "private").replace("蓝白画册 2026", "蓝晒笔记")}}"""

                path == "/api/v1/media/m1" -> """{"media":${mediaJson("m1", "private")},"collections":[]}"""
                path.startsWith("/_mock-s3/") -> "picture"
                else -> """{"items":[${mediaJson("m1", "private")}],"nextCursor":null}"""
            }
        }
        connect()
        waitUntil { controller.state.value.mediaItems.size == 1 && !controller.state.value.collectionsLoading }
        var made: String? = null
        controller.createCollection("海边") { made = it.id }
        waitUntil { made == "c9" }
        assertTrue(bodies.any { it == """POST /api/v1/collections {"name":"海边"}""" })

        controller.recognizeText(controller.state.value.mediaItems.single())
        // The text lands before the message about it does.
        waitUntil { controller.state.value.mediaItems.single().ocrText == "蓝晒笔记" && !controller.state.value.isRecognizing }
        assertTrue(bodies.any { it.startsWith("PATCH /api/v1/media/m1/ocr") && it.contains("蓝晒笔记") })
        assertEquals("识别到 4 字", controller.state.value.feedback?.message)
    }

    @Test
    fun switchingThemeModePersistsWithoutReloadingTheWall() = runBlocking {
        var mediaFetches = 0
        serve { request ->
            val path = request.path.orEmpty()
            when {
                path.startsWith("/api/v1/collections") -> """{"items":[]}"""
                path.startsWith("/api/v1/media") -> {
                    mediaFetches++
                    """{"items":[${mediaJson("m1", "private")}],"nextCursor":null}"""
                }
                else -> null
            }
        }
        connect()
        waitUntil { controller.state.value.mediaItems.size == 1 && controller.state.value.loaded == LoadedWall(null, "") }
        val fetchesBefore = mediaFetches

        controller.setThemeMode(ThemeMode.DARK)
        waitUntil { configStore.currentThemeMode() == ThemeMode.DARK }
        assertEquals(ThemeMode.DARK, controller.state.value.themeMode)

        controller.setThemeMode(ThemeMode.LIGHT)
        waitUntil { configStore.currentThemeMode() == ThemeMode.LIGHT }
        assertEquals(ThemeMode.LIGHT, controller.state.value.themeMode)

        controller.setThemeMode(ThemeMode.SYSTEM)
        waitUntil { configStore.currentThemeMode() == ThemeMode.SYSTEM }
        assertEquals(ThemeMode.SYSTEM, controller.state.value.themeMode)

        assertEquals("Theme changes must never trigger gallery refetches", fetchesBefore, mediaFetches)
        assertEquals(listOf("m1"), controller.state.value.mediaItems.map { it.id })
    }

    @Test
    fun switchingCollectionsReusesSnapshotsAndPreservesValidSignedUrls() = runBlocking {
        var listRound = 0
        var collectionFetches = 0
        fun signed(media: String, minute: String) = media
            .replace("/_mock-s3/private/", "https://x.r2.cloudflarestorage.com/")
            .replace(".webp\"", ".webp?X-Amz-Date=20261209T12${minute}00Z&X-Amz-Expires=900\"")

        serve { request ->
            val path = request.path.orEmpty()
            when {
                path.startsWith("/api/v1/collections") ->
                    """{"items":[${collectionJson("c1", "cobalt", "蓝白研究")}]}"""

                path.startsWith("/api/v1/media") && path.contains("collection=cobalt") -> {
                    collectionFetches++
                    """{"items":[${signed(mediaJson("m1", "private"), "02")}],"nextCursor":null}"""
                }

                path.startsWith("/api/v1/media") -> {
                    val minute = if (listRound++ == 0) "00" else "04"
                    """{"items":[${signed(mediaJson("m1", "private"), minute)},${signed(mediaJson("m2", "public"), minute)}],"nextCursor":null}"""
                }

                else -> null
            }
        }

        connect()
        waitUntil { controller.state.value.mediaItems.size == 2 && controller.state.value.collections.size == 1 }
        val initialM2Thumb = controller.state.value.mediaItems.first { it.id == "m2" }.thumbUrl
        assertTrue(initialM2Thumb.contains("X-Amz-Date=20261209T120000Z"))

        val cobalt = controller.state.value.collections.single()
        controller.openCollection(cobalt)
        waitUntil { controller.state.value.loaded == LoadedWall("c1", "") && controller.state.value.mediaItems.map { it.id } == listOf("m1") }

        // Tapping the already-active collection is a no-op.
        val fetchesAfterOpen = collectionFetches
        controller.openCollection(cobalt)
        assertEquals(fetchesAfterOpen, collectionFetches)

        // Returning to "全部" restores the home snapshot atomically with zero empty flash,
        // and the silent refresh preserves m2's still-valid signed URL from session memory.
        controller.clearCollectionFilter()
        assertEquals(listOf("m1", "m2"), controller.state.value.mediaItems.map { it.id })
        assertEquals(LoadedWall(null, ""), controller.state.value.loaded)
        waitUntil { listRound >= 2 && !controller.state.value.isLoading }
        assertEquals(initialM2Thumb, controller.state.value.mediaItems.first { it.id == "m2" }.thumbUrl)
    }

    private suspend fun waitUntil(timeoutMs: Long = 3_000L, predicate: suspend () -> Boolean) {
        val start = System.currentTimeMillis()
        while (!predicate()) {
            crashes.firstOrNull()?.let { throw AssertionError("A GalleryController coroutine crashed", it) }
            if (System.currentTimeMillis() - start > timeoutMs) {
                throw AssertionError("Timed out waiting for expected GalleryController state")
            }
            delay(15L)
        }
    }

    private fun mediaJson(id: String, visibility: String, title: String = "静物构图"): String =
        """
        {
          "id": "$id",
          "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
          "mediaType": "image",
          "mimeType": "image/webp",
          "sizeBytes": 120000,
          "width": 1200,
          "height": 1600,
          "thumbUrl": "/_mock-s3/private/t_$id.webp",
          "displayUrl": "/_mock-s3/private/d_$id.webp",
          "thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI",
          "title": "$title",
          "note": "私密备注",
          "ocrText": "蓝白画册 2026",
          "ocrStatus": "done",
          "visibility": "$visibility",
          "publicSynced": ${visibility == "public"},
          "tags": ["极简"],
          "collectionIds": ["c1"],
          "createdAt": 1700000000000,
          "updatedAt": 1700000000000
        }
        """.trimIndent()

    private fun collectionJson(id: String, slug: String, name: String): String =
        """
        {
          "id": "$id",
          "slug": "$slug",
          "name": "$name",
          "description": "",
          "visibility": "public",
          "sortOrder": 0,
          "mediaCount": 2,
          "createdAt": 1700000000000,
          "updatedAt": 1700000000000
        }
        """.trimIndent()
}
