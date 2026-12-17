package app.shizuku.gallery.ui.share

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.graphics.Bitmap
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.ocr.NoOpPendingOcrEngine
import app.shizuku.gallery.core.ocr.OcrResult
import app.shizuku.gallery.core.ocr.OnDeviceOcrEngine
import app.shizuku.gallery.core.queue.PendingUploadDao
import app.shizuku.gallery.core.queue.PendingUploadEntity
import app.shizuku.gallery.core.queue.ShizukuDatabase
import app.shizuku.gallery.core.queue.UploadQueueRepository
import app.shizuku.gallery.core.share.StagedIngestStorage
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlin.coroutines.CoroutineContext
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

private const val SESSION_TEST_AUTHORITY = "com.example.sessiontest.provider"

class SessionTestImageProvider : ContentProvider() {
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
            throw SecurityException("Permission denied for $uri")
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

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class LocalImageIngestSessionTest {
    @Rule
    @JvmField
    val tempFolder = TemporaryFolder()

    private lateinit var context: Context
    private lateinit var stagedDir: File
    private lateinit var sourceDir: File
    private lateinit var server: MockWebServer
    private lateinit var database: ShizukuDatabase
    private lateinit var stagedStorage: StagedIngestStorage
    private lateinit var queueRepository: UploadQueueRepository
    private lateinit var apiClient: ShizukuApiClient
    private lateinit var sessionScope: CoroutineScope

    @Before
    fun setUp() {
        SessionTestImageProvider.reset()
        context = ApplicationProvider.getApplicationContext()
        Robolectric.buildContentProvider(SessionTestImageProvider::class.java).create(SESSION_TEST_AUTHORITY)

        stagedDir = tempFolder.newFolder("staged_ingest")
        sourceDir = tempFolder.newFolder("source_images")

        WorkManagerTestInitHelper.initializeTestWorkManager(
            context,
            Configuration.Builder().setExecutor(SynchronousExecutor()).build(),
        )
        val workManager = WorkManager.getInstance(context)
        database = Room.inMemoryDatabaseBuilder(context, ShizukuDatabase::class.java)
            .allowMainThreadQueries()
            .build()

        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                when {
                    request.method == "GET" && request.path == "/api/v1/collections" ->
                        MockResponse().setResponseCode(200).setBody(
                            """
                            {
                              "items": [
                                {
                                  "id": "c1",
                                  "name": "灵感",
                                  "slug": "inspiration",
                                  "description": "",
                                  "visibility": "private",
                                  "sortOrder": 0,
                                  "mediaCount": 3,
                                  "createdAt": 1700000000000,
                                  "updatedAt": 1700000000000
                                }
                              ]
                            }
                            """.trimIndent(),
                        )

                    request.method == "POST" && request.path == "/api/v1/collections" ->
                        MockResponse().setResponseCode(201).setBody(
                            """
                            {
                              "collection": {
                                "id": "c_new",
                                "name": "插画",
                                "slug": "illustration",
                                "description": "",
                                "visibility": "private",
                                "sortOrder": 1,
                                "mediaCount": 0,
                                "createdAt": 1700000000000,
                                "updatedAt": 1700000000000
                              }
                            }
                            """.trimIndent(),
                        )

                    else -> MockResponse().setResponseCode(404).setBody("""{"error":{"code":"NOT_FOUND","message":"Not found"}}""")
                }
        }
        server.start()
        val baseUrl = server.url("").toString().trimEnd('/')

        apiClient = ShizukuApiClient(
            configProvider = { ShizukuConfig(serverBaseUrl = baseUrl, apiToken = "shz_session_token") },
        )
        stagedStorage = StagedIngestStorage(stagedDir)
        queueRepository = UploadQueueRepository(
            dao = database.pendingUploadDao(),
            workManager = workManager,
            stagedStorage = stagedStorage,
        )
        sessionScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    }

    @After
    fun tearDown() {
        SessionTestImageProvider.reset()
        sessionScope.cancel()
        database.close()
        server.shutdown()
    }

