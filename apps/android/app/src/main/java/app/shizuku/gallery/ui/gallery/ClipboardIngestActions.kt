package app.shizuku.gallery.ui.gallery

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.ingest.IngestRequest
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.ocr.OnDeviceOcrEngine
import app.shizuku.gallery.core.queue.UploadQueueRepository
import app.shizuku.gallery.core.share.ClipboardGateway
import app.shizuku.gallery.core.share.ClipboardImageParser
import app.shizuku.gallery.core.share.ClipboardMetadata
import app.shizuku.gallery.core.share.ClipboardParseResult
import app.shizuku.gallery.core.share.ClipboardSnapshotSignature
import app.shizuku.gallery.core.share.ShareIntentParser
import app.shizuku.gallery.core.share.StagedIngestStorage
import app.shizuku.gallery.core.share.StagedLocalImage
import app.shizuku.gallery.ui.share.IngestErrorStyle
import app.shizuku.gallery.ui.share.LocalImageIngestSession
import app.shizuku.gallery.ui.share.LocalIngestStartRequest
import app.shizuku.gallery.ui.share.ShareCollectionOption
import app.shizuku.gallery.ui.share.ShareIngestUiState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Coordinates main-shell local image ingest: photo-picker uploads, Android 10+/12+ metadata-only
 * clipboard preflight, manual paste, and the shared [LocalImageIngestSession].
 */
