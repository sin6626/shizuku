package app.shizuku.gallery.ui.gallery

import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import app.shizuku.gallery.ShizukuContainer
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.ingest.IngestRequest
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.MediaPatchInput
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.network.ShizukuApiException
import app.shizuku.gallery.core.queue.UploadQueueRepository
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.core.share.ForwardShareManager
import app.shizuku.gallery.core.share.PreparedForwardMedia
import app.shizuku.gallery.core.share.ShareIntentParser
import app.shizuku.gallery.core.share.StagedIngestStorage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Lifecycle-aware ViewModel holding unidirectional state for the T15 gallery, collections,
 * search, multi-select batch actions, full-screen viewer editing, upload queue, and settings.
 * Survives configuration changes (orientation, split-screen, UI mode) via ViewModelProvider.
 */
class GalleryController(
    private val configStore: ShizukuConfigStore,
    private val apiClient: ShizukuApiClient,
    private val uploadQueueRepository: UploadQueueRepository,
    private val stagedStorage: StagedIngestStorage,
    private val forwardShareManager: ForwardShareManager,
    scopeOverride: CoroutineScope? = null,
    private val searchDebounceMs: Long = DEFAULT_SEARCH_DEBOUNCE_MS,
) : ViewModel() {
    private val scope: CoroutineScope = scopeOverride ?: viewModelScope
    private val _state = MutableStateFlow(GalleryUiState())
    val state: StateFlow<GalleryUiState> = _state.asStateFlow()

    private var started = false
    private var fetchJob: Job? = null
    private var loadMoreJob: Job? = null
    private var collectionsJob: Job? = null
    private var searchDebounceJob: Job? = null
    private var lastCompletedUploadIds: Set<String>? = null
    private var lastLoadedConfig: ShizukuConfig? = null

    fun start() {
        if (started) {
            return
        }
        started = true
        scope.launch {
            configStore.configFlow.collect { config ->
                val configChanged = config != lastLoadedConfig
                lastLoadedConfig = config
                _state.update { it.copy(config = config, configLoaded = true) }
                if (config.isConfigured && configChanged) {
                    refreshAll(isPullRefresh = false)
                } else if (!config.isConfigured) {
                    _state.update {
                        it.copy(
                            mediaItems = emptyList(),
                            collections = emptyList(),
                            collectionsError = null,
                            nextCursor = null,
                            loadError = null,
                            selectedMediaIds = emptySet(),
                        )
                    }
                }
            }
        }

        scope.launch {
            uploadQueueRepository.observeQueue().collect { queue ->
                val completedNow = queue
                    .filter { it.status in UploadQueueStatus.TERMINAL_SUCCESS_STATUSES }
                    .map { it.id }
                    .toSet()
                val hadNewCompletion = lastCompletedUploadIds != null &&
                    (completedNow - lastCompletedUploadIds.orEmpty()).isNotEmpty()
                lastCompletedUploadIds = completedNow

                _state.update { it.copy(pendingUploads = queue) }
                if (hadNewCompletion && _state.value.config.isConfigured) {
                    refreshAll(isPullRefresh = false)
                }
            }
        }
    }

    fun selectTab(tab: GalleryTab) {
        _state.update {
            it.copy(
                activeTab = tab,
                selectedMediaIds = emptySet(),
            )
        }
        if (tab == GalleryTab.COLLECTIONS && _state.value.config.isConfigured && _state.value.collections.isEmpty()) {
            loadCollections()
        }
    }

    fun openCollection(collection: AdminCollectionDto) {
        _state.update {
            it.copy(
                activeTab = GalleryTab.GALLERY,
                selectedCollection = collection,
                selectedMediaIds = emptySet(),
            )
        }
        loadMedia(reset = true, isPullRefresh = false)
    }

    fun clearCollectionFilter() {
        if (_state.value.selectedCollection == null) {
            return
        }
        _state.update { it.copy(selectedCollection = null, selectedMediaIds = emptySet()) }
        loadMedia(reset = true, isPullRefresh = false)
    }

    fun openSearch() {
        _state.update {
            it.copy(
                activeTab = GalleryTab.GALLERY,
                searchActive = true,
                selectedMediaIds = emptySet(),
            )
        }
    }

    fun closeSearch() {
        val hadQuery = _state.value.searchQuery.isNotBlank()
        searchDebounceJob?.cancel()
        _state.update { it.copy(searchActive = false, searchQuery = "") }
        if (hadQuery && _state.value.config.isConfigured) {
            loadMedia(reset = true, isPullRefresh = false)
        }
    }

    fun updateSearchQuery(rawQuery: String) {
        _state.update { it.copy(searchQuery = rawQuery) }
        if (!_state.value.config.isConfigured) {
            return
        }
        searchDebounceJob?.cancel()
        searchDebounceJob = scope.launch {
            if (searchDebounceMs > 0L) {
                delay(searchDebounceMs)
            }
            loadMedia(reset = true, isPullRefresh = false)
        }
    }

    fun refreshAll(isPullRefresh: Boolean = true) {
        if (!_state.value.config.isConfigured) {
            _state.update { it.copy(isRefreshing = false, isLoading = false) }
            return
        }
        loadMedia(reset = true, isPullRefresh = isPullRefresh)
        loadCollections()
    }

    fun loadNextPage() {
        val current = _state.value
        val cursor = current.nextCursor
        if (!current.config.isConfigured || cursor.isNullOrBlank() || current.isLoading || current.isLoadingMore) {
            return
        }
        loadMoreJob?.cancel()
        loadMoreJob = scope.launch {
            _state.update { it.copy(isLoadingMore = true) }
            try {
                val page = apiClient.listMedia(
                    query = current.searchQuery.trim().takeIf { it.isNotEmpty() },
                    collection = current.selectedCollection?.slug,
                    cursor = cursor,
                    limit = PAGE_LIMIT,
                )
                _state.update { state ->
                    val existingIds = state.mediaItems.mapTo(HashSet()) { it.id }
                    val appended = page.items.filterNot { it.id in existingIds }
                    state.copy(
                        mediaItems = state.mediaItems + appended,
                        nextCursor = page.nextCursor,
                        isLoadingMore = false,
                    )
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        isLoadingMore = false,
                        feedback = UiFeedback(err.message ?: "加载更多失败", isError = true),
                    )
                }
            }
        }
    }

    fun enterSelection(mediaId: String) {
        _state.update { it.copy(selectedMediaIds = it.selectedMediaIds + mediaId) }
    }

    fun toggleSelection(mediaId: String) {
        _state.update { state ->
            val next = state.selectedMediaIds.toMutableSet()
            if (!next.add(mediaId)) {
                next.remove(mediaId)
            }
            state.copy(selectedMediaIds = next)
        }
    }

    fun selectAllVisible() {
        _state.update { state ->
            state.copy(selectedMediaIds = state.mediaItems.mapTo(LinkedHashSet()) { it.id })
        }
    }

    fun clearSelection() {
        _state.update { it.copy(selectedMediaIds = emptySet(), showBatchCollectionSheet = false) }
    }

    fun openBatchCollectionPicker() {
        if (_state.value.collections.isEmpty() && _state.value.config.isConfigured) {
            loadCollections()
        }
        _state.update { it.copy(showBatchCollectionSheet = true) }
    }

    fun closeBatchCollectionPicker() {
        _state.update { it.copy(showBatchCollectionSheet = false) }
    }

    fun batchSetVisibility(visibility: MediaVisibility) {
        val ids = _state.value.selectedMediaIds.toList()
        if (ids.isEmpty() || _state.value.isMutating) {
            return
        }
        scope.launch {
            _state.update { it.copy(isMutating = true) }
            try {
                apiClient.batchSetVisibility(ids, visibility.wireValue)
                val targetLabel = if (visibility == MediaVisibility.PUBLIC) "公开" else "私密"
                _state.update { state ->
                    state.copy(
                        isMutating = false,
                        selectedMediaIds = emptySet(),
                        mediaItems = state.mediaItems.map { item ->
                            if (item.id in ids) item.copy(visibility = visibility.wireValue) else item
                        },
                        feedback = UiFeedback("已将 ${ids.size} 张图片设为$targetLabel"),
                    )
                }
                loadCollections()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        isMutating = false,
                        feedback = UiFeedback(err.message ?: "批量修改可见性失败", isError = true),
                    )
                }
            }
        }
    }

    fun batchAddCollections(collectionIds: List<String>) {
        val ids = _state.value.selectedMediaIds.toList()
        if (ids.isEmpty() || collectionIds.isEmpty() || _state.value.isMutating) {
            return
        }
        scope.launch {
            _state.update { it.copy(isMutating = true, showBatchCollectionSheet = false) }
            try {
                apiClient.batchAddCollections(ids, collectionIds)
                _state.update { state ->
                    state.copy(
                        isMutating = false,
                        selectedMediaIds = emptySet(),
                        mediaItems = state.mediaItems.map { item ->
                            if (item.id in ids) {
                                item.copy(collectionIds = (item.collectionIds + collectionIds).distinct())
                            } else {
                                item
                            }
                        },
                        feedback = UiFeedback("已将 ${ids.size} 张图片归入合集"),
                    )
                }
                loadCollections()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        isMutating = false,
                        feedback = UiFeedback(err.message ?: "批量归集合集失败", isError = true),
                    )
                }
            }
        }
    }

    fun batchTrash() {
        val ids = _state.value.selectedMediaIds.toList()
        if (ids.isEmpty() || _state.value.isMutating) {
            return
        }
        scope.launch {
            _state.update { it.copy(isMutating = true) }
            try {
                apiClient.batchTrash(ids)
                val idSet = ids.toSet()
                _state.update { state ->
                    state.copy(
                        isMutating = false,
                        selectedMediaIds = emptySet(),
                        mediaItems = state.mediaItems.filterNot { it.id in idSet },
                        feedback = UiFeedback("已将 ${ids.size} 张图片移入回收站"),
                    )
                }
                loadCollections()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        isMutating = false,
                        feedback = UiFeedback(err.message ?: "批量移入回收站失败", isError = true),
                    )
                }
            }
        }
    }

    fun openViewer(mediaId: String) {
        _state.update { it.copy(viewerMediaId = mediaId) }
        fetchMediaDetail(mediaId)
    }

    fun selectViewerMedia(mediaId: String) {
        if (_state.value.viewerMediaId == mediaId) {
            return
        }
        _state.update { it.copy(viewerMediaId = mediaId) }
        val existing = _state.value.mediaItems.firstOrNull { it.id == mediaId }
        if (existing?.originalUrl.isNullOrBlank()) {
            fetchMediaDetail(mediaId)
        }
    }

    fun closeViewer() {
        _state.update { it.copy(viewerMediaId = null, viewerDetailLoading = false) }
    }

    fun toggleVisibility(media: AdminMediaDto) {
        val next = if (media.visibility == "public") "private" else "public"
        scope.launch {
            _state.update { it.copy(isMutating = true) }
            try {
                val res = apiClient.updateMedia(media.id, MediaPatchInput(visibility = next))
                replaceMediaItem(res.media)
                val label = if (next == "public") "已公开展出" else "已设为私密"
                _state.update { it.copy(isMutating = false, feedback = UiFeedback(label)) }
                loadCollections()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        isMutating = false,
                        feedback = UiFeedback(err.message ?: "切换公开状态失败", isError = true),
                    )
                }
            }
        }
    }

    fun saveMediaMetadata(
        mediaId: String,
        title: String,
        tagsDraft: String,
        note: String,
        collectionIds: List<String>,
        onSaved: () -> Unit = {},
    ) {
        scope.launch {
            _state.update { it.copy(isMutating = true) }
            try {
                val res = apiClient.updateMedia(
                    mediaId = mediaId,
                    patch = MediaPatchInput(
                        updateTitle = true,
                        title = title,
                        updateNote = true,
                        note = note,
                        tags = ShareIntentParser.parseTagDraft(tagsDraft),
                        collectionIds = collectionIds,
                    ),
                )
                replaceMediaItem(res.media)
                _state.update { it.copy(isMutating = false, feedback = UiFeedback("已保存修改")) }
                loadCollections()
                onSaved()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        isMutating = false,
                        feedback = UiFeedback(err.message ?: "保存修改失败", isError = true),
                    )
                }
            }
        }
    }

    fun trashMedia(mediaId: String) {
        scope.launch {
            _state.update { it.copy(isMutating = true) }
            try {
                apiClient.deleteMedia(mediaId, permanent = false)
                _state.update { state ->
                    val idx = state.mediaItems.indexOfFirst { it.id == mediaId }
                    val remaining = state.mediaItems.filterNot { it.id == mediaId }
                    val nextViewerId = if (state.viewerMediaId == mediaId) {
                        remaining.getOrNull(idx.coerceAtMost(remaining.lastIndex))?.id
                    } else {
                        state.viewerMediaId
                    }
                    state.copy(
                        isMutating = false,
                        mediaItems = remaining,
                        viewerMediaId = nextViewerId,
                        feedback = UiFeedback("已移入回收站"),
                    )
                }
                loadCollections()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        isMutating = false,
                        feedback = UiFeedback(err.message ?: "移入回收站失败", isError = true),
                    )
                }
            }
        }
    }

    fun prepareForwardShare(
        media: AdminMediaDto,
        onPrepared: (PreparedForwardMedia) -> Unit,
    ) {
        if (_state.value.isForwarding) {
            return
        }
        scope.launch {
            _state.update { it.copy(isForwarding = true) }
            try {
                val prepared = forwardShareManager.prepareForwardFile(media, apiClient)
                _state.update { it.copy(isForwarding = false) }
                onPrepared(prepared)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        isForwarding = false,
                        feedback = UiFeedback(err.message ?: "准备转发图片失败", isError = true),
                    )
                }
            }
        }
    }

    fun enqueuePickedPhotos(context: Context, uris: List<Uri>) {
        if (uris.isEmpty()) {
            return
        }
        scope.launch {
            val staged = mutableListOf<app.shizuku.gallery.core.share.StagedLocalImage>()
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
                _state.update {
                    it.copy(feedback = UiFeedback(firstError ?: "未能读取所选图片", isError = true))
                }
                return@launch
            }
            val selectedColId = _state.value.selectedCollection?.id
            uploadQueueRepository.enqueue(
                IngestRequest.LocalImages(
                    uris = staged.map { it.fileUri },
                    sourceApp = "photo_picker",
                    collectionIds = listOfNotNull(selectedColId),
                    visibility = MediaVisibility.PRIVATE,
                    mimeTypesByUri = staged.associate { it.fileUri to it.mimeType },
                ),
            )
            _state.update {
                it.copy(feedback = UiFeedback("已加入上传队列（${staged.size} 张）"))
            }
        }
    }

    fun openQueueSheet() {
        _state.update { it.copy(showQueueSheet = true) }
    }

    fun closeQueueSheet() {
        _state.update { it.copy(showQueueSheet = false) }
    }

    fun retryUpload(uploadId: String) {
        scope.launch {
            uploadQueueRepository.retry(uploadId)
            _state.update { it.copy(feedback = UiFeedback("已重新加入上传队列")) }
        }
    }

    fun retryAllFailedUploads() {
        val failedIds = _state.value.pendingUploads
            .filter { it.status == UploadQueueStatus.FAILED }
            .map { it.id }
        if (failedIds.isEmpty()) {
            return
        }
        scope.launch {
            failedIds.forEach { uploadQueueRepository.retry(it) }
            _state.update { it.copy(feedback = UiFeedback("已重试 ${failedIds.size} 项失败任务")) }
        }
    }

    fun removeUpload(uploadId: String) {
        scope.launch {
            uploadQueueRepository.remove(uploadId)
        }
    }

    fun openSettings() {
        _state.update {
            it.copy(showSettings = true, connectionTest = ConnectionTestState.Idle)
        }
    }

    fun closeSettings() {
        _state.update {
            it.copy(showSettings = false, connectionTest = ConnectionTestState.Idle)
        }
    }

    fun testConnection(serverBaseUrl: String, apiToken: String) {
        scope.launch {
            _state.update { it.copy(connectionTest = ConnectionTestState.Testing) }
            try {
                apiClient.testConnection(serverBaseUrl, apiToken)
                _state.update {
                    it.copy(connectionTest = ConnectionTestState.Success("连接成功，服务端与 API Token 校验通过"))
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: ShizukuApiException) {
                _state.update {
                    it.copy(connectionTest = ConnectionTestState.Failure(err.message))
                }
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        connectionTest = ConnectionTestState.Failure(err.message ?: "连接校验失败"),
                    )
                }
            }
        }
    }

    fun saveSettings(serverBaseUrl: String, apiToken: String) {
        scope.launch {
            try {
                configStore.save(serverBaseUrl, apiToken)
                _state.update {
                    it.copy(
                        showSettings = false,
                        connectionTest = ConnectionTestState.Idle,
                        feedback = UiFeedback("服务端配置已保存"),
                    )
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        connectionTest = ConnectionTestState.Failure(err.message ?: "保存配置失败"),
                    )
                }
            }
        }
    }

    fun clearForwardCache() {
        val removed = forwardShareManager.clearAll()
        _state.update {
            it.copy(feedback = UiFeedback(if (removed > 0) "已清理 $removed 个转发临时文件" else "暂无可清理的转发缓存"))
        }
    }

    fun showMessage(message: String, isError: Boolean = false) {
        _state.update { it.copy(feedback = UiFeedback(message, isError)) }
    }

    fun dismissFeedback() {
        _state.update { it.copy(feedback = null) }
    }

    fun reloadCollections() {
        loadCollections()
    }

    private fun loadMedia(reset: Boolean, isPullRefresh: Boolean) {
        val current = _state.value
        if (!current.config.isConfigured) {
            return
        }
        if (reset) {
            loadMoreJob?.cancel()
            loadMoreJob = null
        }
        fetchJob?.cancel()
        fetchJob = scope.launch {
            _state.update {
                it.copy(
                    isLoading = reset && !isPullRefresh,
                    isRefreshing = isPullRefresh,
                    isLoadingMore = if (reset) false else it.isLoadingMore,
                    loadError = null,
                )
            }
            try {
                val page = apiClient.listMedia(
                    query = current.searchQuery.trim().takeIf { it.isNotEmpty() },
                    collection = current.selectedCollection?.slug,
                    limit = PAGE_LIMIT,
                )
                _state.update {
                    it.copy(
                        mediaItems = page.items,
                        nextCursor = page.nextCursor,
                        isLoading = false,
                        isRefreshing = false,
                        loadError = null,
                    )
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        isLoading = false,
                        isRefreshing = false,
                        loadError = err.message ?: "加载图库失败，请检查网络或配置",
                    )
                }
            }
        }
    }

    private fun loadCollections() {
        if (!_state.value.config.isConfigured) {
            return
        }
        collectionsJob?.cancel()
        collectionsJob = scope.launch {
            _state.update { it.copy(collectionsLoading = true, collectionsError = null) }
            try {
                val cols = apiClient.listCollections()
                _state.update {
                    it.copy(
                        collections = cols,
                        collectionsLoading = false,
                        collectionsError = null,
                    )
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        collectionsLoading = false,
                        collectionsError = err.message ?: "加载合集失败，请重试",
                    )
                }
            }
        }
    }

    private fun fetchMediaDetail(mediaId: String) {
        if (!_state.value.config.isConfigured) {
            return
        }
        scope.launch {
            _state.update { it.copy(viewerDetailLoading = true) }
            try {
                val detail = apiClient.getMediaDetail(mediaId)
                replaceMediaItem(detail.media)
                _state.update { it.copy(viewerDetailLoading = false) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        viewerDetailLoading = false,
                        feedback = UiFeedback(err.message ?: "加载图片详情失败", isError = true),
                    )
                }
            }
        }
    }

    private fun replaceMediaItem(updated: AdminMediaDto) {
        _state.update { state ->
            state.copy(
                mediaItems = state.mediaItems.map { item ->
                    if (item.id == updated.id) updated else item
                },
            )
        }
    }

    class Factory(
        private val container: ShizukuContainer,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            if (modelClass.isAssignableFrom(GalleryController::class.java)) {
                return GalleryController(
                    configStore = container.configStore,
                    apiClient = container.apiClient,
                    uploadQueueRepository = container.uploadQueueRepository,
                    stagedStorage = container.stagedStorage,
                    forwardShareManager = container.forwardShareManager,
                ) as T
            }
            throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
        }
    }

    companion object {
        private const val PAGE_LIMIT = 40
        private const val DEFAULT_SEARCH_DEBOUNCE_MS = 260L
    }
}
