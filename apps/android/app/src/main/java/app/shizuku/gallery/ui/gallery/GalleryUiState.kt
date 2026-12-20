package app.shizuku.gallery.ui.gallery

import androidx.compose.ui.graphics.ImageBitmap
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.config.ThemeMode
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.queue.PendingUploadEntity
import app.shizuku.gallery.core.queue.UploadQueueStatus

sealed interface ConnectionTestState {
    data object Idle : ConnectionTestState
    data object Testing : ConnectionTestState
    data class Success(val message: String) : ConnectionTestState
    data class Failure(val message: String) : ConnectionTestState
}

/** The wall that [GalleryUiState.mediaItems] answers for. */
data class LoadedWall(
    val collectionId: String?,
    val query: String,
)

/** Why there is no picture on the wall. */
sealed interface WallNotice {
    data object Unconnected : WallNotice
    data class Failed(val message: String) : WallNotice
    data class NoMatch(val query: String) : WallNotice
    data object EmptyCollection : WallNotice
    data object EmptyGallery : WallNotice
}

data class UiFeedback(
    val message: String,
    val isError: Boolean = false,
    val canUndo: Boolean = false,
)

data class TrashUiState(
    val items: List<AdminMediaDto> = emptyList(),
    val loading: Boolean = true,
    val error: String? = null,
)