class ClipboardIngestActions internal constructor(
    private val contentResolver: ContentResolver,
    private val clipboardGateway: ClipboardGateway,
    private val configStore: ShizukuConfigStore,
    apiClient: ShizukuApiClient,
    private val stagedStorage: StagedIngestStorage,
    ocrEngine: OnDeviceOcrEngine,
    private val uploadQueueRepository: UploadQueueRepository,
    private val galleryState: MutableStateFlow<GalleryUiState>,
    private val scope: CoroutineScope,
    private val selfPackageName: String = ShareIntentParser.DEFAULT_SELF_PACKAGE_NAME,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val onCollectionCreated: (AdminCollectionDto) -> Unit = {},
) {
    private val actionLock = Any()

    private val ingestSession = LocalImageIngestSession(
        contentResolver = contentResolver,
        apiClient = apiClient,
        stagedStorage = stagedStorage,
        ocrEngine = ocrEngine,
        uploadQueueRepository = uploadQueueRepository,
        parentScope = scope,
    )

    private val _bannerVisible = MutableStateFlow(false)
    val bannerVisible: StateFlow<Boolean> = _bannerVisible.asStateFlow()

    /** Single source of truth for the main-shell ingest sheet; never mirrored into [GalleryUiState]. */
    val ingestSheetState: StateFlow<ShareIngestUiState?> = ingestSession.state

    private var cleared = false
    private var foregroundEligible = false
    private var pasteInFlight = false
    private var activeBannerSignature: ClipboardSnapshotSignature? = null
    private var activeIngestSignature: ClipboardSnapshotSignature? = null
    private var suppressedTransientSignature: String? = null
    private var suppressedPersistedSignatureCache: String? = null
    private var peekJob: Job? = null
    private var pasteJob: Job? = null

    fun enqueuePickedPhotos(context: Context, uris: List<Uri>) {
        if (uris.isEmpty()) {
            return
        }
        scope.launch {
            val staged = mutableListOf<StagedLocalImage>()
            var firstError: String? = null
            for (uri in uris) {
                try {
                    staged.add(stagedStorage.stageFromUri(context, uri))
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (err: Exception) {
                    if (firstError == null) {
                        firstError = err.message ?: "读取已选图片失败"
                    }
                }
            }
            if (staged.isEmpty()) {
                galleryState.update {
                    it.copy(feedback = UiFeedback(firstError ?: "未能读取所选图片", isError = true))
                }
                return@launch
            }
            val selectedColId = galleryState.value.selectedCollection?.id
            uploadQueueRepository.enqueue(
                IngestRequest.LocalImages(
                    uris = staged.map { it.fileUri },
                    sourceApp = SOURCE_APP_PHOTO_PICKER,
                    collectionIds = listOfNotNull(selectedColId),
                    visibility = MediaVisibility.PRIVATE,
                    mimeTypesByUri = staged.associate { it.fileUri to it.mimeType },
                ),
            )
            galleryState.update {
                it.copy(feedback = UiFeedback("已加入上传队列（${staged.size} 张）"))
            }
        }
    }

    /**
     * Tracks the composite state "window has focus AND main wall is unobstructed".
     * Transitions from false -> true run a metadata-only preflight; leaving normal wall hides the banner.
     */
    fun onWallForegroundEligibleChanged(eligible: Boolean) {
        val shouldPeek: Boolean
        val stalePeek: Job?
        synchronized(actionLock) {
            if (cleared) {
                return
            }
            if (!eligible) {
                foregroundEligible = false
                stalePeek = peekJob
                peekJob = null
                _bannerVisible.value = false
                shouldPeek = false
            } else {
                stalePeek = null
                shouldPeek = !foregroundEligible
                foregroundEligible = true
            }
        }
        stalePeek?.cancel()
        if (shouldPeek) {
            refreshClipboardPeek()
        }
    }

    fun hideBanner() {
        val stalePeek = synchronized(actionLock) {
            val existing = peekJob
            peekJob = null
            activeBannerSignature = null
            _bannerVisible.value = false
            existing
        }
        stalePeek?.cancel()
    }

    /**
     * Suppresses an image snapshot that Shizuku itself just copied to the system clipboard,
     * providing a second line of defense alongside [ClipboardMetadata.isSelfCopied] in case
     * a vendor ROM strips `ClipDescription.extras`.
     */
    fun markSelfCopiedImage(metadata: ClipboardMetadata?) {
        hideBanner()
        if (metadata != null) {
            markSignatureHandled(ClipboardImageParser.buildSignature(metadata))
        }
    }

    /**
     * Metadata-only clipboard preflight: calls [ClipboardGateway.peekMetadata] only and never reads
     * `primaryClip`, avoiding Android 12+ system paste toasts.
     */
    fun refreshClipboardPeek() {
        val stalePeek: Job?
        val canCheck: Boolean
        synchronized(actionLock) {
            stalePeek = peekJob
            peekJob = null
            if (cleared ||
                !foregroundEligible ||
                !galleryState.value.config.isConfigured ||
                pasteInFlight ||
                ingestSession.isActive
            ) {
                _bannerVisible.value = false
                canCheck = false
            } else {
                canCheck = true
            }
        }
        stalePeek?.cancel()
        if (!canCheck) {
            return
        }

        val candidate = ClipboardImageParser.inspectForAutoBanner(clipboardGateway.peekMetadata())
        if (candidate == null) {
            synchronized(actionLock) {
                activeBannerSignature = null
                suppressedTransientSignature = null
                _bannerVisible.value = false
            }
            return
        }

        val signature = candidate.signature
        if (!signature.isPersistable) {
            synchronized(actionLock) {
                val stillEligible = !cleared &&
                    foregroundEligible &&
                    galleryState.value.config.isConfigured &&
                    !pasteInFlight &&
                    !ingestSession.isActive
                if (!stillEligible || suppressedTransientSignature == signature.value) {
                    activeBannerSignature = null
                    _bannerVisible.value = false
                } else {
                    activeBannerSignature = signature
                    _bannerVisible.value = true
                }
            }
            return
        }

        val job = scope.launch(start = CoroutineStart.LAZY) {
            val myJob = coroutineContext[Job]
            try {
                val persisted = try {
                    configStore.currentLastHandledClipboardSignature()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    null
                }
                ensureActive()
                synchronized(actionLock) {
                    if (peekJob !== myJob) {
                        return@launch
                    }
                    suppressedTransientSignature = null
                    val suppressed = signature.value == suppressedPersistedSignatureCache ||
                        signature.value == persisted
                    val stillEligible = !cleared &&
                        foregroundEligible &&
                        galleryState.value.config.isConfigured &&
                        !pasteInFlight &&
                        !ingestSession.isActive
                    if (suppressed || !stillEligible) {
                        activeBannerSignature = null
                        _bannerVisible.value = false
                    } else {
                        activeBannerSignature = signature
                        _bannerVisible.value = true
                    }
                }
            } finally {
                synchronized(actionLock) {
                    if (peekJob === myJob) {
                        peekJob = null
                    }
                }
            }
        }
        val shouldStart = synchronized(actionLock) {
            if (cleared || !foregroundEligible || pasteInFlight || ingestSession.isActive) {
                false
            } else {
                peekJob = job
                true
            }
        }
        if (shouldStart) {
            job.start()
        } else {
            job.cancel()
        }
    }

    fun dismissBanner() {
        val stalePeek: Job?
        val dismissedSignature: ClipboardSnapshotSignature?
        synchronized(actionLock) {
            stalePeek = peekJob
            peekJob = null
            dismissedSignature = activeBannerSignature
            activeBannerSignature = null
            _bannerVisible.value = false
        }
        stalePeek?.cancel()
        if (dismissedSignature != null) {
            markSignatureHandled(dismissedSignature)
        }
    }

    fun pasteFromBanner() {
        val stalePeek: Job?
        val bannerSignature: ClipboardSnapshotSignature?
        synchronized(actionLock) {
            if (cleared || !galleryState.value.config.isConfigured || pasteInFlight || ingestSession.isActive) {
                return
            }
            stalePeek = peekJob
            peekJob = null
            bannerSignature = activeBannerSignature
            activeBannerSignature = null
            _bannerVisible.value = false
            pasteInFlight = true
        }
        stalePeek?.cancel()
        triggerClipboardPaste(fromBanner = true, bannerSignature = bannerSignature)
    }

    fun pasteManually() {
        if (!galleryState.value.config.isConfigured) {
            showError("请先配置 Shizuku 服务端连接")
            return
        }
        val stalePeek = synchronized(actionLock) {
            if (cleared || pasteInFlight || ingestSession.isActive) {
                return
            }
            val existing = peekJob
            peekJob = null
            activeBannerSignature = null
            _bannerVisible.value = false
            pasteInFlight = true
            existing
        }
        stalePeek?.cancel()
        triggerClipboardPaste(fromBanner = false, bannerSignature = null)
    }

    fun toggleIngestVisibility() = ingestSession.toggleVisibility()

    fun toggleIngestCollection(collectionId: String) = ingestSession.toggleCollection(collectionId)

    fun selectIngestUnorganized() = ingestSession.selectUnorganized()

    fun createIngestCollection(name: String) = ingestSession.createCollection(name)

    fun updateIngestTags(draft: String) = ingestSession.updateTags(draft)

    fun updateIngestSourceUrl(draft: String) = ingestSession.updateSourceUrl(draft)

    fun updateIngestNote(draft: String) = ingestSession.updateNote(draft)

    fun submitIngest() {
        ingestSession.submit {
            val committedSignature = synchronized(actionLock) {
                val current = activeIngestSignature
                activeIngestSignature = null
                current
            }
            if (committedSignature != null) {
                markSignatureHandled(committedSignature)
            }
            // Submission closes the sheet directly without a redundant top text banner;
            // the rising upload card on the wall and the top-bar badge provide live feedback.
        }
    }

    fun dismissIngestSheet() {
        val cancelledSignature = synchronized(actionLock) {
            val current = activeIngestSignature
            activeIngestSignature = null
            current
        }
        ingestSession.dismiss()
        if (cancelledSignature != null) {
            markSignatureHandled(cancelledSignature)
        }
    }

    fun clear() {
        val jobsToCancel = synchronized(actionLock) {
            cleared = true
            foregroundEligible = false
            pasteInFlight = false
            activeBannerSignature = null
            activeIngestSignature = null
            _bannerVisible.value = false
            val jobs = listOfNotNull(peekJob, pasteJob)
            peekJob = null
            pasteJob = null
            jobs
        }
        jobsToCancel.forEach { it.cancel() }
        ingestSession.cancelAndCleanup()
    }

    private fun triggerClipboardPaste(
        fromBanner: Boolean,
        bannerSignature: ClipboardSnapshotSignature?,
    ) {
        val rawClip = try {
            clipboardGateway.readPrimaryClip()
        } catch (err: Throwable) {
            synchronized(actionLock) { pasteInFlight = false }
            if (err is Error) {
                throw err
            }
            if (fromBanner && bannerSignature != null) {
                markSignatureHandled(bannerSignature)
            }
            showError("读取剪贴板图片失败")
            return
        }

        val fallbackSignature = rawClip?.metadata?.let(ClipboardImageParser::buildSignature) ?: bannerSignature
        val job = scope.launch(start = CoroutineStart.LAZY) {
            val myJob = coroutineContext[Job]
            try {
                val parsed = ClipboardImageParser.parseClip(
                    clip = rawClip,
                    resolveUriMime = { uri -> contentResolver.getType(uri) },
                    selfPackageName = selfPackageName,
                    ioDispatcher = ioDispatcher,
                )
                ensureActive()

                when (parsed) {
                    is ClipboardParseResult.Empty -> {
                        val sig = parsed.signature ?: fallbackSignature
                        if (fromBanner && sig != null) {
                            markSignatureHandled(sig)
                        }
                        showError("剪贴板里还没有图片")
                    }

                    is ClipboardParseResult.Rejected -> {
                        val sig = parsed.signature ?: fallbackSignature
                        if (fromBanner && sig != null) {
                            markSignatureHandled(sig)
                        }
                        showError(parsed.message)
                    }

                    is ClipboardParseResult.Ready -> {
                        val canStart = synchronized(actionLock) {
                            if (cleared || pasteJob !== myJob) {
                                false
                            } else {
                                activeIngestSignature = parsed.signature
                                true
                            }
                        }
                        if (!canStart) {
                            return@launch
                        }
                        val snapshot = galleryState.value
                        val initialCollections = snapshot.collections.map {
                            ShareCollectionOption(id = it.id, name = it.name)
                        }
                        val initialSelected = setOfNotNull(snapshot.selectedCollection?.id)
                        val started = ingestSession.start(
                            request = LocalIngestStartRequest(
                                items = parsed.items,
                                sourceUrl = parsed.sourceUrl,
                                sourceApp = SOURCE_APP_CLIPBOARD,
                                errorStyle = IngestErrorStyle.CLIPBOARD,
                                initialCollections = initialCollections,
                                initialSelectedCollectionIds = initialSelected,
                                onCollectionCreated = onCollectionCreated,
                                deferPublishUntilStaged = true,
                                onAllItemsFailed = { errorMessage ->
                                    val failedSig = synchronized(actionLock) {
                                        val current = activeIngestSignature ?: parsed.signature
                                        if (activeIngestSignature == parsed.signature) {
                                            activeIngestSignature = null
                                        }
                                        current
                                    }
                                    if (fromBanner) {
                                        markSignatureHandled(failedSig)
                                    }
                                    showError(errorMessage)
                                },
                            ),
                            replaceExisting = false,
                        )
                        if (!started) {
                            synchronized(actionLock) {
                                if (activeIngestSignature == parsed.signature) {
                                    activeIngestSignature = null
                                }
                            }
                        } else if (synchronized(actionLock) { cleared }) {
                            ingestSession.cancelAndCleanup()
                        }
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                if (fromBanner && fallbackSignature != null) {
                    markSignatureHandled(fallbackSignature)
                }
                showError(err.message ?: "读取剪贴板图片失败")
            } finally {
                synchronized(actionLock) {
                    if (pasteJob === myJob) {
                        pasteInFlight = false
                        pasteJob = null
                    }
                }
            }
        }
        val shouldStart = synchronized(actionLock) {
            if (cleared) {
                pasteInFlight = false
                false
            } else {
                pasteJob = job
                true
            }
        }
        if (shouldStart) {
            job.start()
        } else {
            job.cancel()
        }
    }

    private fun markSignatureHandled(signature: ClipboardSnapshotSignature) {
        if (!signature.isPersistable) {
            synchronized(actionLock) {
                suppressedTransientSignature = signature.value
            }
            return
        }
        synchronized(actionLock) {
            suppressedPersistedSignatureCache = signature.value
        }
        scope.launch {
            try {
                configStore.setLastHandledClipboardSignature(signature)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Memory cache still suppresses repeats for this session.
            }
        }
    }

    private fun showError(message: String) {
        galleryState.update { it.copy(feedback = UiFeedback(message, isError = true)) }
    }

    companion object {
        const val SOURCE_APP_CLIPBOARD = "clipboard"
        private const val SOURCE_APP_PHOTO_PICKER = "photo_picker"
    }
}
