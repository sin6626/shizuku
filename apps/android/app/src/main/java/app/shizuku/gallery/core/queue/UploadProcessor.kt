package app.shizuku.gallery.core.queue

import android.util.Log
import app.shizuku.gallery.core.ingest.IngestRequestMapper
import app.shizuku.gallery.core.media.AndroidHeicTranscoder
import app.shizuku.gallery.core.media.ImageTranscoder
import app.shizuku.gallery.core.media.PassThroughImageTranscoder
import app.shizuku.gallery.core.media.TranscodedImage
import app.shizuku.gallery.core.network.RemoteUrlIngestRequest
import app.shizuku.gallery.core.network.Sha256Hasher
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.network.ShizukuApiConstants
import app.shizuku.gallery.core.network.ShizukuApiException
import app.shizuku.gallery.core.network.UploadCompleteRequest
import app.shizuku.gallery.core.network.UploadInitRequest
import app.shizuku.gallery.core.network.UploadInitResponse
import app.shizuku.gallery.core.ocr.NoOpPendingOcrEngine
import app.shizuku.gallery.core.ocr.OcrResult
import app.shizuku.gallery.core.ocr.OnDeviceOcrEngine
import app.shizuku.gallery.core.share.StagedIngestStorage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream

sealed interface UploadStepOutcome {
    data class Succeeded(
        val status: String,
        val remoteMediaId: String,
    ) : UploadStepOutcome

    data class RetryableFailure(
        val code: String,
        val message: String,
    ) : UploadStepOutcome

    data class TerminalFailure(
        val code: String,
        val message: String,
    ) : UploadStepOutcome
}

