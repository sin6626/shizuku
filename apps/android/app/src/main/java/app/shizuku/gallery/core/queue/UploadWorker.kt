package app.shizuku.gallery.core.queue

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkerParameters
import app.shizuku.gallery.ShizukuApp
import java.util.concurrent.TimeUnit

class UploadWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val uploadId = inputData.getString(KEY_UPLOAD_ID)?.takeIf { it.isNotBlank() }
            ?: return Result.failure()

        val processor = ShizukuApp.resolveContainer(applicationContext).uploadProcessor
        return when (processor.process(uploadId)) {
            is UploadStepOutcome.Succeeded -> Result.success()
            is UploadStepOutcome.RetryableFailure -> Result.retry()
            is UploadStepOutcome.TerminalFailure -> Result.failure()
        }
    }

    companion object {
        const val KEY_UPLOAD_ID = "upload_id"
        const val WORK_TAG_UPLOAD = "shizuku_upload"
        private const val INITIAL_BACKOFF_SECONDS = 15L

        fun buildRequest(uploadId: String): OneTimeWorkRequest {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val input = Data.Builder()
                .putString(KEY_UPLOAD_ID, uploadId)
                .build()

            return OneTimeWorkRequestBuilder<UploadWorker>()
                .setInputData(input)
                .setConstraints(constraints)
                .setBackoffCriteria(
                    BackoffPolicy.EXPONENTIAL,
                    INITIAL_BACKOFF_SECONDS,
                    TimeUnit.SECONDS,
                )
                .addTag(WORK_TAG_UPLOAD)
                .addTag("upload_$uploadId")
                .build()
        }
    }
}
