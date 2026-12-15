package app.shizuku.gallery.ui.share

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.util.Log
import app.shizuku.gallery.core.ingest.IngestRequest
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.network.ShizukuApiException
import app.shizuku.gallery.core.ocr.OcrResult
import app.shizuku.gallery.core.ocr.OnDeviceOcrEngine
import app.shizuku.gallery.core.queue.UploadQueueRepository
import app.shizuku.gallery.core.share.ShareIntentParser
import app.shizuku.gallery.core.share.StagedIngestStorage
import app.shizuku.gallery.core.share.StagedLocalImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class IngestErrorStyle(
    val permissionRevokedMessage: String,
    val genericReadFailureMessage: String,
) {
    SYSTEM_SHARE(
        permissionRevokedMessage = "读不到这张图，回到原来的 App 再分享一次",
        genericReadFailureMessage = "读取分享图片失败",
    ),
    CLIPBOARD(
        permissionRevokedMessage = "读不到这张图，回到原来的 App 再复制一次",
        genericReadFailureMessage = "读取剪贴板图片失败",
    ),
}

data class LocalIngestSourceItem(
    val uri: Uri,
    val fallbackMimeType: String? = null,
    val requireDecodableImage: Boolean = false,
)

data class LocalIngestStartRequest(
    val items: List<LocalIngestSourceItem>,
    val sourceUrl: String? = null,
    val sourceApp: String? = null,
    val errorStyle: IngestErrorStyle = IngestErrorStyle.SYSTEM_SHARE,
    val initialCollections: List<ShareCollectionOption> = emptyList(),
    val initialSelectedCollectionIds: Set<String> = emptySet(),
    val onCollectionCreated: ((AdminCollectionDto) -> Unit)? = null,
    val deferPublishUntilStaged: Boolean = false,
    val onAllItemsFailed: ((String) -> Unit)? = null,
)