class UploadProcessor(
    private val dao: PendingUploadDao,
    private val apiClient: ShizukuApiClient,
    private val contentResolver: UploadContentResolver,
    private val imageTranscoder: ImageTranscoder = PassThroughImageTranscoder,
    private val ocrEngine: OnDeviceOcrEngine = NoOpPendingOcrEngine,
    private val stagedStorage: StagedIngestStorage? = null,
    private val tempDirProvider: () -> File = { File(System.getProperty("java.io.tmpdir", "/tmp")) },
    private val nowMs: () -> Long = { System.currentTimeMillis() },
    private val maxAttempts: Int = DEFAULT_MAX_ATTEMPTS,
) {
    suspend fun process(uploadId: String): UploadStepOutcome {
        val entity = dao.getById(uploadId)
            ?: return UploadStepOutcome.TerminalFailure("NOT_FOUND", "队列中找不到任务 $uploadId")

        if (entity.status in UploadQueueStatus.TERMINAL_SUCCESS_STATUSES && entity.remoteMediaId != null) {
            return UploadStepOutcome.Succeeded(entity.status, entity.remoteMediaId)
        }

        val nextAttempt = entity.attemptCount + 1
        dao.updateProgress(
            id = entity.id,
            status = UploadQueueStatus.UPLOADING,
            attemptCount = nextAttempt,
            errorCode = null,
            errorMessage = null,
            updatedAt = nowMs(),
        )

        return try {
            val outcome = when (entity.ingestKind) {
                UploadQueueKind.LOCAL_IMAGE -> processLocalImage(entity)
                UploadQueueKind.REMOTE_URL -> processRemoteUrl(entity)
                else -> throw ShizukuApiException(
                    httpStatus = 400,
                    code = "BAD_REQUEST",
                    message = "不支持的入库类型：${entity.ingestKind}",
                )
            }
            dao.markSuccess(
                id = entity.id,
                status = outcome.status,
                remoteMediaId = outcome.remoteMediaId,
                updatedAt = nowMs(),
            )
            stagedStorage?.deleteIfOwned(entity.localUri)
            outcome
        } catch (cancelled: CancellationException) {
            withContext(NonCancellable) {
                dao.updateProgress(
                    id = entity.id,
                    status = UploadQueueStatus.PENDING,
                    attemptCount = entity.attemptCount,
                    errorCode = null,
                    errorMessage = null,
                    updatedAt = nowMs(),
                )
            }
            throw cancelled
        } catch (err: ShizukuApiException) {
            handleFailure(entity, nextAttempt, err.code, err.message, err.isRetryable)
        } catch (err: Exception) {
            handleFailure(
                entity = entity,
                attemptCount = nextAttempt,
                code = "INTERNAL_ERROR",
                message = err.message ?: "上传任务执行异常",
                retryable = false,
            )
        }
    }

    private suspend fun processLocalImage(entity: PendingUploadEntity): UploadStepOutcome.Succeeded {
        currentCoroutineContext().ensureActive()
        val uri = entity.localUri?.takeIf { it.isNotBlank() }
            ?: throw ShizukuApiException(400, "BAD_REQUEST", "本地图片 URI 缺失")

        val resolved = contentResolver.resolve(uri, entity.mimeType)
        var transcoded: TranscodedImage? = null

        try {
            val effectiveMime: String
            val effectiveStreamOpener: () -> java.io.InputStream
            val effectiveLocalFile: File?

            if (resolved.localFile != null) {
                val result = imageTranscoder.transcodeIfNeeded(
                    sourceFile = resolved.localFile,
                    mimeType = resolved.mimeType,
                    outputDir = tempDirProvider(),
                )
                transcoded = result
                effectiveMime = result.mimeType
                effectiveLocalFile = result.file
                effectiveStreamOpener = { FileInputStream(result.file) }
            } else {
                if (AndroidHeicTranscoder.isHeicOrHeif(resolved.mimeType)) {
                    throw ShizukuApiException(
                        httpStatus = 415,
                        code = "UNSUPPORTED_MEDIA_TYPE",
                        message = "HEIC 图片需先落盘再进行硬件转码",
                    )
                }
                effectiveMime = resolved.mimeType
                effectiveLocalFile = null
                effectiveStreamOpener = resolved.openStream
            }

            if (effectiveMime !in ShizukuApiConstants.ALLOWED_MIME_TYPES) {
                throw ShizukuApiException(
                    httpStatus = 415,
                    code = "UNSUPPORTED_MEDIA_TYPE",
                    message = "不支持的图片格式：$effectiveMime",
                )
            }

            // Run on-device OCR if not already completed; failures degrade to "pending" without blocking
            val (resolvedOcrText, resolvedOcrStatus) = resolveOcrPayload(
                entity = entity,
                localFile = effectiveLocalFile,
                mimeType = effectiveMime,
            )

            val hashed = withContext(Dispatchers.IO) {
                Sha256Hasher.compute(effectiveStreamOpener())
            }
            currentCoroutineContext().ensureActive()

            val collectionIds = IngestRequestMapper.decodeStringList(entity.collectionIdsJson)
            val tags = IngestRequestMapper.decodeStringList(entity.tagsJson)

            val initRequest = UploadInitRequest(
                sha256 = hashed.sha256Hex,
                mimeType = effectiveMime,
                sizeBytes = hashed.sizeBytes,
                collectionIds = collectionIds.takeIf { it.isNotEmpty() },
                tags = tags.takeIf { it.isNotEmpty() },
                visibility = entity.visibility,
                title = entity.title,
                note = entity.note,
                sourceUrl = entity.sourceUrl,
                sourceApp = entity.sourceApp,
                ocrText = resolvedOcrText,
                ocrStatus = resolvedOcrStatus,
            )

            return when (val initRes = apiClient.uploadsInit(initRequest)) {
                is UploadInitResponse.Deduplicated -> UploadStepOutcome.Succeeded(
                    status = UploadQueueStatus.DEDUPLICATED,
                    remoteMediaId = initRes.media.id,
                )

                is UploadInitResponse.Restored -> UploadStepOutcome.Succeeded(
                    status = UploadQueueStatus.RESTORED,
                    remoteMediaId = initRes.media.id,
                )

                is UploadInitResponse.UploadRequired -> {
                    val requiredLength =
                        initRes.requiredHeaders.contentLength.toLongOrNull() ?: hashed.sizeBytes
                    apiClient.putToPresignedUrl(
                        putUrl = initRes.putUrl,
                        contentType = initRes.requiredHeaders.contentType,
                        contentLength = requiredLength,
                        openStream = effectiveStreamOpener,
                    )
                    val completed = apiClient.uploadsComplete(
                        UploadCompleteRequest(
                            uploadId = initRes.uploadId,
                            collectionIds = collectionIds.takeIf { it.isNotEmpty() },
                            tags = tags.takeIf { it.isNotEmpty() },
                            visibility = entity.visibility,
                            title = entity.title,
                            note = entity.note,
                            sourceUrl = entity.sourceUrl,
                            sourceApp = entity.sourceApp,
                            ocrText = resolvedOcrText,
                            ocrStatus = resolvedOcrStatus,
                        ),
                    )
                    UploadStepOutcome.Succeeded(
                        status = UploadQueueStatus.COMPLETED,
                        remoteMediaId = completed.id,
                    )
                }
            }
        } finally {
            if (transcoded != null && transcoded.isTemporaryOutput) {
                transcoded.file.delete()
            }
        }
    }

    private suspend fun resolveOcrPayload(
        entity: PendingUploadEntity,
        localFile: File?,
        mimeType: String,
    ): Pair<String?, String?> {
        if (entity.ocrStatus == "done" || entity.ocrStatus == "skipped") {
            return entity.ocrText to entity.ocrStatus
        }
        if (localFile == null) {
            return entity.ocrText to entity.ocrStatus
        }
        val ocr = ocrEngine.recognize(localFile, mimeType)
        val reason = (ocr as? OcrResult.Pending)?.reason
        if (reason != null) {
            Log.w("ShizukuOcr", "pending: $reason")
        }
        dao.updateOcrReason(entity.id, reason)
        return when (ocr) {
            is OcrResult.Completed -> ocr.text to "done"
            is OcrResult.Pending -> entity.ocrText to "pending"
            OcrResult.Skipped -> "" to "skipped"
        }
    }

    private suspend fun processRemoteUrl(entity: PendingUploadEntity): UploadStepOutcome.Succeeded {
        val targetUrl = entity.remoteUrl?.takeIf { it.isNotBlank() }
            ?: throw ShizukuApiException(400, "BAD_REQUEST", "远程抓取链接缺失")

        val collectionIds = IngestRequestMapper.decodeStringList(entity.collectionIdsJson)
        val tags = IngestRequestMapper.decodeStringList(entity.tagsJson)
        val media = apiClient.ingestRemoteUrl(
            RemoteUrlIngestRequest(
                url = targetUrl,
                collectionIds = collectionIds.takeIf { it.isNotEmpty() },
                tags = tags.takeIf { it.isNotEmpty() },
                visibility = entity.visibility,
                note = entity.note,
            ),
        )
        return UploadStepOutcome.Succeeded(
            status = UploadQueueStatus.COMPLETED,
            remoteMediaId = media.id,
        )
    }

    private suspend fun handleFailure(
        entity: PendingUploadEntity,
        attemptCount: Int,
        code: String,
        message: String,
        retryable: Boolean,
    ): UploadStepOutcome {
        val shouldRetry = retryable && attemptCount < maxAttempts
        dao.updateProgress(
            id = entity.id,
            status = if (shouldRetry) UploadQueueStatus.PENDING else UploadQueueStatus.FAILED,
            attemptCount = attemptCount,
            errorCode = code,
            errorMessage = message,
            updatedAt = nowMs(),
        )
        // Always retain staged_ingest copies across retryable and terminal failures so users can
        // fix config/token/network issues and retry without losing photos. Staged copies are only
        // deleted after successful upload or explicit queue removal.
        return if (shouldRetry) {
            UploadStepOutcome.RetryableFailure(code = code, message = message)
        } else {
            UploadStepOutcome.TerminalFailure(code = code, message = message)
        }
    }

    companion object {
        const val DEFAULT_MAX_ATTEMPTS = 5
    }
}
