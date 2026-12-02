package app.shizuku.gallery

import android.app.Application
import android.content.Context
import androidx.work.WorkManager
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.queue.AndroidUploadContentResolver
import app.shizuku.gallery.core.queue.ShizukuDatabase
import app.shizuku.gallery.core.queue.UploadContentResolver
import app.shizuku.gallery.core.queue.UploadProcessor
import app.shizuku.gallery.core.queue.UploadQueueRepository

interface ShizukuContainer {
    val configStore: ShizukuConfigStore
    val apiClient: ShizukuApiClient
    val database: ShizukuDatabase
    val contentResolver: UploadContentResolver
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

    override val uploadProcessor: UploadProcessor by lazy {
        UploadProcessor(
            dao = database.pendingUploadDao(),
            apiClient = apiClient,
            contentResolver = contentResolver,
        )
    }

    override val uploadQueueRepository: UploadQueueRepository by lazy {
        UploadQueueRepository(
            dao = database.pendingUploadDao(),
            workManager = WorkManager.getInstance(appContext),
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
