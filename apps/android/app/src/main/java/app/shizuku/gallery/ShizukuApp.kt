package app.shizuku.gallery

import android.app.Application
import android.content.Context
import androidx.work.WorkManager
import app.shizuku.gallery.core.config.ShizukuConfigStore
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
import app.shizuku.gallery.core.share.StagedIngestStorage
import java.io.File

interface ShizukuContainer {
    val configStore: ShizukuConfigStore
    val apiClient: ShizukuApiClient
    val database: ShizukuDatabase
    val contentResolver: UploadContentResolver
    val stagedStorage: StagedIngestStorage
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

class ShizukuApp : Application() {
    val container: ShizukuContainer by lazy {
        testContainerOverride ?: DefaultShizukuContainer(applicationContext)
    }

    companion object {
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
