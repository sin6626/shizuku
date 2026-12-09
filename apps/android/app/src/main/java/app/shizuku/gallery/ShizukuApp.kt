package app.shizuku.gallery

import android.app.Application
import android.content.Context
import androidx.work.WorkManager
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.config.applyApplicationNightMode
import app.shizuku.gallery.core.media.AndroidHeicTranscoder
import app.shizuku.gallery.core.media.ImageTranscoder
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.ocr.MlKitChineseOcrEngine
import app.shizuku.gallery.core.ocr.OnDeviceOcrEngine
import app.shizuku.gallery.core.queue.AndroidUploadContentResolver
import app.shizuku.gallery.core.queue.ShizukuDatabase
import app.shizuku.gallery.core.queue.UploadContentResolver
import app.shizuku.gallery.core.queue.UploadProcessor
import app.shizuku.gallery.core.queue.UploadQueueRepository
import app.shizuku.gallery.core.share.ForwardShareManager
import app.shizuku.gallery.core.share.StagedIngestStorage
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.disk.DiskCache
import coil3.disk.directory
import coil3.gif.AnimatedImageDecoder
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File

interface ShizukuContainer {
    val configStore: ShizukuConfigStore
    val apiClient: ShizukuApiClient
    val database: ShizukuDatabase
    val contentResolver: UploadContentResolver
    val stagedStorage: StagedIngestStorage
    val forwardShareManager: ForwardShareManager
    val imageTranscoder: ImageTranscoder
    val ocrEngine: OnDeviceOcrEngine
    val uploadProcessor: UploadProcessor
    val uploadQueueRepository: UploadQueueRepository
}

class DefaultShizukuContainer(
    private val appContext: Context,
) : ShizukuContainer {
    override val configStore: ShizukuConfigStore by lazy {
        ShizukuConfigStore(appContext)
    }

    override val apiClient: ShizukuApiClient by lazy {
        ShizukuApiClient(configProvider = { configStore.currentConfig() })
    }

    override val database: ShizukuDatabase by lazy {
        ShizukuDatabase.create(appContext)
    }

    override val contentResolver: UploadContentResolver by lazy {
        AndroidUploadContentResolver(appContext)
    }

    override val stagedStorage: StagedIngestStorage by lazy {
        StagedIngestStorage(appContext)
    }

    override val forwardShareManager: ForwardShareManager by lazy {
        ForwardShareManager(appContext)
    }

    override val imageTranscoder: ImageTranscoder by lazy {
        AndroidHeicTranscoder()
    }

    override val ocrEngine: OnDeviceOcrEngine by lazy {
        MlKitChineseOcrEngine(appContext)
    }

    override val uploadProcessor: UploadProcessor by lazy {
        UploadProcessor(
            dao = database.pendingUploadDao(),
            apiClient = apiClient,
            contentResolver = contentResolver,
            imageTranscoder = imageTranscoder,
            ocrEngine = ocrEngine,
            stagedStorage = stagedStorage,
            tempDirProvider = { File(appContext.cacheDir, "transcode_tmp") },
        )
    }

    override val uploadQueueRepository: UploadQueueRepository by lazy {
        UploadQueueRepository(
            dao = database.pendingUploadDao(),
            workManager = WorkManager.getInstance(appContext),
            stagedStorage = stagedStorage,
        )
    }
}

class ShizukuApp : Application(), SingletonImageLoader.Factory {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    val container: ShizukuContainer by lazy {
        testContainerOverride ?: DefaultShizukuContainer(applicationContext)
    }

    override fun onCreate() {
        super.onCreate()
        // Brings the system up to date with a choice made before it knew about it (an update from 0.1.2, say).
        applyApplicationNightMode(this, ShizukuConfigStore.peekBootThemeMode(this))
        // Opportunistically sweep expired forward-share temp files at startup without blocking UI
        appScope.launch {
            runCatching { container.forwardShareManager.cleanupExpired() }
        }
    }

    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context)
            .crossfade(false)
            .diskCache {
                DiskCache.Builder()
                    .directory(File(context.cacheDir, "pictures"))
                    .maxSizeBytes(PICTURE_CACHE_BYTES)
                    .build()
            }
            .components {
                add(OkHttpNetworkFetcherFactory(callFactory = { container.apiClient.httpClient }))
                add(AnimatedImageDecoder.Factory())
            }
            .build()

    companion object {
        private const val PICTURE_CACHE_BYTES = 256L * 1024 * 1024

        @Volatile
        private var testContainerOverride: ShizukuContainer? = null

        fun setTestContainer(container: ShizukuContainer?) {
            testContainerOverride = container
        }

        fun resolveContainer(context: Context): ShizukuContainer {
            testContainerOverride?.let { return it }
            val app = context.applicationContext as? ShizukuApp
            return app?.container ?: DefaultShizukuContainer(context.applicationContext)
        }
    }
}