    @Test
    fun stagesImagesRunsOcrPreselectsCollectionsAndSyncsCreatedCollection() {
        val uri = registerPng("sample.png", width = 32, height = 24)
        val synced = mutableListOf<AdminCollectionDto>()
        val session = createSession(
            ocrEngine = object : OnDeviceOcrEngine {
                override suspend fun recognize(file: File, mimeType: String): OcrResult =
                    OcrResult.Completed("蓝白显色")
            },
        )

        val started = session.start(
            LocalIngestStartRequest(
                items = listOf(LocalIngestSourceItem(uri = uri)),
                sourceUrl = "https://gallery.example.com/item/1",
                sourceApp = "clipboard",
                errorStyle = IngestErrorStyle.CLIPBOARD,
                initialCollections = listOf(ShareCollectionOption(id = "c1", name = "灵感")),
                initialSelectedCollectionIds = setOf("c1"),
                onCollectionCreated = { synced.add(it) },
            ),
        )
        assertTrue(started)

        waitUntil {
            val s = session.state.value
            s != null && !s.stagingInProgress && s.ocrBadge == ShareOcrBadgeState.Recognized(4)
        }

        val ready = session.state.value!!
        assertEquals(1, ready.images.size)
        assertTrue(ready.images.single().previewUri.startsWith("file://"))
        assertEquals(32, ready.images.single().width)
        assertEquals(24, ready.images.single().height)
        assertEquals(setOf("c1"), ready.selectedCollectionIds)

        session.createCollection("插画")
        waitUntil {
            val s = session.state.value
            s != null && "c_new" in s.selectedCollectionIds && synced.size == 1
        }
        assertEquals("插画", synced.single().name)
        session.cancelAndCleanup()
    }

    @Test
    fun submitEnqueuesPrivateStagedFileUrisAndSubsequentDismissNeverDeletesCommittedFiles() = runBlocking {
        val uri = registerPng("commit_keep.png", width = 20, height = 16)
        val session = createSession(ocrEngine = NoOpPendingOcrEngine)

        assertTrue(
            session.start(
                LocalIngestStartRequest(
                    items = listOf(LocalIngestSourceItem(uri = uri)),
                    sourceApp = "clipboard",
                    errorStyle = IngestErrorStyle.CLIPBOARD,
                ),
            ),
        )
        waitUntil { session.state.value?.stagingInProgress == false && session.state.value?.ocrBadge == ShareOcrBadgeState.PendingFallback }

        session.toggleVisibility()
        session.updateTags("#蓝白 建筑")
        session.updateSourceUrl("https://gallery.example.com/clip")
        session.updateNote("剪贴板收图")

        val committedCount = AtomicInteger(0)
        val committedLatch = CountDownLatch(1)
        session.submit { count ->
            committedCount.set(count)
            committedLatch.countDown()
        }

        assertTrue("Submit must complete promptly", committedLatch.await(3, TimeUnit.SECONDS))
        assertEquals(1, committedCount.get())
        assertNull(session.state.value)
        assertFalse(session.isActive)

        val queued = queueRepository.observeQueue().first()
        assertEquals(1, queued.size)
        val item = queued.single()
        assertEquals("clipboard", item.sourceApp)
        assertEquals(MediaVisibility.PUBLIC.wireValue, item.visibility)
        assertEquals("pending", item.ocrStatus)
        assertEquals("https://gallery.example.com/clip", item.sourceUrl)
        assertEquals("剪贴板收图", item.note)
        val queuedFile = File(Uri.parse(item.localUri).path!!)
        assertTrue("Queued URI must be file://, got ${item.localUri}", item.localUri!!.startsWith("file://"))
        assertEquals(stagedDir.canonicalFile, queuedFile.parentFile?.canonicalFile)

        assertFalse(session.dismiss())
        session.cancelAndCleanup()
        assertEquals(1, stagedFiles().size)
        assertTrue(queuedFile.exists())
    }

    @Test
    fun dismissDuringInFlightStagingCancelsSubmitAndLeavesZeroOrphanFilesOrQueueRows() = runBlocking {
        val uri = registerPng("slow.png", width = 28, height = 28)
        val entered = CountDownLatch(1)
        val gate = CountDownLatch(1)
        SessionTestImageProvider.onOpenEntered["slow.png"] = entered
        SessionTestImageProvider.openGates["slow.png"] = gate

        val session = createSession(ocrEngine = NoOpPendingOcrEngine)
        assertTrue(
            session.start(
                LocalIngestStartRequest(
                    items = listOf(LocalIngestSourceItem(uri = uri)),
                    sourceApp = "clipboard",
                    errorStyle = IngestErrorStyle.CLIPBOARD,
                ),
            ),
        )
        assertTrue("Staging should reach provider openFile", entered.await(5, TimeUnit.SECONDS))

        val committedCalls = AtomicInteger(0)
        session.submit { committedCalls.incrementAndGet() }

        assertTrue(session.dismiss())
        assertNull(session.state.value)

        gate.countDown()
        Thread.sleep(150)

        assertEquals(0, committedCalls.get())
        assertTrue("Cancelled session must not enqueue into Room", queueRepository.observeQueue().first().isEmpty())
        assertTrue("Cancelled in-flight staging must leave zero orphan files", stagedFiles().isEmpty())
    }

