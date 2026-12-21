package app.shizuku.gallery.ui.gallery

import android.content.ContentResolver
import android.net.Uri
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import app.shizuku.gallery.BuildConfig
import app.shizuku.gallery.ShizukuContainer
import app.shizuku.gallery.core.cache.WallCache
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.config.ThemeMode
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.MediaPatchInput
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.network.ShizukuApiException
import app.shizuku.gallery.core.network.keepingAddressesOf
import app.shizuku.gallery.core.ocr.OcrResult
import app.shizuku.gallery.core.ocr.OnDeviceOcrEngine
import app.shizuku.gallery.core.ocr.ocrReasonText
import app.shizuku.gallery.core.queue.UploadQueueRepository
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.core.share.ClipboardGateway
import app.shizuku.gallery.core.share.ForwardShareManager
import app.shizuku.gallery.core.share.NoOpClipboardGateway
import app.shizuku.gallery.core.share.PreparedForwardMedia
import app.shizuku.gallery.core.share.ShareIntentParser
import app.shizuku.gallery.core.share.StagedIngestStorage
import app.shizuku.gallery.core.share.saveToAlbum
import app.shizuku.gallery.core.update.LatestRelease
import app.shizuku.gallery.core.update.UpdateReminder
import app.shizuku.gallery.core.update.fetchLatestRelease
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

private data class CachedWallPage(
    val items: List<AdminMediaDto>,
    val nextCursor: String?,
    val total: Int? = null,
)

/**
 * Lifecycle-aware ViewModel holding unidirectional state for the gallery, collections,
 * search, multi-select batch actions, full-screen viewer editing, upload queue, theme and settings.
 * Survives configuration changes (orientation, split-screen, UI mode) via ViewModelProvider.
 */
