package app.shizuku.gallery.ui.gallery

import android.content.Context
import android.net.Uri
import android.os.Build
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.share.ALBUM_FOLDER
import app.shizuku.gallery.core.share.ClipboardGateway
import app.shizuku.gallery.core.share.ClipboardMetadata
import app.shizuku.gallery.core.share.ForwardShareManager
import app.shizuku.gallery.core.share.PreparedForwardMedia
import app.shizuku.gallery.core.share.saveToAlbum
import coil3.SingletonImageLoader
import coil3.request.CachePolicy
import coil3.request.ErrorResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** Per-picture copy state for the fullscreen viewer action row. */
sealed interface CopyImageStatus {
    data object Idle : CopyImageStatus
    data class Copying(val mediaId: String) : CopyImageStatus
    data class Copied(val mediaId: String) : CopyImageStatus
}

/**
 * Collaborator for fullscreen viewer export actions: forwarding and copying the picture on screen, and saving its
 * original to the phone's album. Keeps [GalleryController] concise and isolates cancellation,
 * double-tap protection, cross-page race guards, and Android 13+ feedback convergence.
 */
class ViewerExportActions internal constructor(
    private val apiClient: ShizukuApiClient,
    private val forwardShareManager: ForwardShareManager,
    private val clipboardGateway: ClipboardGateway,
    private val galleryState: MutableStateFlow<GalleryUiState>,
    private val scope: CoroutineScope,
    private val buildContentUri: (PreparedForwardMedia) -> Uri,
    private val onSelfImageCopied: (ClipboardMetadata?) -> Unit,
    /** Writes the display print of a picture, the one on screen, into the given file. */
    private val copyDisplayTo: suspend (AdminMediaDto, File) -> Unit,
    /** Puts a downloaded original into the phone's album. */
    private val putInAlbum: suspend (PreparedForwardMedia) -> Unit = { error("没有相册") },
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val sdkIntProvider: () -> Int = { Build.VERSION.SDK_INT },
    private val copiedIndicatorDurationMs: Long = DEFAULT_COPIED_INDICATOR_MS,
) {
    constructor(
        appContext: Context,
        apiClient: ShizukuApiClient,
        forwardShareManager: ForwardShareManager,
        clipboardGateway: ClipboardGateway,
        galleryState: MutableStateFlow<GalleryUiState>,
        scope: CoroutineScope,
        onSelfImageCopied: (ClipboardMetadata?) -> Unit,
    ) : this(
        apiClient = apiClient,
        forwardShareManager = forwardShareManager,
        clipboardGateway = clipboardGateway,
        galleryState = galleryState,
        scope = scope,
        buildContentUri = { prepared -> forwardShareManager.buildContentUri(appContext, prepared) },
        onSelfImageCopied = onSelfImageCopied,
        copyDisplayTo = { media, file ->
            copyDisplayPrint(appContext, galleryState.value.config.serverBaseUrl, media, file)
        },
        putInAlbum = { prepared -> saveToAlbum(appContext, prepared) },
    )

    private val lock = Any()
    private val _copyImageStatus = MutableStateFlow<CopyImageStatus>(CopyImageStatus.Idle)
    val copyImageStatus: StateFlow<CopyImageStatus> = _copyImageStatus.asStateFlow()

    private var cleared = false
    private var activeViewerMediaId: String? = null
    private var copyJob: Job? = null
    private var copiedResetJob: Job? = null

    /**
     * Tracks the currently viewed picture. Switching pages or closing the viewer cancels any
     * in-flight image copy immediately so an older picture can never land in the clipboard.
     */
    fun onViewerMediaChanged(mediaId: String?) {
        val jobsToCancel = synchronized(lock) {
            if (activeViewerMediaId == mediaId && mediaId != null) {
                return
            }
            activeViewerMediaId = mediaId
            val jobs = listOfNotNull(copyJob, copiedResetJob)
            copyJob = null
            copiedResetJob = null
            _copyImageStatus.value = CopyImageStatus.Idle
            jobs
        }
        jobsToCancel.forEach { it.cancel() }
    }

    /** Hands the picture as it is on screen to another app, from the app's own cache, like copying it. */
    fun prepareForwardShare(
        media: AdminMediaDto,
        onPrepared: (PreparedForwardMedia) -> Unit,
    ) {
        if (galleryState.value.isForwarding) {
            return
        }
        scope.launch {
            galleryState.update { it.copy(isForwarding = true) }
            try {
                val prepared = withContext(ioDispatcher) {
                    forwardShareManager.prepareCopyFile(media) { file -> copyDisplayTo(media, file) }
                }
                galleryState.update { it.copy(isForwarding = false) }
                onPrepared(prepared)
            } catch (cancelled: CancellationException) {
                galleryState.update { it.copy(isForwarding = false) }
                throw cancelled
            } catch (err: Exception) {
                galleryState.update {
                    it.copy(
                        isForwarding = false,
                        feedback = UiFeedback(err.message ?: "准备转发图片失败", isError = true),
                    )
                }
            }
        }
    }

    /** Downloads the lossless original and puts it in the phone's album, then drops the private copy. */
    fun saveToAlbum(media: AdminMediaDto) {
        if (galleryState.value.isSavingToAlbum) {
            return
        }
        scope.launch {
            galleryState.update { it.copy(isSavingToAlbum = true) }
            try {
                // Looked at for a while, a picture outlives the address of its original: always ask for a new one.
                val original = forwardShareManager.prepareForwardFile(media.copy(originalUrl = null), apiClient)
                try {
                    withContext(ioDispatcher) { putInAlbum(original) }
                } finally {
                    withContext(ioDispatcher) { original.file.delete() }
                }
                galleryState.update {
                    it.copy(isSavingToAlbum = false, feedback = UiFeedback("原图已存到相册 · Pictures/$ALBUM_FOLDER"))
                }
            } catch (cancelled: CancellationException) {
                galleryState.update { it.copy(isSavingToAlbum = false) }
                throw cancelled
            } catch (err: Exception) {
                galleryState.update {
                    it.copy(
                        isSavingToAlbum = false,
                        feedback = UiFeedback(err.message ?: "存到相册失败", isError = true),
                    )
                }
            }
        }
    }

    /**
     * Writes the display print into private `cacheDir/shared_forward/` on [ioDispatcher]
     * and puts a scoped FileProvider `content://` URI into the system clipboard.
     * Ignores rapid double taps while an export is in flight, aborts cleanly if the user swipes
     * away or closes the viewer, and suppresses redundant top banners on Android 13+.
     */
    fun copyImage(media: AdminMediaDto) {
        val staleReset: Job?
        val job = scope.launch(start = CoroutineStart.LAZY) {
            val myJob = coroutineContext[Job]
            try {
                val prepared = withContext(ioDispatcher) {
                    // The picture as it is on screen, from the app's own cache: copying never waits for the original.
                    forwardShareManager.prepareCopyFile(media) { file -> copyDisplayTo(media, file) }
                }
                ensureActive()

                val contentUri = buildContentUri(prepared)
                val stillCurrent = synchronized(lock) {
                    !cleared && copyJob === myJob && isStillCurrentMediaLocked(media.id)
                }
                if (!stillCurrent) {
                    return@launch
                }

                val writtenMetadata = clipboardGateway.writeImageUri(
                    uri = contentUri,
                    mimeType = prepared.mimeType,
                    label = ClipboardGateway.SELF_COPIED_IMAGE_LABEL,
                )
                onSelfImageCopied(writtenMetadata)

                val shouldMarkCopied = synchronized(lock) {
                    if (!cleared && copyJob === myJob && isStillCurrentMediaLocked(media.id)) {
                        copyJob = null
                        _copyImageStatus.value = CopyImageStatus.Copied(media.id)
                        true
                    } else {
                        false
                    }
                }
                if (!shouldMarkCopied) {
                    return@launch
                }

                // Android 13 (API 33)+ shows the system clipboard preview overlay at the bottom;
                // converge in-app feedback to the inline "已复制" button state instead of stacking a banner.
                if (sdkIntProvider() < Build.VERSION_CODES.TIRAMISU) {
                    galleryState.update { it.copy(feedback = UiFeedback("已复制图片到剪贴板")) }
                }
                scheduleCopiedReset(media.id)
            } catch (cancelled: CancellationException) {
                synchronized(lock) {
                    if (copyJob === myJob) {
                        copyJob = null
                        if ((_copyImageStatus.value as? CopyImageStatus.Copying)?.mediaId == media.id) {
                            _copyImageStatus.value = CopyImageStatus.Idle
                        }
                    }
                }
                throw cancelled
            } catch (err: Exception) {
                val reportError = synchronized(lock) {
                    if (copyJob === myJob) {
                        copyJob = null
                        if ((_copyImageStatus.value as? CopyImageStatus.Copying)?.mediaId == media.id) {
                            _copyImageStatus.value = CopyImageStatus.Idle
                        }
                        !cleared && isStillCurrentMediaLocked(media.id)
                    } else {
                        false
                    }
                }
                if (reportError) {
                    galleryState.update {
                        it.copy(feedback = UiFeedback(err.message ?: "复制图片失败", isError = true))
                    }
                }
            } finally {
                synchronized(lock) {
                    if (copyJob === myJob) {
                        copyJob = null
                    }
                }
            }
        }

        val shouldStart = synchronized(lock) {
            if (cleared || copyJob?.isActive == true) {
                staleReset = null
                false
            } else {
                val currentViewer = activeViewerMediaId ?: galleryState.value.viewerMediaId
                if (currentViewer != null && currentViewer != media.id) {
                    staleReset = null
                    false
                } else {
                    activeViewerMediaId = media.id
                    staleReset = copiedResetJob
                    copiedResetJob = null
                    copyJob = job
                    _copyImageStatus.value = CopyImageStatus.Copying(media.id)
                    true
                }
            }
        }
        staleReset?.cancel()
        if (shouldStart) {
            job.start()
        } else {
            job.cancel()
        }
    }

    fun clear() {
        val jobsToCancel = synchronized(lock) {
            cleared = true
            activeViewerMediaId = null
            val jobs = listOfNotNull(copyJob, copiedResetJob)
            copyJob = null
            copiedResetJob = null
            _copyImageStatus.value = CopyImageStatus.Idle
            jobs
        }
        jobsToCancel.forEach { it.cancel() }
    }

    private fun scheduleCopiedReset(mediaId: String) {
        if (copiedIndicatorDurationMs <= 0L) {
            return
        }
        val resetJob = scope.launch(start = CoroutineStart.LAZY) {
            val myJob = coroutineContext[Job]
            try {
                delay(copiedIndicatorDurationMs)
                synchronized(lock) {
                    if (copiedResetJob === myJob &&
                        (_copyImageStatus.value as? CopyImageStatus.Copied)?.mediaId == mediaId
                    ) {
                        _copyImageStatus.value = CopyImageStatus.Idle
                    }
                }
            } finally {
                synchronized(lock) {
                    if (copiedResetJob === myJob) {
                        copiedResetJob = null
                    }
                }
            }
        }
        val previous = synchronized(lock) {
            if (cleared || activeViewerMediaId != mediaId) {
                null
            } else {
                val existing = copiedResetJob
                copiedResetJob = resetJob
                existing
            }
        }
        previous?.cancel()
        if (synchronized(lock) { copiedResetJob === resetJob }) {
            resetJob.start()
        } else {
            resetJob.cancel()
        }
    }

    private fun isStillCurrentMediaLocked(mediaId: String): Boolean {
        val stateViewer = galleryState.value.viewerMediaId
        return activeViewerMediaId == mediaId && (stateViewer == null || stateViewer == mediaId)
    }

    companion object {
        const val DEFAULT_COPIED_INDICATOR_MS = 1800L
    }
}

/**
 * Copies the display print Coil keeps on disk (the same key the viewer loads it under) into [target]. A picture not
 * looked at closely yet is fetched once under that key, display print only, never the original.
 */
internal suspend fun copyDisplayPrint(context: Context, serverBaseUrl: String, media: AdminMediaDto, target: File) {
    val loader = SingletonImageLoader.get(context)
    val cache = loader.diskCache ?: throw IllegalStateException("图片缓存不可用，复制不了")
    val key = displayCacheKey(media.id, serverBaseUrl)
    fun copied(): Boolean = cache.openSnapshot(key)?.use { snapshot ->
        cache.fileSystem.read(snapshot.data) { target.outputStream().use { out -> inputStream().copyTo(out) } }
        true
    } ?: false
    if (copied()) return
    val fetched = loader.execute(
        displayRequest(context, serverBaseUrl, media).newBuilder(context)
            .memoryCachePolicy(CachePolicy.DISABLED)
            .build(),
    )
    if (fetched is ErrorResult) throw fetched.throwable
    if (!copied()) throw IllegalStateException("没取到这张图，复制不了")
}