    @Test
    fun repeatedStartWhileActiveIsNoOpUnlessReplaceExistingIsTrue() {
        val firstUri = registerPng("first_item.png", width = 16, height = 16)
        val secondUri = registerPng("second_item.png", width = 48, height = 36)
        val session = createSession(ocrEngine = NoOpPendingOcrEngine)

        assertTrue(session.start(LocalIngestStartRequest(items = listOf(LocalIngestSourceItem(firstUri)))))
        waitUntil { session.state.value?.stagingInProgress == false }
        val firstStaged = stagedFiles().single()

        assertFalse(
            "Repeated start while active must be idempotent no-op",
            session.start(LocalIngestStartRequest(items = listOf(LocalIngestSourceItem(secondUri)))),
        )
        assertEquals(16, session.state.value!!.images.single().width)
        assertEquals(listOf(firstStaged.name), stagedFiles().map { it.name })

        assertTrue(
            session.start(
                request = LocalIngestStartRequest(items = listOf(LocalIngestSourceItem(secondUri))),
                replaceExisting = true,
            ),
        )
        waitUntil {
            val s = session.state.value
            !firstStaged.exists() && s != null && !s.stagingInProgress && s.images.singleOrNull()?.width == 48
        }
        assertEquals(1, stagedFiles().size)
        session.cancelAndCleanup()
        assertTrue(stagedFiles().isEmpty())
    }

    @Test
    fun replacingSlowAttemptPreventsLateOldStagingFromPollutingNewAttempt() {
        val slowUri = registerPng("late_old.png", width = 18, height = 18)
        val fastUri = registerPng("fresh_new.png", width = 60, height = 40)
        val entered = CountDownLatch(1)
        val gate = CountDownLatch(1)
        SessionTestImageProvider.onOpenEntered["late_old.png"] = entered
        SessionTestImageProvider.openGates["late_old.png"] = gate

        val session = createSession(ocrEngine = NoOpPendingOcrEngine)
        assertTrue(session.start(LocalIngestStartRequest(items = listOf(LocalIngestSourceItem(slowUri)))))
        assertTrue(entered.await(5, TimeUnit.SECONDS))

        assertTrue(
            session.start(
                request = LocalIngestStartRequest(items = listOf(LocalIngestSourceItem(fastUri))),
                replaceExisting = true,
            ),
        )
        waitUntil {
            val s = session.state.value
            s != null && !s.stagingInProgress && s.images.singleOrNull()?.width == 60
        }

        gate.countDown()
        Thread.sleep(150)

        val current = session.state.value!!
        assertEquals(1, current.images.size)
        assertEquals(60, current.images.single().width)
        assertEquals(1, stagedFiles().size)
        session.cancelAndCleanup()
        assertTrue(stagedFiles().isEmpty())
    }

    @Test
    fun securityExceptionUsesSourceSpecificChineseGuidance() {
        SessionTestImageProvider.securityDeniedNames.add("denied.png")
        SessionTestImageProvider.mimeByName["denied.png"] = "image/png"
        val deniedUri = Uri.parse("content://$SESSION_TEST_AUTHORITY/denied.png")

        val shareSession = createSession(ocrEngine = NoOpPendingOcrEngine)
        assertTrue(
            shareSession.start(
                LocalIngestStartRequest(
                    items = listOf(LocalIngestSourceItem(deniedUri)),
                    errorStyle = IngestErrorStyle.SYSTEM_SHARE,
                ),
            ),
        )
        waitUntil { shareSession.state.value?.receivedNothing == true }
        assertEquals("读不到这张图，回到原来的 App 再分享一次", shareSession.state.value?.errorMessage)
        shareSession.cancelAndCleanup()

        val clipboardSession = createSession(ocrEngine = NoOpPendingOcrEngine)
        assertTrue(
            clipboardSession.start(
                LocalIngestStartRequest(
                    items = listOf(LocalIngestSourceItem(deniedUri)),
                    errorStyle = IngestErrorStyle.CLIPBOARD,
                ),
            ),
        )
        waitUntil { clipboardSession.state.value?.receivedNothing == true }
        assertEquals("读不到这张图，回到原来的 App 再复制一次", clipboardSession.state.value?.errorMessage)
        clipboardSession.cancelAndCleanup()
    }