class LocalImageIngestSession(
    private val contentResolver: ContentResolver,
    private val apiClient: ShizukuApiClient,
    private val stagedStorage: StagedIngestStorage,
    private val ocrEngine: OnDeviceOcrEngine,
    private val uploadQueueRepository: UploadQueueRepository,
    private val parentScope: CoroutineScope,
) {
    constructor(
        applicationContext: Context,
        apiClient: ShizukuApiClient,
        stagedStorage: StagedIngestStorage,
        ocrEngine: OnDeviceOcrEngine,
        uploadQueueRepository: UploadQueueRepository,
        parentScope: CoroutineScope,
    ) : this(
        contentResolver = applicationContext.applicationContext.contentResolver,
        apiClient = apiClient,
        stagedStorage = stagedStorage,
        ocrEngine = ocrEngine,
        uploadQueueRepository = uploadQueueRepository,
        parentScope = parentScope,
    )

    private val sessionLock = Any()
    private val _state = MutableStateFlow<ShareIngestUiState?>(null)
    val state: StateFlow<ShareIngestUiState?> = _state.asStateFlow()

    private var activeAttempt: Attempt? = null

    val isActive: Boolean
        get() = synchronized(sessionLock) { activeAttempt != null }

    fun start(
        request: LocalIngestStartRequest,
        replaceExisting: Boolean = false,
    ): Boolean {
        if (request.items.isEmpty()) {
            return false
        }

        val previous: Attempt?
        val next: Attempt
        synchronized(sessionLock) {
            if (activeAttempt != null && !replaceExisting) {
                return false
            }
            previous = activeAttempt
            next = Attempt(request)
            activeAttempt = next
            _state.value = if (request.deferPublishUntilStaged) null else next.currentUiState()
        }

        previous?.cancelAndCleanup()
        next.begin()
        return true
    }

    fun toggleVisibility() {
        currentAttempt()?.toggleVisibility()
    }

    fun toggleCollection(collectionId: String) {
        currentAttempt()?.toggleCollection(collectionId)
    }

    fun selectUnorganized() {
        currentAttempt()?.selectUnorganized()
    }

    fun createCollection(name: String) {
        currentAttempt()?.createCollection(name)
    }

    fun updateTags(draft: String) {
        currentAttempt()?.updateTags(draft)
    }

    fun updateSourceUrl(draft: String) {
        currentAttempt()?.updateSourceUrl(draft)
    }

    fun updateNote(draft: String) {
        currentAttempt()?.updateNote(draft)
    }

    fun submit(onCommitted: (Int) -> Unit = {}) {
        currentAttempt()?.submit(onCommitted)
    }

    fun dismiss(): Boolean = currentAttempt()?.cancelAndCleanup() ?: false

    fun cancelAndCleanup() {
        currentAttempt()?.cancelAndCleanup()
    }

    private fun currentAttempt(): Attempt? = synchronized(sessionLock) { activeAttempt }

    private fun publishStateIfCurrent(attempt: Attempt, nextState: ShareIngestUiState) {
        synchronized(sessionLock) {
            if (activeAttempt === attempt) {
                _state.value = nextState
            }
        }
    }

    private fun detachIfCurrent(attempt: Attempt) {
        synchronized(sessionLock) {
            if (activeAttempt === attempt) {
                activeAttempt = null
                _state.value = null
            }
        }
    }

    private enum class AttemptPhase {
        ACTIVE,
        COMMITTING,
        COMMITTED,
        CANCELLED,
    }

    private inner class Attempt(
        private val request: LocalIngestStartRequest,
    ) {
        private val attemptLock = Any()
        private val attemptJob = SupervisorJob(parentScope.coroutineContext[Job])
        private val attemptScope = CoroutineScope(parentScope.coroutineContext + attemptJob)

        private var phase: AttemptPhase = AttemptPhase.ACTIVE
        private var deferredCancelRequested: Boolean = false
        private var isPublished: Boolean = !request.deferPublishUntilStaged
        private var uiState: ShareIngestUiState = ShareIngestUiState(
            images = request.items.mapIndexed { idx, item ->
                ShareImagePreviewItem(
                    id = "share_$idx",
                    previewUri = item.uri.toString(),
                    mimeType = StagedIngestStorage.specificImageMime(item.fallbackMimeType)
                        ?: StagedIngestStorage.guessMimeFromPath(item.uri.lastPathSegment)
                        ?: "image/jpeg",
                )
            },
            ocrBadge = ShareOcrBadgeState.Scanning,
            collections = request.initialCollections,
            selectedCollectionIds = request.initialSelectedCollectionIds,
            sourceUrlDraft = request.sourceUrl.orEmpty(),
            stagingInProgress = true,
        )

        private val stagedImages = mutableListOf<StagedLocalImage>()
        private val ocrResultsByFileUri = linkedMapOf<String, Pair<String?, String?>>()
        private var stagingDeferred: Deferred<List<StagedLocalImage>>? = null
        private var ocrPreviewJob: Job? = null

        fun currentUiState(): ShareIngestUiState = synchronized(attemptLock) { uiState }

        fun begin() {
            attemptScope.launch {
                try {
                    val cols = apiClient.listCollections()
                    updateActiveUiState {
                        it.copy(collections = cols.map { col -> ShareCollectionOption(id = col.id, name = col.name) })
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // Offline or unconfigured token keeps preloaded collections and "未整理" usable.
                }
            }

            stagingDeferred = attemptScope.async {
                val copied = mutableListOf<StagedLocalImage>()
                var firstError: String? = null

                for (item in request.items) {
                    if (!isPhaseActive()) {
                        return@async emptyList()
                    }
                    try {
                        val staged = stagedStorage.stageFromContentResolver(
                            resolver = contentResolver,
                            uri = item.uri,
                            fallbackMimeType = item.fallbackMimeType,
                            requireDecodableImage = item.requireDecodableImage,
                            onStaged = { candidate ->
                                synchronized(attemptLock) {
                                    if (phase == AttemptPhase.ACTIVE) {
                                        stagedImages.add(candidate)
                                        true
                                    } else {
                                        false
                                    }
                                }
                            },
                        )
                        copied.add(staged)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (err: ShizukuApiException) {
                        if (firstError == null) {
                            firstError = err.message
                        }
                    } catch (_: SecurityException) {
                        if (firstError == null) {
                            firstError = request.errorStyle.permissionRevokedMessage
                        }
                    } catch (err: Exception) {
                        if (firstError == null) {
                            firstError = err.message ?: request.errorStyle.genericReadFailureMessage
                        }
                    }
                }

                val allFailedCallback = request.onAllItemsFailed
                if (copied.isEmpty() && allFailedCallback != null) {
                    val leftover: List<StagedLocalImage>
                    val failureMessage: String
                    synchronized(attemptLock) {
                        if (phase != AttemptPhase.ACTIVE) {
                            return@async emptyList()
                        }
                        phase = AttemptPhase.CANCELLED
                        leftover = stagedImages.toList()
                        stagedImages.clear()
                        failureMessage = firstError ?: request.errorStyle.genericReadFailureMessage
                    }
                    withContext(NonCancellable) {
                        for (item in leftover) {
                            stagedStorage.deleteIfOwned(item.fileUri)
                        }
                    }
                    detachIfCurrent(this@Attempt)
                    allFailedCallback(failureMessage)
                    attemptJob.cancel()
                    return@async emptyList()
                }

                val updated = updateActiveUiState(revealIfDeferred = true) { current ->
                    current.copy(
                        images = copied.mapIndexed { idx, item ->
                            ShareImagePreviewItem(
                                id = "staged_$idx",
                                previewUri = item.fileUri,
                                mimeType = item.mimeType,
                                width = item.width,
                                height = item.height,
                                sizeBytes = item.sizeBytes,
                            )
                        },
                        stagingInProgress = false,
                        errorMessage = firstError,
                    )
                }

                if (!updated) {
                    return@async emptyList()
                }

                if (copied.isNotEmpty()) {
                    launchPreviewOcr(copied)
                } else {
                    updateActiveUiState { it.copy(ocrBadge = ShareOcrBadgeState.PendingFallback) }
                }

                copied
            }
        }

        private fun launchPreviewOcr(items: List<StagedLocalImage>) {
            ocrPreviewJob = attemptScope.launch {
                var totalChars = 0
                var anyPending = false
                for (item in items) {
                    if (!isPhaseActive()) {
                        return@launch
                    }
                    when (val result = ocrEngine.recognize(item.stagedFile, item.mimeType)) {
                        is OcrResult.Completed -> {
                            recordOcrResult(item.fileUri, result.text to "done")
                            totalChars += result.charCount
                        }

                        is OcrResult.Pending -> {
                            Log.w("ShizukuOcr", "pending: ${result.reason}")
                            recordOcrResult(item.fileUri, null to "pending")
                            anyPending = true
                        }

                        OcrResult.Skipped -> {
                            recordOcrResult(item.fileUri, "" to "skipped")
                        }
                    }
                }
                updateActiveUiState {
                    it.copy(
                        ocrBadge = if (totalChars > 0) {
                            ShareOcrBadgeState.Recognized(totalChars)
                        } else if (anyPending) {
                            ShareOcrBadgeState.PendingFallback
                        } else {
                            ShareOcrBadgeState.Recognized(0)
                        },
                    )
                }
            }
        }

        fun toggleVisibility() {
            updateActiveUiState { current ->
                val next = if (current.visibility == MediaVisibility.PRIVATE) {
                    MediaVisibility.PUBLIC
                } else {
                    MediaVisibility.PRIVATE
                }
                current.copy(visibility = next)
            }
        }

        fun toggleCollection(collectionId: String) {
            updateActiveUiState { current ->
                val next = current.selectedCollectionIds.toMutableSet()
                if (!next.add(collectionId)) {
                    next.remove(collectionId)
                }
                current.copy(selectedCollectionIds = next)
            }
        }

        fun selectUnorganized() {
            updateActiveUiState { it.copy(selectedCollectionIds = emptySet()) }
        }

        fun createCollection(name: String) {
            if (!isPhaseActive()) {
                return
            }
            attemptScope.launch {
                try {
                    val known = currentUiState().collections.firstOrNull { it.name.equals(name, ignoreCase = true) }
                    val picked = if (known != null) {
                        known
                    } else {
                        val created = apiClient.createCollection(name)
                        request.onCollectionCreated?.invoke(created)
                        ShareCollectionOption(id = created.id, name = created.name)
                    }
                    updateActiveUiState { current ->
                        current.copy(
                            collections = if (current.collections.none { it.id == picked.id }) {
                                current.collections + picked
                            } else {
                                current.collections
                            },
                            selectedCollectionIds = current.selectedCollectionIds + picked.id,
                            errorMessage = null,
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (err: Exception) {
                    updateActiveUiState { it.copy(errorMessage = err.message ?: "新建合集失败") }
                }
            }
        }

        fun updateTags(draft: String) {
            updateActiveUiState { it.copy(tagsDraft = draft) }
        }

        fun updateSourceUrl(draft: String) {
            updateActiveUiState { it.copy(sourceUrlDraft = draft) }
        }

        fun updateNote(draft: String) {
            updateActiveUiState { it.copy(noteDraft = draft) }
        }

        fun submit(onCommitted: (Int) -> Unit) {
            val submittingState = synchronized(attemptLock) {
                if (phase != AttemptPhase.ACTIVE || uiState.submitting || !isPublished) {
                    null
                } else {
                    uiState = uiState.copy(submitting = true, errorMessage = null)
                    uiState
                }
            } ?: return
            publishStateIfCurrent(this, submittingState)

            attemptScope.launch {
                try {
                    val readyItems = stagingDeferred?.await().orEmpty()
                    if (readyItems.isEmpty()) {
                        updateActiveUiState { current ->
                            current.copy(
                                submitting = false,
                                errorMessage = current.errorMessage ?: "没有可存入的有效图片",
                            )
                        }
                        return@launch
                    }

                    val ingestRequest = synchronized(attemptLock) {
                        if (phase != AttemptPhase.ACTIVE) {
                            return@launch
                        }
                        phase = AttemptPhase.COMMITTING
                        val snapshot = uiState
                        IngestRequest.LocalImages(
                            uris = readyItems.map { it.fileUri },
                            sourceUrl = snapshot.sourceUrlDraft.trim().takeIf { it.isNotEmpty() },
                            sourceApp = request.sourceApp,
                            collectionIds = snapshot.selectedCollectionIds.toList(),
                            tags = ShareIntentParser.parseTagDraft(snapshot.tagsDraft),
                            note = snapshot.noteDraft.trim().takeIf { it.isNotEmpty() },
                            visibility = snapshot.visibility,
                            mimeTypesByUri = readyItems.associate { it.fileUri to it.mimeType },
                            ocrByUri = ocrResultsByFileUri.toMap(),
                        )
                    }

                    try {
                        withContext(NonCancellable) {
                            uploadQueueRepository.enqueue(ingestRequest)
                        }
                    } catch (err: Throwable) {
                        val cleanupOnDeferredCancel: List<StagedLocalImage>?
                        val restoredState: ShareIngestUiState?
                        synchronized(attemptLock) {
                            val shouldCancel = phase == AttemptPhase.COMMITTING &&
                                (deferredCancelRequested || !attemptJob.isActive)
                            if (shouldCancel) {
                                phase = AttemptPhase.CANCELLED
                                deferredCancelRequested = false
                                cleanupOnDeferredCancel = stagedImages.toList()
                                stagedImages.clear()
                                restoredState = null
                            } else if (phase == AttemptPhase.COMMITTING || phase == AttemptPhase.ACTIVE) {
                                phase = AttemptPhase.ACTIVE
                                uiState = uiState.copy(
                                    submitting = false,
                                    errorMessage = err.message ?: "加入上传队列失败，请重试",
                                )
                                cleanupOnDeferredCancel = null
                                restoredState = uiState
                            } else {
                                cleanupOnDeferredCancel = null
                                restoredState = null
                            }
                        }
                        if (cleanupOnDeferredCancel != null) {
                            withContext(NonCancellable) {
                                for (item in cleanupOnDeferredCancel) {
                                    stagedStorage.deleteIfOwned(item.fileUri)
                                }
                            }
                            detachIfCurrent(this@Attempt)
                            attemptJob.cancel()
                        } else if (restoredState != null) {
                            publishStateIfCurrent(this@Attempt, restoredState)
                        }
                        if (err is Error) {
                            throw err
                        }
                        return@launch
                    }

                    synchronized(attemptLock) {
                        phase = AttemptPhase.COMMITTED
                        deferredCancelRequested = false
                    }
                    ocrPreviewJob?.cancel()
                    detachIfCurrent(this@Attempt)
                    onCommitted(readyItems.size)
                    attemptJob.cancel()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (err: Exception) {
                    val restoredState = synchronized(attemptLock) {
                        if (phase == AttemptPhase.ACTIVE) {
                            uiState = uiState.copy(
                                submitting = false,
                                errorMessage = err.message ?: "加入上传队列失败，请重试",
                            )
                            uiState
                        } else {
                            null
                        }
                    }
                    if (restoredState != null) {
                        publishStateIfCurrent(this@Attempt, restoredState)
                    }
                }
            }
        }

        fun cancelAndCleanup(): Boolean {
            val toDelete: List<StagedLocalImage>
            synchronized(attemptLock) {
                when (phase) {
                    AttemptPhase.ACTIVE -> {
                        phase = AttemptPhase.CANCELLED
                        toDelete = stagedImages.toList()
                        stagedImages.clear()
                    }

                    AttemptPhase.COMMITTING -> {
                        deferredCancelRequested = true
                        return false
                    }

                    AttemptPhase.COMMITTED, AttemptPhase.CANCELLED -> return false
                }
            }
            attemptJob.cancel()
            for (item in toDelete) {
                stagedStorage.deleteIfOwned(item.fileUri)
            }
            detachIfCurrent(this)
            return true
        }

        private fun isPhaseActive(): Boolean = synchronized(attemptLock) { phase == AttemptPhase.ACTIVE }

        private fun recordOcrResult(fileUri: String, entry: Pair<String?, String?>) {
            synchronized(attemptLock) {
                if (phase == AttemptPhase.ACTIVE) {
                    ocrResultsByFileUri[fileUri] = entry
                }
            }
        }

        private fun updateActiveUiState(
            revealIfDeferred: Boolean = false,
            transform: (ShareIngestUiState) -> ShareIngestUiState,
        ): Boolean {
            val stateToPublish: ShareIngestUiState?
            synchronized(attemptLock) {
                if (phase != AttemptPhase.ACTIVE) {
                    return false
                }
                uiState = transform(uiState)
                if (revealIfDeferred) {
                    isPublished = true
                }
                stateToPublish = if (isPublished) uiState else null
            }
            if (stateToPublish != null) {
                publishStateIfCurrent(this, stateToPublish)
            }
            return true
        }
    }
}