class GalleryController(
    private val configStore: ShizukuConfigStore,
    private val apiClient: ShizukuApiClient,
    private val uploadQueueRepository: UploadQueueRepository,
    stagedStorage: StagedIngestStorage,
    private val forwardShareManager: ForwardShareManager,
    private val wallCache: WallCache,
    private val ocrEngine: OnDeviceOcrEngine,
    contentResolver: ContentResolver,
    clipboardGateway: ClipboardGateway = NoOpClipboardGateway,
    selfPackageName: String = ShareIntentParser.DEFAULT_SELF_PACKAGE_NAME,
    scopeOverride: CoroutineScope? = null,
    /** Null skips the release check, as in tests. */
    private val fetchLatest: (suspend () -> LatestRelease)? = null,
    private val searchDebounceMs: Long = DEFAULT_SEARCH_DEBOUNCE_MS,
    buildExportContentUri: (PreparedForwardMedia) -> Uri = { prepared -> Uri.fromFile(prepared.file) },
    /** Writes a picture's display print, as the app holds it for this server, into a file to copy. */
    copyDisplayPrintTo: suspend (serverBaseUrl: String, AdminMediaDto, File) -> Unit = { _, _, _ -> error("没有图片缓存") },
    putInAlbum: suspend (PreparedForwardMedia) -> Unit = { error("没有相册") },
) : ViewModel() {
    private val scope: CoroutineScope = scopeOverride ?: viewModelScope
    private val _state = MutableStateFlow(
        GalleryUiState(themeMode = configStore.peekCachedThemeMode()),
    )
    val state: StateFlow<GalleryUiState> = _state.asStateFlow()

    // Session-scoped bounded caches keep valid signed URLs and visited walls ready across tab switches.
    private val knownMediaById = LinkedHashMap<String, AdminMediaDto>(64, 0.75f, true)
    private val wallSnapshots = LinkedHashMap<LoadedWall, CachedWallPage>(8, 0.75f, true)

    val trash = TrashActions(
        apiClient = apiClient,
        state = _state,
        scope = scope,
        change = ::change,
        onWallChanged = { refreshAll(isPullRefresh = false) },
        onCountsChanged = ::loadCollections,
        onWallItemsTrashed = ::pruneTrashedFromSnapshots,
        onWallCacheInvalidated = { synchronized(wallSnapshots) { wallSnapshots.clear() } },
    )

    val clipboard = ClipboardIngestActions(
        contentResolver = contentResolver,
        clipboardGateway = clipboardGateway,
        configStore = configStore,
        apiClient = apiClient,
        stagedStorage = stagedStorage,
        ocrEngine = ocrEngine,
        uploadQueueRepository = uploadQueueRepository,
        galleryState = _state,
        scope = scope,
        selfPackageName = selfPackageName,
        onCollectionCreated = { created ->
            _state.update { current ->
                if (current.collections.any { it.id == created.id }) {
                    current
                } else {
                    current.copy(collections = current.collections + created)
                }
            }
        },
    )

    val viewerExport = ViewerExportActions(
        apiClient = apiClient,
        forwardShareManager = forwardShareManager,
        clipboardGateway = clipboardGateway,
        galleryState = _state,
        scope = scope,
        buildContentUri = buildExportContentUri,
        onSelfImageCopied = clipboard::markSelfCopiedImage,
        copyDisplayTo = { media, file -> copyDisplayPrintTo(_state.value.config.serverBaseUrl, media, file) },
        putInAlbum = putInAlbum,
    )

    val update = UpdateReminder(configStore, scope)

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
        fetchLatest?.let { fetch -> scope.launch { update.check(fetch, BuildConfig.VERSION_NAME) } }
        scope.launch {
            configStore.themeModeFlow.collect { mode ->
                _state.update { it.copy(themeMode = mode) }
            }
        }

        scope.launch {
            configStore.configFlow.collect { config ->
                val configChanged = config != lastLoadedConfig
                lastLoadedConfig = config
                if (configChanged) {
                    clearSessionCaches()
                    _state.update { it.copy(mediaItems = emptyList(), nextCursor = null, wallTotal = null, loaded = null) }
                }
                _state.update { it.copy(config = config, configLoaded = true) }
                if (config.isConfigured && configChanged) {
                    // The last wall goes up before asking: a server that fails first would otherwise
                    // find no wall to say it over, and the wall would then go up without the news.
                    showLastWall(config.serverBaseUrl)
                    refreshAll(isPullRefresh = false)
                } else if (!config.isConfigured) {
                    clipboard.hideBanner()
                    _state.update {
                        it.copy(
                            mediaItems = emptyList(),
                            collections = emptyList(),
                            collectionsError = null,
                            nextCursor = null, wallTotal = null,
                            loadError = null,
                            selectedMediaIds = emptySet(),
                            selectingNone = false,
                        )
                    }
                }
            }
        }

        scope.launch {
            _state
                .filter { it.loaded == HOME_WALL }
                .map { it.config.serverBaseUrl to it.mediaItems }
                .distinctUntilChanged()
                .collectLatest { (server, items) -> wallCache.write(server, items) }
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
                    synchronized(wallSnapshots) { wallSnapshots.clear() }
                    refreshAll(isPullRefresh = false)
                }
            }
        }
    }

    fun setThemeMode(mode: ThemeMode) {
        if (_state.value.themeMode == mode) {
            return
        }
        _state.update { it.copy(themeMode = mode) }
        scope.launch {
            configStore.setThemeMode(mode)
        }
    }

    /** Pictures first, news later: whatever the server answers afterwards wins. */
    private suspend fun showLastWall(server: String) {
        val items = wallCache.read(server)
        rememberMediaAddresses(items)
        _state.update { if (it.loaded == null && it.mediaItems.isEmpty()) it.copy(mediaItems = items) else it }
    }

    fun openCollection(collection: AdminCollectionDto) {
        val current = _state.value
        if (current.selectedCollection?.id == collection.id) {
            return
        }
        val targetWall = LoadedWall(collectionId = collection.id, query = current.searchQuery.trim())
        val cached = snapshotFor(targetWall)
        _state.update { state ->
            if (cached != null) {
                state.copy(
                    selectedCollection = collection,
                    selectedMediaIds = emptySet(),
                    selectingNone = false,
                    mediaItems = cached.items,
                    loaded = targetWall,
                    nextCursor = cached.nextCursor, wallTotal = cached.total,
                    loadError = null,
                )
            } else {
                state.copy(
                    selectedCollection = collection,
                    selectedMediaIds = emptySet(),
                    selectingNone = false,
                )
            }
        }
        loadMedia(reset = true, isPullRefresh = false, silentRefresh = cached != null)
    }

    fun clearCollectionFilter() {
        val current = _state.value
        if (current.selectedCollection == null) {
            return
        }
        val targetWall = LoadedWall(collectionId = null, query = current.searchQuery.trim())
        val cached = snapshotFor(targetWall)
        _state.update { state ->
            if (cached != null) {
                state.copy(
                    selectedCollection = null,
                    selectedMediaIds = emptySet(),
                    selectingNone = false,
                    mediaItems = cached.items,
                    loaded = targetWall,
                    nextCursor = cached.nextCursor, wallTotal = cached.total,
                    loadError = null,
                )
            } else {
                state.copy(
                    selectedCollection = null,
                    selectedMediaIds = emptySet(),
                    selectingNone = false,
                )
            }
        }
        loadMedia(reset = true, isPullRefresh = false, silentRefresh = cached != null)
    }

    fun openSearch() {
        _state.update {
            it.copy(
                searchActive = true,
                selectedMediaIds = emptySet(),
                selectingNone = false,
            )
        }
    }

    fun closeSearch() {
        val current = _state.value
        searchDebounceJob?.cancel()
        val targetWall = LoadedWall(collectionId = current.selectedCollection?.id, query = "")
        val alreadyOnTarget = current.loaded == targetWall
        val cached = if (alreadyOnTarget) null else snapshotFor(targetWall)
        _state.update { state ->
            if (cached != null) {
                state.copy(
                    searchActive = false,
                    searchQuery = "",
                    mediaItems = cached.items,
                    loaded = targetWall,
                    nextCursor = cached.nextCursor, wallTotal = cached.total,
                    loadError = null,
                )
            } else {
                state.copy(searchActive = false, searchQuery = "")
            }
        }
        if (!alreadyOnTarget && current.config.isConfigured) {
            loadMedia(reset = true, isPullRefresh = false, silentRefresh = cached != null)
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
        val requestedWall = currentTargetWall(current)
        loadMoreJob?.cancel()
        loadMoreJob = scope.launch {
            _state.update { it.copy(isLoadingMore = true) }
            try {
                val page = apiClient.listMedia(
                    query = requestedWall.query.takeIf { it.isNotEmpty() },
                    collection = current.selectedCollection?.slug,
                    cursor = cursor,
                    limit = PAGE_LIMIT,
                )
                val stabilized = stabilizeAddresses(page.items)
                _state.update { state ->
                    if (currentTargetWall(state) != requestedWall) {
                        return@update state.copy(isLoadingMore = false)
                    }
                    val existingIds = state.mediaItems.mapTo(HashSet()) { it.id }
                    val appended = stabilized.filterNot { it.id in existingIds }
                    val merged = state.mediaItems + appended
                    saveSnapshot(requestedWall, merged, page.nextCursor, page.total)
                    state.copy(
                        mediaItems = merged,
                        nextCursor = page.nextCursor, wallTotal = page.total,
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
        _state.update { it.copy(selectedMediaIds = it.selectedMediaIds + mediaId, selectingNone = false) }
    }

    fun toggleSelection(mediaId: String) {
        _state.update { state ->
            val next = state.selectedMediaIds.toMutableSet()
            if (!next.add(mediaId)) {
                next.remove(mediaId)
            }
            state.copy(selectedMediaIds = next, selectingNone = false)
        }
    }

    /** Everything, or nothing if everything is selected already. Either way the selecting goes on. */
    fun toggleSelectAll() {
        _state.update { state ->
            if (state.allSelected) {
                state.copy(selectedMediaIds = emptySet(), selectingNone = true)
            } else {
                state.copy(selectedMediaIds = state.mediaItems.mapTo(LinkedHashSet()) { it.id }, selectingNone = false)
            }
        }
    }

    fun clearSelection() {
        _state.update {
            it.copy(selectedMediaIds = emptySet(), selectingNone = false, showBatchCollectionSheet = false)
        }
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

    /** Runs one change on the server. A failure is always said out loud. */
    private fun change(failed: String, block: suspend () -> Unit) {
        scope.launch {
            _state.update { it.copy(isMutating = true) }
            try {
                block()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update { it.copy(feedback = UiFeedback(err.message ?: failed, isError = true)) }
            } finally {
                _state.update { it.copy(isMutating = false) }
            }
        }
    }

    fun batchSetVisibility(visibility: MediaVisibility) {
        val ids = _state.value.selectedMediaIds
        if (ids.isEmpty() || _state.value.isMutating) {
            return
        }
        change("批量修改可见性失败") {
            apiClient.batchSetVisibility(ids.toList(), visibility.wireValue)
            val label = if (visibility == MediaVisibility.PUBLIC) "已公开 ${ids.size} 张图片" else "${ids.size} 张图片仅自己可见"
            mapSnapshots { item ->
                if (item.id in ids) item.copy(visibility = visibility.wireValue) else item
            }
            _state.update { state ->
                state.copy(
                    selectedMediaIds = emptySet(),
                    selectingNone = false,
                    mediaItems = state.mediaItems.map { item ->
                        if (item.id in ids) item.copy(visibility = visibility.wireValue) else item
                    },
                    feedback = UiFeedback(label),
                )
            }
            loadCollections()
        }
    }

    fun batchAddCollections(collectionIds: List<String>) {
        val ids = _state.value.selectedMediaIds
        if (ids.isEmpty() || collectionIds.isEmpty() || _state.value.isMutating) {
            return
        }
        _state.update { it.copy(showBatchCollectionSheet = false) }
        change("批量归集合集失败") {
            apiClient.batchAddCollections(ids.toList(), collectionIds)
            // Collection membership changed: keep home wall up-to-date and drop stale collection snapshots.
            synchronized(wallSnapshots) {
                wallSnapshots.entries.removeIf { it.key.collectionId in collectionIds }
            }
            mapSnapshots { item ->
                if (item.id in ids) item.copy(collectionIds = (item.collectionIds + collectionIds).distinct()) else item
            }
            _state.update { state ->
                state.copy(
                    selectedMediaIds = emptySet(),
                    selectingNone = false,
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
        }
    }

    /** Hands over the collection of that name, which is made if there is none yet. */
    fun createCollection(name: String, onCreated: (AdminCollectionDto) -> Unit) {
        val existing = _state.value.collections.firstOrNull { it.name.equals(name, ignoreCase = true) }
        if (existing != null) {
            onCreated(existing)
            return
        }
        change("新建合集失败") {
            val created = apiClient.createCollection(name)
            _state.update { it.copy(collections = it.collections + created) }
            onCreated(created)
        }
    }

    fun openViewer(mediaId: String) {
        _state.update { it.copy(viewerMediaId = mediaId) }
        viewerExport.onViewerMediaChanged(mediaId)
        fetchMediaDetail(mediaId)
    }

    fun selectViewerMedia(mediaId: String) {
        if (_state.value.viewerMediaId == mediaId) {
            return
        }
        _state.update { it.copy(viewerMediaId = mediaId) }
        viewerExport.onViewerMediaChanged(mediaId)
        val existing = _state.value.mediaItems.firstOrNull { it.id == mediaId }
        if (existing?.originalUrl.isNullOrBlank()) {
            fetchMediaDetail(mediaId)
        }
    }

    fun closeViewer() {
        viewerExport.onViewerMediaChanged(null)
        _state.update { it.copy(viewerMediaId = null, viewerDetailLoading = false) }
    }

    fun toggleVisibility(media: AdminMediaDto) {
        val next = if (media.visibility == "public") "private" else "public"
        change("切换公开状态失败") {
            replaceMediaItem(apiClient.updateMedia(media.id, MediaPatchInput(visibility = next)).media)
            _state.update { it.copy(feedback = UiFeedback(if (next == "public") "已公开展出" else "现在仅自己可见")) }
            loadCollections()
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
        change("保存修改失败") {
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
            synchronized(wallSnapshots) {
                wallSnapshots.entries.removeIf { it.key.collectionId != null }
            }
            replaceMediaItem(res.media)
            _state.update { it.copy(feedback = UiFeedback("已保存修改")) }
            loadCollections()
            onSaved()
        }
    }

    /** Reads the text in a picture that came in without it, such as one added on the web. */
    fun recognizeText(media: AdminMediaDto) {
        if (_state.value.isRecognizing) {
            return
        }
        scope.launch {
            _state.update { it.copy(isRecognizing = true) }
            val file = withContext(Dispatchers.IO) { File.createTempFile("ocr_", null) }
            try {
                val displayUrl = apiClient.getMediaDetail(media.id).media.displayUrl
                apiClient.downloadMediaToFile(displayUrl, file)
                val message = when (val ocr = ocrEngine.recognize(file, if (media.isGif) "image/gif" else "image/webp")) {
                    is OcrResult.Completed -> {
                        replaceMediaItem(apiClient.updateMediaOcr(media.id, ocr.text))
                        UiFeedback(if (ocr.charCount > 0) "识别到 ${ocr.charCount} 字" else "图里没有字")
                    }

                    is OcrResult.Pending -> {
                        Log.w("ShizukuOcr", "pending: ${ocr.reason}")
                        UiFeedback(ocrReasonText(ocr.reason), isError = true)
                    }

                    OcrResult.Skipped -> UiFeedback("这种图片识别不了", isError = true)
                }
                _state.update { it.copy(feedback = message) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                _state.update { it.copy(feedback = UiFeedback(err.message ?: "识别失败", isError = true)) }
            } finally {
                file.delete()
                _state.update { it.copy(isRecognizing = false) }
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
            it.copy(
                showSettings = true,
                connectionTest = ConnectionTestState.Idle,
                forwardCacheBytes = forwardShareManager.cacheBytes(),
            )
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
                    it.copy(connectionTest = ConnectionTestState.Success("连接成功"))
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
            it.copy(
                forwardCacheBytes = forwardShareManager.cacheBytes(),
                feedback = UiFeedback(if (removed > 0) "已清理 $removed 个转发临时文件" else "暂无可清理的转发缓存"),
            )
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

    private fun loadMedia(reset: Boolean, isPullRefresh: Boolean, silentRefresh: Boolean = false) {
        val current = _state.value
        if (!current.config.isConfigured) {
            return
        }
        val requestedWall = currentTargetWall(current)
        val requestedSlug = current.selectedCollection?.slug
        if (reset) {
            loadMoreJob?.cancel()
            loadMoreJob = null
        }
        fetchJob?.cancel()
        fetchJob = scope.launch {
            _state.update {
                it.copy(
                    isLoading = reset && !isPullRefresh && !silentRefresh,
                    isRefreshing = isPullRefresh,
                    isLoadingMore = if (reset) false else it.isLoadingMore,
                    loadError = null,
                )
            }
            try {
                val page = apiClient.listMedia(
                    query = requestedWall.query.takeIf { it.isNotEmpty() },
                    collection = requestedSlug,
                    limit = PAGE_LIMIT,
                )
                val stabilized = stabilizeAddresses(page.items)
                saveSnapshot(requestedWall, stabilized, page.nextCursor, page.total)
                _state.update { state ->
                    if (currentTargetWall(state) != requestedWall) {
                        return@update state.copy(isLoading = false, isRefreshing = false)
                    }
                    state.copy(
                        mediaItems = stabilized,
                        loaded = requestedWall,
                        nextCursor = page.nextCursor, wallTotal = page.total,
                        isLoading = false,
                        isRefreshing = false,
                        loadError = null,
                    )
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                val message = err.message ?: "加载图库失败，请检查网络或配置"
                _state.update { state ->
                    if (currentTargetWall(state) != requestedWall) {
                        return@update state.copy(isLoading = false, isRefreshing = false)
                    }
                    state.copy(
                        isLoading = false,
                        isRefreshing = false,
                        loadError = message,
                        // With a wall still on screen there is no empty place to say it in.
                        feedback = if (state.mediaItems.isEmpty()) state.feedback else UiFeedback(message, isError = true),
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
                _state.update { state ->
                    val refreshedSelected = state.selectedCollection?.let { picked ->
                        cols.firstOrNull { it.id == picked.id } ?: picked
                    }
                    state.copy(
                        collections = cols,
                        selectedCollection = refreshedSelected,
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
        val stabilized = stabilizeSingle(updated)
        mapSnapshots { item -> if (item.id == stabilized.id) stabilized else item }
        _state.update { state ->
            state.copy(
                mediaItems = state.mediaItems.map { item ->
                    if (item.id == stabilized.id) stabilized else item
                },
            )
        }
    }

    private fun currentTargetWall(state: GalleryUiState): LoadedWall =
        LoadedWall(collectionId = state.selectedCollection?.id, query = state.searchQuery.trim())

    private fun stabilizeSingle(fresh: AdminMediaDto): AdminMediaDto = synchronized(knownMediaById) {
        val kept = fresh.keepingAddressesOf(knownMediaById[fresh.id])
        knownMediaById[kept.id] = kept
        trimKnownMediaLocked()
        kept
    }

    private fun stabilizeAddresses(items: List<AdminMediaDto>): List<AdminMediaDto> = synchronized(knownMediaById) {
        val merged = items.map { item ->
            val kept = item.keepingAddressesOf(knownMediaById[item.id])
            knownMediaById[kept.id] = kept
            kept
        }
        trimKnownMediaLocked()
        merged
    }

    private fun rememberMediaAddresses(items: List<AdminMediaDto>) = synchronized(knownMediaById) {
        items.forEach { knownMediaById[it.id] = it }
        trimKnownMediaLocked()
    }

    private fun trimKnownMediaLocked() {
        while (knownMediaById.size > MAX_KNOWN_MEDIA) {
            val oldest = knownMediaById.entries.iterator().next().key
            knownMediaById.remove(oldest)
        }
    }

    private fun snapshotFor(wall: LoadedWall): CachedWallPage? = synchronized(wallSnapshots) {
        wallSnapshots[wall]
    }

    private fun saveSnapshot(wall: LoadedWall, items: List<AdminMediaDto>, nextCursor: String?, total: Int?) {
        if (wall.query.isNotEmpty()) {
            return
        }
        synchronized(wallSnapshots) {
            wallSnapshots[wall] = CachedWallPage(items = items, nextCursor = nextCursor, total = total)
            while (wallSnapshots.size > MAX_WALL_SNAPSHOTS) {
                val oldest = wallSnapshots.entries.iterator().next().key
                wallSnapshots.remove(oldest)
            }
        }
    }

    private fun mapSnapshots(transform: (AdminMediaDto) -> AdminMediaDto) {
        synchronized(wallSnapshots) {
            for ((wall, page) in wallSnapshots.entries.toList()) {
                wallSnapshots[wall] = page.copy(items = page.items.map(transform))
            }
        }
    }

    private fun pruneTrashedFromSnapshots(ids: Set<String>) {
        synchronized(wallSnapshots) {
            for ((wall, page) in wallSnapshots.entries.toList()) {
                wallSnapshots[wall] = page.copy(items = page.items.filterNot { it.id in ids })
            }
        }
    }

    private fun clearSessionCaches() {
        synchronized(knownMediaById) { knownMediaById.clear() }
        synchronized(wallSnapshots) { wallSnapshots.clear() }
    }

    override fun onCleared() {
        viewerExport.clear()
        clipboard.clear()
        super.onCleared()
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
                    wallCache = WallCache(container.database.mediaCacheDao()),
                    ocrEngine = container.ocrEngine,
                    contentResolver = container.appContext.contentResolver,
                    clipboardGateway = container.clipboardGateway,
                    selfPackageName = container.appContext.packageName,
                    fetchLatest = { fetchLatestRelease(container.apiClient.httpClient) },
                    buildExportContentUri = { prepared ->
                        container.forwardShareManager.buildContentUri(container.appContext, prepared)
                    },
                    copyDisplayPrintTo = { server, media, file -> copyDisplayPrint(container.appContext, server, media, file) },
                    putInAlbum = { prepared -> saveToAlbum(container.appContext, prepared) },
                ) as T
            }
            throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
        }
    }

    companion object {
        private val HOME_WALL = LoadedWall(collectionId = null, query = "")
        private const val PAGE_LIMIT = 40
        private const val DEFAULT_SEARCH_DEBOUNCE_MS = 260L
        private const val MAX_KNOWN_MEDIA = 500
        private const val MAX_WALL_SNAPSHOTS = 16
    }
}
