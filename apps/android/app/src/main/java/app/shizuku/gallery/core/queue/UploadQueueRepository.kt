package app.shizuku.gallery.core.queue

import androidx.work.ExistingWorkPolicy
import androidx.work.WorkManager
import app.shizuku.gallery.core.ingest.IngestRequest
import app.shizuku.gallery.core.ingest.IngestRequestMapper
import app.shizuku.gallery.core.share.StagedIngestStorage
import kotlinx.coroutines.flow.Flow

class UploadQueueRepository(
    private val dao: PendingUploadDao,
    private val workManager: WorkManager,
    private val stagedStorage: StagedIngestStorage? = null,
    private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
    fun observeQueue(): Flow<List<PendingUploadEntity>> = dao.observeAll()

    fun observeActiveCount(): Flow<Int> = dao.observeActiveCount()

    suspend fun enqueue(request: IngestRequest): List<PendingUploadEntity> {
        val entities = IngestRequestMapper.toPendingEntities(request = request, nowMs = nowMs())
        dao.insertAll(entities)

        for (entity in entities) {
            val workRequest = UploadWorker.buildRequest(entity.id)
            workManager.enqueueUniqueWork(
                uniqueWorkName(entity.id),
                ExistingWorkPolicy.KEEP,
                workRequest,
            )
        }
        return entities
    }

    suspend fun retry(uploadId: String) {
        val existing = dao.getById(uploadId) ?: return
        dao.updateProgress(
            id = existing.id,
            status = UploadQueueStatus.PENDING,
            attemptCount = 0,
            errorCode = null,
            errorMessage = null,
            updatedAt = nowMs(),
        )
        workManager.enqueueUniqueWork(
            uniqueWorkName(existing.id),
            ExistingWorkPolicy.REPLACE,
            UploadWorker.buildRequest(existing.id),
        )
    }

    suspend fun remove(uploadId: String) {
        val existing = dao.getById(uploadId)
        workManager.cancelUniqueWork(uniqueWorkName(uploadId))
        dao.deleteById(uploadId)
        stagedStorage?.deleteIfOwned(existing?.localUri)
    }

    companion object {
        fun uniqueWorkName(uploadId: String): String = "shizuku_upload_$uploadId"
    }
}
