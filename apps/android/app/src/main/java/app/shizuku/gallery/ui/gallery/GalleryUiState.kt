package app.shizuku.gallery.ui.gallery

import androidx.compose.ui.graphics.ImageBitmap
import app.shizuku.gallery.core.config.ShizukuConfig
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

/** What the wall says when there are no pictures to show. */
sealed interface WallNotice {
    val text: String

    data class Empty(override val text: String) : WallNotice
    data class Failed(override val text: String) : WallNotice
    data object Unconnected : WallNotice {
        override val text = "连接你的图库"
    }
}

data class UiFeedback(
    val message: String,
    val isError: Boolean = false,
)

data class GalleryUiState(
    val config: ShizukuConfig = ShizukuConfig(),
    val configLoaded: Boolean = false,
    val selectedCollection: AdminCollectionDto? = null,
    val searchActive: Boolean = false,
    val searchQuery: String = "",
    val mediaItems: List<AdminMediaDto> = emptyList(),
    val nextCursor: String? = null,
    val isLoading: Boolean = false,
    val isRefreshing: Boolean = false,
    val isLoadingMore: Boolean = false,
    val loadError: String? = null,
    val collections: List<AdminCollectionDto> = emptyList(),
    val collectionsLoading: Boolean = false,
    val collectionsError: String? = null,
    val selectedMediaIds: Set<String> = emptySet(),
    val pendingUploads: List<PendingUploadEntity> = emptyList(),
    val viewerMediaId: String? = null,
    val viewerDetailLoading: Boolean = false,
    val showSettings: Boolean = false,
    val showQueueSheet: Boolean = false,
    val showBatchCollectionSheet: Boolean = false,
    val isMutating: Boolean = false,
    val isForwarding: Boolean = false,
    val connectionTest: ConnectionTestState = ConnectionTestState.Idle,
    val feedback: UiFeedback? = null,
    /** Optional in-memory bitmaps used exclusively by offline Roborazzi visual tests. */
    val previewBitmaps: Map<String, ImageBitmap> = emptyMap(),
) {
    val isSelectionMode: Boolean
        get() = selectedMediaIds.isNotEmpty()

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

    val wallNotice: WallNotice?
        get() = when {
            !configLoaded || mediaItems.isNotEmpty() -> null
            !config.isConfigured -> WallNotice.Unconnected
            loadError != null -> WallNotice.Failed(loadError)
            isLoading || isRefreshing || wallUploads.isNotEmpty() -> null
            searchQuery.isNotBlank() -> WallNotice.Empty("没有找到")
            selectedCollection != null -> WallNotice.Empty("这个合集还没有图片")
            else -> WallNotice.Empty("还没有图片")
        }

    /** Grid position of a picture: one opening item and the uploads come first. */
    fun wallIndexOf(mediaId: String): Int =
        mediaItems.indexOfFirst { it.id == mediaId }.let { if (it < 0) -1 else 1 + wallUploads.size + it }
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