    @Test
    fun postEofCancellationBeforeDispatcherResumeLeavesZeroOrphanFiles() {
        val uri = registerPng("post_eof.png", width = 24, height = 24)
        val queuedDispatcher = QueuedTestDispatcher()
        val controlledScope = CoroutineScope(SupervisorJob() + queuedDispatcher)
        val offlineApi = ShizukuApiClient(configProvider = { ShizukuConfig() })
        val session = LocalImageIngestSession(
            applicationContext = context,
            apiClient = offlineApi,
            stagedStorage = stagedStorage,
            ocrEngine = NoOpPendingOcrEngine,
            uploadQueueRepository = queueRepository,
            parentScope = controlledScope,
        )

        try {
            assertTrue(
                session.start(
                    LocalIngestStartRequest(
                        items = listOf(LocalIngestSourceItem(uri = uri)),
                        sourceApp = "clipboard",
                        errorStyle = IngestErrorStyle.CLIPBOARD,
                    ),
                ),
            )
            // Kick off staging into Dispatchers.IO while offline listCollections fails immediately.
            // Only these two may run here: staging can finish on IO and post its resume before a full
            // drain stops, which would run the resume and leave no window to cancel in.
            queuedDispatcher.runQueued()

            // Wait until IO wrote post_eof.png to EOF and posted the withContext resume back to queuedDispatcher.
            waitUntil { stagedFiles().size == 1 && queuedDispatcher.pendingCount() >= 1 }

            // Cancel before the withContext continuation resumes on controlledScope (post-EOF race window).
            assertTrue(session.dismiss())
            assertNull(session.state.value)

            // Resuming the cancelled withContext continuation drops its return value via resumeCancellableWith.
            queuedDispatcher.drainAll()

            assertTrue(
                "Post-EOF cancellation across withContext(Dispatchers.IO) must leave zero orphan files",
                stagedFiles().isEmpty(),
            )
        } finally {
            controlledScope.cancel()
        }
    }