data class GalleryUiState(
    val config: ShizukuConfig = ShizukuConfig(),
    val configLoaded: Boolean = false,
    val themeMode: ThemeMode = ThemeMode.SYSTEM,
    val selectedCollection: AdminCollectionDto? = null,
    val searchActive: Boolean = false,
    val searchQuery: String = "",
    val mediaItems: List<AdminMediaDto> = emptyList(),
    val loaded: LoadedWall? = null,
    val nextCursor: String? = null,
    /** The server's count of the wall on show; null until a page has said it. */
    val wallTotal: Int? = null,
    val isLoading: Boolean = false,
    val isRefreshing: Boolean = false,
    val isLoadingMore: Boolean = false,
    val loadError: String? = null,
    val collections: List<AdminCollectionDto> = emptyList(),
    val collectionsLoading: Boolean = false,
    val collectionsError: String? = null,
    val selectedMediaIds: Set<String> = emptySet(),
    /** Still selecting, with everything just taken off the selection. */
    val selectingNone: Boolean = false,
    val pendingUploads: List<PendingUploadEntity> = emptyList(),
    val viewerMediaId: String? = null,
    val viewerDetailLoading: Boolean = false,
    val showSettings: Boolean = false,
    val showQueueSheet: Boolean = false,
    val showBatchCollectionSheet: Boolean = false,
    val showTrash: Boolean = false,
    val trash: TrashUiState = TrashUiState(),
    val forwardCacheBytes: Long = 0L,
    val isMutating: Boolean = false,
    val isForwarding: Boolean = false,
    val isRecognizing: Boolean = false,
    val connectionTest: ConnectionTestState = ConnectionTestState.Idle,
    val feedback: UiFeedback? = null,
    /** Optional in-memory bitmaps used exclusively by offline Roborazzi visual tests. */
    val previewBitmaps: Map<String, ImageBitmap> = emptyMap(),
) {
    val isSelectionMode: Boolean
        get() = selectingNone || selectedMediaIds.isNotEmpty()

    /** True when the main wall is configured and unobstructed by search, selection, fullscreen routes, or sheets. */
    val isMainWallNormal: Boolean
        get() = configLoaded &&
            config.isConfigured &&
            !searchActive &&
            !isSelectionMode &&
            viewerMediaId == null &&
            !showSettings &&
            !showTrash &&
            !showQueueSheet &&
            !showBatchCollectionSheet

    val allSelected: Boolean
        get() = mediaItems.isNotEmpty() && selectedMediaIds.size == mediaItems.size

    /** Only the rarer kind is marked on the wall, so that a mark still says something. */
    val markedVisibility: String
        get() = if (mediaItems.count { it.visibility == "public" } * 2 > mediaItems.size) "private" else "public"

    val activeUploadCount: Int
        get() = pendingUploads.count { it.status in UploadQueueStatus.ACTIVE_STATUSES }

    val failedUploadCount: Int
        get() = pendingUploads.count { it.status == UploadQueueStatus.FAILED }

    val queueBadgeVisible: Boolean
        get() = activeUploadCount > 0 || failedUploadCount > 0

    val actionableQueueItems: List<PendingUploadEntity>
        get() = pendingUploads.filter {
            it.status in UploadQueueStatus.ACTIVE_STATUSES || it.status == UploadQueueStatus.FAILED
        }

    val viewerIndex: Int
        get() = viewerMediaId?.let { id -> mediaItems.indexOfFirst { it.id == id } } ?: -1

    val currentViewerMedia: AdminMediaDto?
        get() = viewerIndex.takeIf { it >= 0 }?.let { mediaItems.getOrNull(it) }

    /** Pictures still on their way in, shown at the head of the wall they will land on. */
    val wallUploads: List<PendingUploadEntity>
        get() = if (searchQuery.isNotBlank()) {
            emptyList()
        } else {
            actionableQueueItems.filter { upload ->
                upload.localUri != null &&
                    (selectedCollection == null || "\"${selectedCollection.id}\"" in upload.collectionIdsJson)
            }
        }

    /**
     * Speaks only for a load that has finished, so typing, refreshing or switching collections never claims
     * "nothing here" about a wall that is still on its way.
     */
    val wallNotice: WallNotice?
        get() = when {
            !configLoaded || mediaItems.isNotEmpty() -> null
            !config.isConfigured -> WallNotice.Unconnected
            loadError != null -> WallNotice.Failed(loadError)
            loaded == null || loaded.collectionId != selectedCollection?.id -> null
            nextCursor != null || wallUploads.isNotEmpty() -> null
            loaded.query.isNotEmpty() && searchQuery.isNotBlank() -> WallNotice.NoMatch(loaded.query)
            loaded.query.isNotEmpty() || searchQuery.isNotBlank() -> null
            selectedCollection != null -> WallNotice.EmptyCollection
            else -> WallNotice.EmptyGallery
        }

    /** Keeps the last answer while the next one is on its way. */
    val searchSummary: String
        get() = when {
            loaded == null || loaded.query.isEmpty() -> "搜索中…"
            // The wall itself says that there is nothing.
            mediaItems.isEmpty() -> ""
            nextCursor != null -> "搜到 ${mediaItems.size}+ 张"
            else -> "搜到 ${mediaItems.size} 张"
        }

    /** Where a picture is among the wall's items: after the opening, the uploads and its day's heading. */
    fun wallIndexOf(mediaId: String): Int {
        val index = mediaItems.indexOfFirst { it.id == mediaId }
        if (index < 0) return -1
        val headings = wallDays(mediaItems.map { it.createdAt }).count { it.start <= index }
        return 1 + wallUploads.size + headings + index
    }
}

internal val AdminMediaDto.ratio: Float
    get() = if (width > 0 && height > 0) width.toFloat() / height else 1f

internal val AdminMediaDto.isGif: Boolean
    get() = mediaType.equals("gif", ignoreCase = true) || mimeType.equals("image/gif", ignoreCase = true)

/** The queue records stages rather than bytes, so the water has three marks: empty, half and gone. */
internal val PendingUploadEntity.uploadLevel: Float
    get() = if (status == UploadQueueStatus.UPLOADING) 0.5f else 0f

internal val PendingUploadEntity.shortStatus: String
    get() = when (status) {
        UploadQueueStatus.UPLOADING -> "上传中"
        UploadQueueStatus.FAILED -> "上传失败"
        else -> "待同步"
    }
