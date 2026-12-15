package app.shizuku.gallery.ui.share

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.graphics.Bitmap
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import app.shizuku.gallery.ShizukuApp
import app.shizuku.gallery.ShizukuContainer
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.media.ImageTranscoder
import app.shizuku.gallery.core.media.PassThroughImageTranscoder
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.ocr.OcrResult
import app.shizuku.gallery.core.ocr.OnDeviceOcrEngine
import app.shizuku.gallery.core.queue.AndroidUploadContentResolver
import app.shizuku.gallery.core.queue.ShizukuDatabase
import app.shizuku.gallery.core.queue.UploadContentResolver
import app.shizuku.gallery.core.queue.UploadProcessor
import app.shizuku.gallery.core.queue.UploadQueueRepository
import app.shizuku.gallery.core.share.ClipboardGateway
import app.shizuku.gallery.core.share.ForwardShareManager
import app.shizuku.gallery.core.share.NoOpClipboardGateway
import app.shizuku.gallery.core.share.StagedIngestStorage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap

private const val TEST_SHARE_AUTHORITY = "com.example.sharetest.provider"

class TestShareImageProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun getType(uri: Uri): String? {
        val name = uri.lastPathSegment ?: return null
        return mimeByName[name]
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val name = uri.lastPathSegment ?: throw FileNotFoundException("Missing segment: $uri")
        if (name in securityDeniedNames) {
            throw SecurityException("Permission revoked for $uri")
        }
        val file = filesByName[name] ?: throw FileNotFoundException("No test file for $uri")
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

        fun reset() {
            filesByName.clear()
            mimeByName.clear()
            securityDeniedNames.clear()
        }
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class ShareIngestActivityTest {
    @get:Rule
    val composeRule = createEmptyComposeRule()

    @Rule
    @JvmField
    val tempFolder = TemporaryFolder()

    private lateinit var context: Context
    private lateinit var stagedDir: File
    private lateinit var sourceDir: File
    private lateinit var server: MockWebServer
    private lateinit var database: ShizukuDatabase
    private lateinit var dataStoreScope: CoroutineScope
    private lateinit var queueRepository: UploadQueueRepository
    private val activeControllers = mutableListOf<ActivityController<ShareIngestActivity>>()

    @Before
    fun setUp() {
        TestShareImageProvider.reset()
        context = ApplicationProvider.getApplicationContext()
        Robolectric.buildContentProvider(TestShareImageProvider::class.java).create(TEST_SHARE_AUTHORITY)

        stagedDir = tempFolder.newFolder("staged_ingest")
        sourceDir = tempFolder.newFolder("source_images")
        val forwardDir = tempFolder.newFolder("forward_cache")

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
                MockResponse()
                    .setResponseCode(200)
                    .setBody("""{"items":[]}""")
        }
        server.start()
        val baseUrl = server.url("").toString().trimEnd('/')

        dataStoreScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dsFile = File(tempFolder.newFolder("ds"), "share_ingest_activity_test.preferences_pb")
        val dataStore = PreferenceDataStoreFactory.create(scope = dataStoreScope) { dsFile }
        val configStore = ShizukuConfigStore(dataStore)
        val apiClient = ShizukuApiClient(
            configProvider = { ShizukuConfig(serverBaseUrl = baseUrl, apiToken = "shz_share_test") },
        )
        val stagedStorage = StagedIngestStorage(stagedDir)
        val resolver = AndroidUploadContentResolver(context)
        val ocrEngine = object : OnDeviceOcrEngine {
            override suspend fun recognize(file: File, mimeType: String): OcrResult =
                OcrResult.Completed("示例文字")
        }
        queueRepository = UploadQueueRepository(
            dao = database.pendingUploadDao(),
            workManager = workManager,
            stagedStorage = stagedStorage,
        )
        val processor = UploadProcessor(
            dao = database.pendingUploadDao(),
            apiClient = apiClient,
            contentResolver = resolver,
            imageTranscoder = PassThroughImageTranscoder,
            ocrEngine = ocrEngine,
            stagedStorage = stagedStorage,
        )
        val forwardShareManager = ForwardShareManager(forwardDir)

        ShizukuApp.setTestContainer(
            object : ShizukuContainer {
                override val appContext: Context get() = context
                override val configStore: ShizukuConfigStore get() = configStore
                override val apiClient: ShizukuApiClient get() = apiClient
                override val database: ShizukuDatabase get() = this@ShareIngestActivityTest.database
                override val contentResolver: UploadContentResolver get() = resolver
                override val clipboardGateway: ClipboardGateway get() = NoOpClipboardGateway
                override val stagedStorage: StagedIngestStorage get() = stagedStorage
                override val forwardShareManager: ForwardShareManager get() = forwardShareManager
                override val imageTranscoder: ImageTranscoder get() = PassThroughImageTranscoder
                override val ocrEngine: OnDeviceOcrEngine get() = ocrEngine
                override val uploadProcessor: UploadProcessor get() = processor
                override val uploadQueueRepository: UploadQueueRepository get() = queueRepository
            },
        )
    }

    @After
    fun tearDown() {
        activeControllers.forEach { controller ->
            runCatching { controller.pause().stop().destroy() }
        }
        activeControllers.clear()
        ShizukuApp.setTestContainer(null)
        TestShareImageProvider.reset()
        dataStoreScope.cancel()
        database.close()
        server.shutdown()
    }

