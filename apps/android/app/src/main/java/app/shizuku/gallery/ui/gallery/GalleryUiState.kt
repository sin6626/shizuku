package app.shizuku.gallery.ui.gallery

import androidx.compose.ui.graphics.ImageBitmap
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.queue.PendingUploadEntity
import app.shizuku.gallery.core.queue.UploadQueueStatus

enum class GalleryTab {
    GALLERY,
    COLLECTIONS,
}

sealed interface ConnectionTestState {
    data object Idle : ConnectionTestState
    data object Testing : ConnectionTestState
    data class Success(val message: String) : ConnectionTestState
    data class Failure(val message: String) : ConnectionTestState
}

data class UiFeedback(
    val message: String,
    val isError: Boolean = false,
)

data class GalleryUiState(
    val config: ShizukuConfig = ShizukuConfig(),
    val configLoaded: Boolean = false,
    val activeTab: GalleryTab = GalleryTab.GALLERY,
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
}
