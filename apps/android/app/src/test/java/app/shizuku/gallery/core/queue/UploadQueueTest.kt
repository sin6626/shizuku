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
import app.shizuku.gallery.core.network.ShizukuApiClient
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.ByteArrayInputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class UploadQueueTest {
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
                override val configStore: ShizukuConfigStore get() = ShizukuConfigStore(context)
                override val apiClient: ShizukuApiClient get() = this@UploadQueueTest.apiClient
                override val database: ShizukuDatabase get() = this@UploadQueueTest.database
                override val contentResolver: UploadContentResolver get() = fakeResolver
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
}
