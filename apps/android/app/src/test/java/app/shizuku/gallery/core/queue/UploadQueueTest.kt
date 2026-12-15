package app.shizuku.gallery.core.queue

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.ListenableWorker
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.TestListenableWorkerBuilder
import androidx.work.testing.WorkManagerTestInitHelper
import app.shizuku.gallery.ShizukuApp
import app.shizuku.gallery.ShizukuContainer
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.ingest.IngestRequest
import app.shizuku.gallery.core.media.ImageTranscoder
import app.shizuku.gallery.core.media.PassThroughImageTranscoder
import app.shizuku.gallery.core.media.TranscodedImage
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.ocr.NoOpPendingOcrEngine
import app.shizuku.gallery.core.ocr.OcrResult
import app.shizuku.gallery.core.ocr.OnDeviceOcrEngine
import app.shizuku.gallery.core.share.ClipboardGateway
import app.shizuku.gallery.core.share.ForwardShareManager
import app.shizuku.gallery.core.share.NoOpClipboardGateway
import app.shizuku.gallery.core.share.StagedIngestStorage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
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
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class UploadQueueTest {
    @Rule
    @JvmField
    val tempFolder = TemporaryFolder()

    private lateinit var context: Context
    private lateinit var database: ShizukuDatabase
    private lateinit var server: MockWebServer
    private lateinit var apiClient: ShizukuApiClient
    private lateinit var workManager: WorkManager

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        val wmConfig = Configuration.Builder()
            .setExecutor(SynchronousExecutor())
            .build()
        WorkManagerTestInitHelper.initializeTestWorkManager(context, wmConfig)
        workManager = WorkManager.getInstance(context)

        database = Room.inMemoryDatabaseBuilder(context, ShizukuDatabase::class.java)
            .allowMainThreadQueries()
            .build()

        server = MockWebServer()
        server.start()
        val baseUrl = server.url("").toString().trimEnd('/')
        apiClient = ShizukuApiClient(
            configProvider = { ShizukuConfig(serverBaseUrl = baseUrl, apiToken = "shz_queue_token") },
        )
    }

    @After
    fun tearDown() {
        ShizukuApp.setTestContainer(null)
        database.close()
        server.shutdown()
    }

    @Test
    fun enqueuePersistsToRoomSchedulesWorkManagerAndHandlesRetryToSuccess() = runTest {
        val sampleBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 1, 2, 3, 4)
        val fakeResolver = object : UploadContentResolver {
            override fun resolve(uriString: String, fallbackMimeType: String?): ResolvedUploadContent =
                ResolvedUploadContent(
                    mimeType = "image/png",
                    openStream = { ByteArrayInputStream(sampleBytes) },
                )
        }

        val dao = database.pendingUploadDao()
        val processor = UploadProcessor(
            dao = dao,
            apiClient = apiClient,
            contentResolver = fakeResolver,
        )
        val repository = UploadQueueRepository(dao = dao, workManager = workManager)

        ShizukuApp.setTestContainer(
            object : ShizukuContainer {
                override val appContext: Context get() = context
                override val configStore: ShizukuConfigStore get() = ShizukuConfigStore(context)
                override val apiClient: ShizukuApiClient get() = this@UploadQueueTest.apiClient
                override val database: ShizukuDatabase get() = this@UploadQueueTest.database
                override val contentResolver: UploadContentResolver get() = fakeResolver
                override val clipboardGateway: ClipboardGateway get() = NoOpClipboardGateway
                override val stagedStorage: StagedIngestStorage get() = StagedIngestStorage(context)
                override val forwardShareManager: ForwardShareManager get() = ForwardShareManager(context)
                override val imageTranscoder: ImageTranscoder get() = PassThroughImageTranscoder
                override val ocrEngine: OnDeviceOcrEngine get() = NoOpPendingOcrEngine
                override val uploadProcessor: UploadProcessor get() = processor
                override val uploadQueueRepository: UploadQueueRepository get() = repository
            },
        )

        val enqueued = repository.enqueue(
            IngestRequest.LocalImages(
                uris = listOf("content://test/sample.png"),
                tags = listOf("offline-queue"),
            ),
        )
        assertEquals(1, enqueued.size)
        val itemId = enqueued.first().id
        assertEquals(1, repository.observeActiveCount().first())

        val workInfos = workManager.getWorkInfosForUniqueWork(
            UploadQueueRepository.uniqueWorkName(itemId),
        ).get()
        assertEquals(1, workInfos.size)
        assertEquals(WorkInfo.State.ENQUEUED, workInfos.first().state)

        // First attempt hits transient 503 -> worker requests backoff retry & Room stays pending
        server.enqueue(
            MockResponse()
                .setResponseCode(503)
                .setBody("""{"error":{"code":"INTERNAL_ERROR","message":"Temporary outage"}}"""),
        )
        val retryWorker = TestListenableWorkerBuilder<UploadWorker>(context)
            .setInputData(androidx.work.workDataOf(UploadWorker.KEY_UPLOAD_ID to itemId))
            .build()
        val firstResult = retryWorker.doWork()
        assertEquals(ListenableWorker.Result.retry(), firstResult)

        val afterRetry = dao.getById(itemId)!!
        assertEquals(UploadQueueStatus.PENDING, afterRetry.status)
        assertEquals(1, afterRetry.attemptCount)

        // Second attempt completes via init -> presigned PUT -> complete
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "status": "upload_required",
                      "uploadId": "01JUPQUEUE00000000000001",
                      "putUrl": "/_mock-s3/private/staging/01JUPQUEUE00000000000001",
                      "expiresAt": 1900000000000,
                      "requiredHeaders": {
                        "content-type": "image/png",
                        "content-length": "${sampleBytes.size}"
                      }
                    }
                    """.trimIndent(),
                ),
        )
        server.enqueue(MockResponse().setResponseCode(200))
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody(
                    """
                    {
                      "media": {
                        "id": "01JMEDIAQUEUE00000000001",
                        "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                        "mediaType": "image",
                        "mimeType": "image/png",
                        "sizeBytes": ${sampleBytes.size},
                        "width": 64,
                        "height": 64,
                        "thumbUrl": "https://cdn.example.com/t.webp",
                        "displayUrl": "https://cdn.example.com/d.webp",
                        "thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI",
                        "visibility": "private",
                        "publicSynced": false,
                        "tags": ["offline-queue"],
                        "collectionIds": [],
                        "createdAt": 1700000000000,
                        "updatedAt": 1700000000000
                      }
                    }
                    """.trimIndent(),
                ),
        )

        val successWorker = TestListenableWorkerBuilder<UploadWorker>(context)
            .setInputData(androidx.work.workDataOf(UploadWorker.KEY_UPLOAD_ID to itemId))
            .build()
        val secondResult = successWorker.doWork()
        assertEquals(ListenableWorker.Result.success(), secondResult)

        val completed = dao.getById(itemId)!!
        assertEquals(UploadQueueStatus.COMPLETED, completed.status)
        assertEquals("01JMEDIAQUEUE00000000001", completed.remoteMediaId)
        assertEquals(0, repository.observeActiveCount().first())
        assertTrue(completed.lastErrorCode == null)
    }

    @Test
    fun cancellingInFlightUploadAbortsHttpCallResetsRowToPendingAndRethrowsCancellation() = runBlocking {
        val sampleBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 9, 8, 7, 6)
        val fakeResolver = object : UploadContentResolver {
            override fun resolve(uriString: String, fallbackMimeType: String?): ResolvedUploadContent =
                ResolvedUploadContent(
                    mimeType = "image/png",
                    openStream = { ByteArrayInputStream(sampleBytes) },
                )
        }

        val dao = database.pendingUploadDao()
        val repository = UploadQueueRepository(dao = dao, workManager = workManager)
        val processor = UploadProcessor(
            dao = dao,
            apiClient = apiClient,
            contentResolver = fakeResolver,
        )

        val enqueued = repository.enqueue(
            IngestRequest.LocalImages(uris = listOf("content://test/cancel-case.png")),
        )
        val itemId = enqueued.first().id

        val requestArrived = CountDownLatch(1)
        val releaseServer = CountDownLatch(1)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requestArrived.countDown()
                releaseServer.await(15, TimeUnit.SECONDS)
                return MockResponse().setResponseCode(200).setBody("{}")
            }
        }

        val sawCancellation = AtomicBoolean(false)
        val returnedNormally = AtomicBoolean(false)

        try {
            val uploadJob = launch(Dispatchers.Default) {
                try {
                    processor.process(itemId)
                    returnedNormally.set(true)
                } catch (cancelled: CancellationException) {
                    sawCancellation.set(true)
                    throw cancelled
                }
            }

            assertTrue(
                "Expected /api/v1/uploads/init request to reach MockWebServer",
                requestArrived.await(5, TimeUnit.SECONDS),
            )
            assertEquals(UploadQueueStatus.UPLOADING, dao.getById(itemId)?.status)

            val cancelStartNanos = System.nanoTime()
            withTimeout(5_000) {
                uploadJob.cancelAndJoin()
            }
            val cancelElapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - cancelStartNanos)

            assertTrue("CancellationException must be rethrown rather than swallowed", sawCancellation.get())
            assertTrue("Upload must not return a normal outcome after cancellation", !returnedNormally.get())
            assertTrue("OkHttp call.cancel() must abort quickly (took ${cancelElapsedMs}ms)", cancelElapsedMs < 3_000L)

            val rowAfterCancel = dao.getById(itemId)!!
            assertEquals(UploadQueueStatus.PENDING, rowAfterCancel.status)
            assertEquals(0, rowAfterCancel.attemptCount)
            assertNull(rowAfterCancel.lastErrorCode)
            assertNull(rowAfterCancel.lastErrorMessage)
        } finally {
            releaseServer.countDown()
        }
    }

    @Test
    fun heicTranscodeAndOcrDonePipelineUploadsWebpAndCleansUpStagedCopy() = runTest {
        val stagedDir = tempFolder.newFolder("staged_ingest")
        val transcodeDir = tempFolder.newFolder("transcoded_tmp")
        val storage = StagedIngestStorage(stagedDir)
        val heicBytes = "fake-heic-payload-bytes".toByteArray()
        val webpBytes = byteArrayOf(0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50)
        val staged = storage.stageFromStream("image/heic") { ByteArrayInputStream(heicBytes) }
        assertTrue(staged.stagedFile.exists())

        var createdTranscodedFile: File? = null
        val fakeTranscoder = object : ImageTranscoder {
            override suspend fun transcodeIfNeeded(
                sourceFile: File,
                mimeType: String,
                outputDir: File,
            ): TranscodedImage {
                assertEquals("image/heic", mimeType)
                val out = File(outputDir, "converted.webp").apply { writeBytes(webpBytes) }
                createdTranscodedFile = out
                return TranscodedImage(
                    file = out,
                    mimeType = "image/webp",
                    isTemporaryOutput = true,
                )
            }
        }
        val fakeOcr = object : OnDeviceOcrEngine {
            override suspend fun recognize(file: File, mimeType: String): OcrResult {
                assertEquals("image/webp", mimeType)
                return OcrResult.Completed("蓝白发票 2026")
            }
        }

        val dao = database.pendingUploadDao()
        val repository = UploadQueueRepository(
            dao = dao,
            workManager = workManager,
            stagedStorage = storage,
        )
        val processor = UploadProcessor(
            dao = dao,
            apiClient = apiClient,
            contentResolver = AndroidUploadContentResolver(context),
            imageTranscoder = fakeTranscoder,
            ocrEngine = fakeOcr,
            stagedStorage = storage,
            tempDirProvider = { transcodeDir },
        )

        val enqueued = repository.enqueue(
            IngestRequest.LocalImages(
                uris = listOf(staged.fileUri),
                mimeTypesByUri = mapOf(staged.fileUri to "image/heic"),
                tags = listOf("heic", "ocr"),
            ),
        )
        val itemId = enqueued.first().id

        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "status": "upload_required",
                      "uploadId": "01JUPHEIC000000000000001",
                      "putUrl": "/_mock-s3/private/staging/01JUPHEIC000000000000001",
                      "expiresAt": 1900000000000,
                      "requiredHeaders": {
                        "content-type": "image/webp",
                        "content-length": "${webpBytes.size}"
                      }
                    }
                    """.trimIndent(),
                ),
        )
        server.enqueue(MockResponse().setResponseCode(200))
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody(
                    """
                    {
                      "media": {
                        "id": "01JMEDIAHEIC000000000001",
                        "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                        "mediaType": "image",
                        "mimeType": "image/webp",
                        "sizeBytes": ${webpBytes.size},
                        "width": 1200,
                        "height": 1600,
                        "thumbUrl": "https://cdn.example.com/t.webp",
                        "displayUrl": "https://cdn.example.com/d.webp",
                        "thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI",
                        "visibility": "private",
                        "publicSynced": false,
                        "tags": ["heic", "ocr"],
                        "collectionIds": [],
                        "createdAt": 1700000000000,
                        "updatedAt": 1700000000000
                      }
                    }
                    """.trimIndent(),
                ),
        )

        val outcome = processor.process(itemId)
        assertTrue(outcome is UploadStepOutcome.Succeeded)
        val succeeded = outcome as UploadStepOutcome.Succeeded
        assertEquals(UploadQueueStatus.COMPLETED, succeeded.status)
        assertEquals("01JMEDIAHEIC000000000001", succeeded.remoteMediaId)

        val initBody = server.takeRequest().body.readUtf8()
        assertTrue("Expected image/webp in init body: $initBody", initBody.contains("\"mimeType\":\"image/webp\""))
        assertTrue("Expected OCR text in init body: $initBody", initBody.contains("\"ocrText\":\"蓝白发票 2026\""))
        assertTrue("Expected ocrStatus=done in init body: $initBody", initBody.contains("\"ocrStatus\":\"done\""))

        val putReq = server.takeRequest()
        assertEquals("PUT", putReq.method)
        assertEquals(webpBytes.size.toLong(), putReq.bodySize)

        val completeBody = server.takeRequest().body.readUtf8()
        assertTrue("Expected OCR text in complete body: $completeBody", completeBody.contains("\"ocrText\":\"蓝白发票 2026\""))
        assertTrue("Expected ocrStatus=done in complete body: $completeBody", completeBody.contains("\"ocrStatus\":\"done\""))

        assertFalse("Temporary transcoded WebP must be deleted", createdTranscodedFile!!.exists())
        assertFalse("Owned staged HEIC copy must be cleaned up on completion", staged.stagedFile.exists())
        assertEquals(UploadQueueStatus.COMPLETED, dao.getById(itemId)?.status)
    }

    @Test
    fun ocrPendingFallbackDoesNotBlockUploadAndSendsPendingStatus() = runTest {
        val stagedDir = tempFolder.newFolder("staged_ocr_pending")
        val storage = StagedIngestStorage(stagedDir)
        val pngBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
        val staged = storage.stageFromStream("image/png") { ByteArrayInputStream(pngBytes) }

        val pendingOcr = object : OnDeviceOcrEngine {
            override suspend fun recognize(file: File, mimeType: String): OcrResult =
                OcrResult.Pending("module_not_ready")
        }

        val dao = database.pendingUploadDao()
        val repository = UploadQueueRepository(
            dao = dao,
            workManager = workManager,
            stagedStorage = storage,
        )
        val processor = UploadProcessor(
            dao = dao,
            apiClient = apiClient,
            contentResolver = AndroidUploadContentResolver(context),
            imageTranscoder = PassThroughImageTranscoder,
            ocrEngine = pendingOcr,
            stagedStorage = storage,
        )

        val enqueued = repository.enqueue(
            IngestRequest.LocalImages(
                uris = listOf(staged.fileUri),
                mimeTypesByUri = mapOf(staged.fileUri to "image/png"),
            ),
        )
        val itemId = enqueued.first().id

        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "status": "deduplicated",
                      "media": {
                        "id": "01JMEDIAOCR0000000000001",
                        "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                        "mediaType": "image",
                        "mimeType": "image/png",
                        "sizeBytes": ${pngBytes.size},
                        "width": 64,
                        "height": 64,
                        "thumbUrl": "https://cdn.example.com/t.webp",
                        "displayUrl": "https://cdn.example.com/d.webp",
                        "thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI",
                        "visibility": "private",
                        "publicSynced": false,
                        "tags": [],
                        "collectionIds": [],
                        "createdAt": 1700000000000,
                        "updatedAt": 1700000000000
                      }
                    }
                    """.trimIndent(),
                ),
        )

        val outcome = processor.process(itemId)
        assertTrue(outcome is UploadStepOutcome.Succeeded)
        assertEquals(UploadQueueStatus.DEDUPLICATED, (outcome as UploadStepOutcome.Succeeded).status)

        val initBody = server.takeRequest().body.readUtf8()
        assertTrue("Expected ocrStatus=pending in init body: $initBody", initBody.contains("\"ocrStatus\":\"pending\""))
        assertEquals("module_not_ready", dao.getById(itemId)?.ocrReason)
        assertFalse("Owned staged copy must be cleaned up on deduplicated completion", staged.stagedFile.exists())
    }

    @Test
    fun terminalAuthFailurePreservesStagedCopyAndSubsequentRetrySucceedsAndCleansUp() = runTest {
        val stagedDir = tempFolder.newFolder("staged_auth_retry")
        val storage = StagedIngestStorage(stagedDir)
        val imageBytes = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 1, 2, 3, 4)
        val staged = storage.stageFromStream("image/jpeg") { ByteArrayInputStream(imageBytes) }
        assertTrue(staged.stagedFile.exists())

        var currentToken = "shz_invalid_token"
        val baseUrl = server.url("").toString().trimEnd('/')
        val dynamicApiClient = ShizukuApiClient(
            configProvider = { ShizukuConfig(serverBaseUrl = baseUrl, apiToken = currentToken) },
        )

        val dao = database.pendingUploadDao()
        val repository = UploadQueueRepository(
            dao = dao,
            workManager = workManager,
            stagedStorage = storage,
        )
        val processor = UploadProcessor(
            dao = dao,
            apiClient = dynamicApiClient,
            contentResolver = AndroidUploadContentResolver(context),
            imageTranscoder = PassThroughImageTranscoder,
            ocrEngine = NoOpPendingOcrEngine,
            stagedStorage = storage,
        )

        val enqueued = repository.enqueue(
            IngestRequest.LocalImages(
                uris = listOf(staged.fileUri),
                mimeTypesByUri = mapOf(staged.fileUri to "image/jpeg"),
                tags = listOf("retry-after-401"),
            ),
        )
        val itemId = enqueued.first().id

        // 1. First attempt fails terminally with 401 -> Room becomes FAILED, staged file MUST stay intact
        server.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setBody("""{"error":{"code":"UNAUTHORIZED","message":"Invalid API token"}}"""),
        )
        val firstOutcome = processor.process(itemId)
        assertTrue(firstOutcome is UploadStepOutcome.TerminalFailure)
        assertEquals("UNAUTHORIZED", (firstOutcome as UploadStepOutcome.TerminalFailure).code)
        assertEquals(UploadQueueStatus.FAILED, dao.getById(itemId)?.status)
        assertTrue(
            "Staged copy must remain on disk after terminal failure so user retry does not lose the image",
            staged.stagedFile.exists(),
        )
        assertEquals("Bearer shz_invalid_token", server.takeRequest().getHeader("Authorization"))

        // 2. User fixes token and taps retry() -> Room resets to PENDING, retry succeeds and deletes staged copy
        currentToken = "shz_valid_token"
        repository.retry(itemId)
        val resetRow = dao.getById(itemId)!!
        assertEquals(UploadQueueStatus.PENDING, resetRow.status)
        assertEquals(0, resetRow.attemptCount)
        assertTrue(staged.stagedFile.exists())

        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "status": "upload_required",
                      "uploadId": "01JUPRETRY40100000000001",
                      "putUrl": "/_mock-s3/private/staging/01JUPRETRY40100000000001",
                      "expiresAt": 1900000000000,
                      "requiredHeaders": {
                        "content-type": "image/jpeg",
                        "content-length": "${imageBytes.size}"
                      }
                    }
                    """.trimIndent(),
                ),
        )
        server.enqueue(MockResponse().setResponseCode(200))
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody(
                    """
                    {
                      "media": {
                        "id": "01JMEDIARETRY40100000001",
                        "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                        "mediaType": "image",
                        "mimeType": "image/jpeg",
                        "sizeBytes": ${imageBytes.size},
                        "width": 64,
                        "height": 64,
                        "thumbUrl": "https://cdn.example.com/t.webp",
                        "displayUrl": "https://cdn.example.com/d.webp",
                        "thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI",
                        "visibility": "private",
                        "publicSynced": false,
                        "tags": ["retry-after-401"],
                        "collectionIds": [],
                        "createdAt": 1700000000000,
                        "updatedAt": 1700000000000
                      }
                    }
                    """.trimIndent(),
                ),
        )

        val retryOutcome = processor.process(itemId)
        assertTrue(retryOutcome is UploadStepOutcome.Succeeded)
        assertEquals(UploadQueueStatus.COMPLETED, (retryOutcome as UploadStepOutcome.Succeeded).status)
        assertEquals("01JMEDIARETRY40100000001", retryOutcome.remoteMediaId)
        assertEquals(UploadQueueStatus.COMPLETED, dao.getById(itemId)?.status)
        assertEquals("Bearer shz_valid_token", server.takeRequest().getHeader("Authorization"))
        assertEquals("PUT", server.takeRequest().method)
        assertEquals("POST", server.takeRequest().method)
        assertFalse(
            "Owned staged copy must be deleted once retry upload succeeds",
            staged.stagedFile.exists(),
        )
    }
}