    @Test
    fun actionSendWithImageShowsSheetAndStagesIntoPrivateDirectory() {
        val (uri, sourceFile) = registerPng("photo_one.png", width = 24, height = 16)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_TEXT, "参考图 https://gallery.example.com/post/101")
        }

        val controller = launchActivity(intent)
        assertFalse(controller.get().isFinishing)

        composeRule.waitUntil(timeoutMillis = 5_000) {
            ShadowLooper.idleMainLooper()
            stagedFiles().size == 1 && hasNodeWithText("24 × 16")
        }

        composeRule.onNodeWithText("收到 1 张图片").assertIsDisplayed()
        composeRule.onNodeWithText("24 × 16").assertIsDisplayed()
        composeRule.onNodeWithText("https://gallery.example.com/post/101").assertIsDisplayed()
        composeRule.onNodeWithText("存入 Shizuku").assertIsDisplayed()

        val staged = stagedFiles().single()
        assertEquals(sourceFile.length(), staged.length())
    }

    @Test
    fun missingOrUnsafeUrisFinishImmediatelyWithoutStaging() {
        val emptyIntent = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
        }
        val emptyController = launchActivity(emptyIntent)
        ShadowLooper.idleMainLooper()
        assertTrue(emptyController.get().isFinishing)
        assertTrue(stagedFiles().isEmpty())

        val unsafeIntent = Intent(Intent.ACTION_SEND_MULTIPLE).apply {
            type = "image/*"
            putParcelableArrayListExtra(
                Intent.EXTRA_STREAM,
                arrayListOf(
                    Uri.parse("file:///storage/emulated/0/private.png"),
                    Uri.parse("content://${context.packageName}.fileprovider/staged_ingest/self.png"),
                ),
            )
        }
        val unsafeController = launchActivity(unsafeIntent)
        ShadowLooper.idleMainLooper()
        assertTrue(unsafeController.get().isFinishing)
        assertTrue(stagedFiles().isEmpty())
    }

    @Test
    fun destroyingUncommittedActivityClearsStagedFiles() = runBlocking {
        val (uri, _) = registerPng("discard_me.png", width = 32, height = 20)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_STREAM, uri)
        }

        val controller = launchActivity(intent)
        composeRule.waitUntil(timeoutMillis = 5_000) {
            ShadowLooper.idleMainLooper()
            stagedFiles().size == 1 && hasNodeWithText("32 × 20")
        }

        controller.pause().stop().destroy()
        activeControllers.remove(controller)
        ShadowLooper.idleMainLooper()

        assertTrue(
            "Uncommitted staged files must be deleted on destroy",
            stagedFiles().isEmpty(),
        )
        assertTrue(
            "Destroying without submit must not enqueue uploads",
            queueRepository.observeQueue().first().isEmpty(),
        )
    }

    @Test
    fun onNewIntentReplacesImageAndDeletesPreviousStagedFile() {
        val (firstUri, _) = registerPng("first.png", width = 24, height = 16)
        val (secondUri, secondFile) = registerPng("second.png", width = 40, height = 30)

        val firstIntent = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_STREAM, firstUri)
            putExtra(Intent.EXTRA_TEXT, "https://gallery.example.com/post/1")
        }
        val controller = launchActivity(firstIntent)
        composeRule.waitUntil(timeoutMillis = 5_000) {
            ShadowLooper.idleMainLooper()
            stagedFiles().size == 1 && hasNodeWithText("24 × 16")
        }
        val firstStaged = stagedFiles().single()
        assertTrue(firstStaged.exists())

        val secondIntent = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_STREAM, secondUri)
            putExtra(Intent.EXTRA_TEXT, "https://gallery.example.com/post/2")
        }
        controller.newIntent(secondIntent)

        composeRule.waitUntil(timeoutMillis = 5_000) {
            ShadowLooper.idleMainLooper()
            !firstStaged.exists() && stagedFiles().size == 1 && hasNodeWithText("40 × 30")
        }

        val currentStaged = stagedFiles().single()
        assertNotEquals(firstStaged.name, currentStaged.name)
        assertEquals(secondFile.length(), currentStaged.length())
        composeRule.onNodeWithText("40 × 30").assertIsDisplayed()
        composeRule.onNodeWithText("https://gallery.example.com/post/2").assertIsDisplayed()
    }

    private fun launchActivity(intent: Intent): ActivityController<ShareIngestActivity> {
        val controller = Robolectric.buildActivity(ShareIngestActivity::class.java, intent).setup()
        activeControllers.add(controller)
        return controller
    }

    private fun registerPng(name: String, width: Int, height: Int): Pair<Uri, File> {
        val file = File(sourceDir, name)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        FileOutputStream(file).use { out ->
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        }
        bitmap.recycle()
        TestShareImageProvider.filesByName[name] = file
        TestShareImageProvider.mimeByName[name] = "image/png"
        return Uri.parse("content://$TEST_SHARE_AUTHORITY/$name") to file
    }

    private fun stagedFiles(): List<File> =
        stagedDir.listFiles()?.filter { it.isFile }.orEmpty()

    private fun hasNodeWithText(text: String): Boolean =
        runCatching {
            composeRule.onNodeWithText(text).fetchSemanticsNode()
            true
        }.getOrDefault(false)
}