    @Test
    fun cancelDuringCommittingCleansUpWhenEnqueueFailsAndPreservesFilesWhenEnqueueSucceeds() = runBlocking {
        val workManager = WorkManager.getInstance(context)

        // Case A: cancel arrives during COMMITTING, then enqueue throws -> must transition to CANCELLED and delete files.
        val failEntered = CountDownLatch(1)
        val failGate = CountDownLatch(1)
        val failingDao = InterceptingPendingUploadDao(
            delegate = database.pendingUploadDao(),
            onInsertEntered = failEntered,
            insertGate = failGate,
            shouldFail = true,
        )
        val failingRepo = UploadQueueRepository(
            dao = failingDao,
            workManager = workManager,
            stagedStorage = stagedStorage,
        )
        val failingSession = LocalImageIngestSession(
            applicationContext = context,
            apiClient = apiClient,
            stagedStorage = stagedStorage,
            ocrEngine = NoOpPendingOcrEngine,
            uploadQueueRepository = failingRepo,
            parentScope = sessionScope,
        )

        val failUri = registerPng("committing_fail.png", width = 20, height = 20)
        assertTrue(failingSession.start(LocalIngestStartRequest(items = listOf(LocalIngestSourceItem(failUri)))))
        waitUntil { failingSession.state.value?.stagingInProgress == false && stagedFiles().size == 1 }

        val failedCommitCalls = AtomicInteger(0)
        failingSession.submit { failedCommitCalls.incrementAndGet() }
        assertTrue("Submit should enter DAO insertAll inside COMMITTING", failEntered.await(5, TimeUnit.SECONDS))

        assertFalse("Cancel while COMMITTING defers until enqueue settles", failingSession.dismiss())
        failGate.countDown()

        waitUntil { !failingSession.isActive && failingSession.state.value == null && stagedFiles().isEmpty() }
        assertEquals(0, failedCommitCalls.get())
        assertTrue(database.pendingUploadDao().observeAll().first().isEmpty())

        // Case B: cancel arrives during COMMITTING, then enqueue succeeds -> must stay COMMITTED and keep staged file.
        val okEntered = CountDownLatch(1)
        val okGate = CountDownLatch(1)
        val succeedingDao = InterceptingPendingUploadDao(
            delegate = database.pendingUploadDao(),
            onInsertEntered = okEntered,
            insertGate = okGate,
            shouldFail = false,
        )
        val succeedingRepo = UploadQueueRepository(
            dao = succeedingDao,
            workManager = workManager,
            stagedStorage = stagedStorage,
        )
        val succeedingSession = LocalImageIngestSession(
            applicationContext = context,
            apiClient = apiClient,
            stagedStorage = stagedStorage,
            ocrEngine = NoOpPendingOcrEngine,
            uploadQueueRepository = succeedingRepo,
            parentScope = sessionScope,
        )

        val okUri = registerPng("committing_ok.png", width = 22, height = 22)
        assertTrue(succeedingSession.start(LocalIngestStartRequest(items = listOf(LocalIngestSourceItem(okUri)))))
        waitUntil { succeedingSession.state.value?.stagingInProgress == false && stagedFiles().size == 1 }

        val okCommitLatch = CountDownLatch(1)
        succeedingSession.submit { okCommitLatch.countDown() }
        assertTrue(okEntered.await(5, TimeUnit.SECONDS))

        assertFalse(succeedingSession.dismiss())
        okGate.countDown()

        assertTrue("Committed callback must run after enqueue succeeds", okCommitLatch.await(5, TimeUnit.SECONDS))
        assertFalse(succeedingSession.isActive)
        assertEquals(1, database.pendingUploadDao().observeAll().first().size)
        assertEquals("Committed staged file must stay intact", 1, stagedFiles().size)
    }

    private class QueuedTestDispatcher : CoroutineDispatcher() {
        private val tasks = ConcurrentLinkedQueue<Runnable>()

        override fun dispatch(context: CoroutineContext, block: Runnable) {
            tasks.add(block)
        }

        /** Runs what is queued now; whatever is posted meanwhile waits for the next call. */
        fun runQueued() {
            repeat(tasks.size) { tasks.poll()?.run() }
        }

        fun drainAll() {
            while (true) {
                val task = tasks.poll() ?: break
                task.run()
            }
        }

        fun pendingCount(): Int = tasks.size
    }

    private class InterceptingPendingUploadDao(
        private val delegate: PendingUploadDao,
        private val onInsertEntered: CountDownLatch,
        private val insertGate: CountDownLatch,
        private val shouldFail: Boolean,
    ) : PendingUploadDao by delegate {
        override suspend fun insertAll(entities: List<PendingUploadEntity>) {
            onInsertEntered.countDown()
            insertGate.await(10, TimeUnit.SECONDS)
            if (shouldFail) {
                throw IllegalStateException("Simulated Room insert failure")
            }
            delegate.insertAll(entities)
        }
    }

    private fun createSession(ocrEngine: OnDeviceOcrEngine): LocalImageIngestSession =
        LocalImageIngestSession(
            applicationContext = context,
            apiClient = apiClient,
            stagedStorage = stagedStorage,
            ocrEngine = ocrEngine,
            uploadQueueRepository = queueRepository,
            parentScope = sessionScope,
        )

    private fun registerPng(name: String, width: Int, height: Int): Uri {
        val file = File(sourceDir, name)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        FileOutputStream(file).use { out ->
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        }
        bitmap.recycle()
        SessionTestImageProvider.filesByName[name] = file
        SessionTestImageProvider.mimeByName[name] = "image/png"
        return Uri.parse("content://$SESSION_TEST_AUTHORITY/$name")
    }

    private fun stagedFiles(): List<File> =
        stagedDir.listFiles()?.filter { it.isFile }.orEmpty()

    private fun waitUntil(timeoutMs: Long = 5_000L, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (condition()) {
                return
            }
            Thread.sleep(20)
        }
        assertTrue("Condition not met within ${timeoutMs}ms", condition())
    }
}
