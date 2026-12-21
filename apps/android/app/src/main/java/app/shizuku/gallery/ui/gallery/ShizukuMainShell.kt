package app.shizuku.gallery.ui.gallery

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.PredictiveBackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ShizukuContainer
import app.shizuku.gallery.core.config.ServerUrlNormalizer
import app.shizuku.gallery.core.config.ThemeMode
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.share.needsStoragePermission
import app.shizuku.gallery.ui.components.ChoiceSheet
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.components.rememberReducedMotion
import app.shizuku.gallery.ui.settings.BatchCollectionPickerSheet
import app.shizuku.gallery.ui.settings.ShizukuSettingsScreen
import app.shizuku.gallery.ui.settings.TrashScreen
import app.shizuku.gallery.ui.settings.UploadQueueSheet
import app.shizuku.gallery.ui.share.ShareIngestSheet
import app.shizuku.gallery.ui.share.ShareIngestUiState
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.floatShadow
import app.shizuku.gallery.ui.viewer.MediaViewerScreen
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun ShizukuMainShell(
    container: ShizukuContainer,
    controller: GalleryController,
) {
    val context = LocalContext.current

    LaunchedEffect(controller) {
        controller.start()
    }

    val state by controller.state.collectAsState()
    val clipboardBannerVisible by controller.clipboard.bannerVisible.collectAsState()
    val clipboardIngestState by controller.clipboard.ingestSheetState.collectAsState()
    val copyImageStatus by controller.viewerExport.copyImageStatus.collectAsState()
    val updateRelease by controller.update.release.collectAsState()

    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia(maxItems = 20),
    ) { uris ->
        if (uris.isNotEmpty()) {
            controller.clipboard.enqueuePickedPhotos(context, uris)
        }
    }

    // Only Android 9 asks before the album can be written to.
    var waitingToSave by remember { mutableStateOf<AdminMediaDto?>(null) }
    val storagePermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val media = waitingToSave
        waitingToSave = null
        when {
            media == null -> Unit
            granted -> controller.viewerExport.saveToAlbum(media)
            else -> controller.showMessage("没有存储权限，存不了相册", isError = true)
        }
    }

    LaunchedEffect(state.feedback) {
        state.feedback?.let { feedback ->
            delay(if (feedback.canUndo) UNDO_MS else FEEDBACK_MS)
            controller.dismissFeedback()
        }
    }

    ShizukuMainContent(
        state = state,
        onOpenSearch = controller::openSearch,
        onCloseSearch = controller::closeSearch,
        onSearchQueryChange = controller::updateSearchQuery,
        onOpenSettings = controller::openSettings,
        onCloseSettings = controller::closeSettings,
        onTestConnection = controller::testConnection,
        onSaveSettings = controller::saveSettings,
        onSelectThemeMode = controller::setThemeMode,
        onClearForwardCache = controller::clearForwardCache,
        onOpenQueueSheet = controller::openQueueSheet,
        onCloseQueueSheet = controller::closeQueueSheet,
        onRetryUpload = controller::retryUpload,
        onRetryAllFailed = controller::retryAllFailedUploads,
        onRemoveUpload = controller::removeUpload,
        onClearCollectionFilter = controller::clearCollectionFilter,
        onOpenCollection = controller::openCollection,
        onRetryCollections = controller::reloadCollections,
        onRefresh = { controller.refreshAll(isPullRefresh = true) },
        onLoadMore = controller::loadNextPage,
        onMediaClick = { media ->
            if (state.isSelectionMode) {
                controller.toggleSelection(media.id)
            } else {
                controller.openViewer(media.id)
            }
        },
        onMediaLongPress = { media ->
            if (state.isSelectionMode) {
                controller.toggleSelection(media.id)
            } else {
                controller.enterSelection(media.id)
            }
        },
        onToggleSelectAll = controller::toggleSelectAll,
        onClearSelection = controller::clearSelection,
        onOpenBatchCollection = controller::openBatchCollectionPicker,
        onCloseBatchCollection = controller::closeBatchCollectionPicker,
        onConfirmBatchCollections = controller::batchAddCollections,
        onBatchSetVisibility = controller::batchSetVisibility,
        onBatchTrash = { controller.trash.throwAway(state.selectedMediaIds) },
        onUndoTrash = controller.trash::undo,
        onOpenTrash = controller.trash::open,
        onOpenPublicWall = { openPublicWall(context, state.config.serverBaseUrl, controller) },
        onCloseTrash = controller.trash::close,
        onReloadTrash = controller.trash::load,
        onRestoreFromTrash = controller.trash::restore,
        onPurge = controller.trash::purge,
        onCreateCollection = controller::createCollection,
        onQuickAddClick = {
            photoPickerLauncher.launch(
                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
            )
        },
        onViewerPageChanged = controller::selectViewerMedia,
        onCloseViewer = controller::closeViewer,
        onForwardShare = { media ->
            controller.viewerExport.prepareForwardShare(media) { prepared ->
                try {
                    val chooser = container.forwardShareManager.buildShareChooserIntent(context, prepared)
                    context.startActivity(chooser)
                } catch (err: Exception) {
                    controller.showMessage(err.message ?: "未找到可用的系统分享应用", isError = true)
                }
            }
        },
        copyImageStatus = copyImageStatus,
        onCopyImage = controller.viewerExport::copyImage,
        onSaveToAlbum = { media ->
            if (needsStoragePermission(context)) {
                waitingToSave = media
                storagePermission.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            } else {
                controller.viewerExport.saveToAlbum(media)
            }
        },
        onCopyPublicLink = { media ->
            copyPublicMediaLink(context, state.config.serverBaseUrl, media, controller)
        },
        onToggleVisibility = controller::toggleVisibility,
        onRecognizeText = controller::recognizeText,
        onSaveMetadata = controller::saveMediaMetadata,
        onTrashMedia = { media -> controller.trash.throwAway(setOf(media.id)) },
        clipboardBannerVisible = clipboardBannerVisible,
        clipboardIngestState = clipboardIngestState,
        onWallForegroundEligibleChanged = controller.clipboard::onWallForegroundEligibleChanged,
        onPasteFromBanner = controller.clipboard::pasteFromBanner,
        onDismissPasteBanner = controller.clipboard::dismissBanner,
        onPasteManually = controller.clipboard::pasteManually,
        onToggleIngestVisibility = controller.clipboard::toggleIngestVisibility,
        onToggleIngestCollection = controller.clipboard::toggleIngestCollection,
        onSelectIngestUnorganized = controller.clipboard::selectIngestUnorganized,
        onCreateIngestCollection = controller.clipboard::createIngestCollection,
        onIngestTagsChange = controller.clipboard::updateIngestTags,
        onIngestSourceUrlChange = controller.clipboard::updateIngestSourceUrl,
        onIngestNoteChange = controller.clipboard::updateIngestNote,
        onSubmitIngest = controller.clipboard::submitIngest,
        onDismissIngest = controller.clipboard::dismissIngestSheet,
        updateVersion = updateRelease?.tagName?.removePrefix("v"),
        onDownloadUpdate = { updateRelease?.let { openReleasePage(context, it.htmlUrl, controller) } },
        onDismissUpdate = { controller.update.dismiss() },
    )
}

/**
 * Pure UI shell hosting persistent GalleryHomeScreen + SharedTransitionLayout overlay viewer,
 * PredictiveBackHandler for both viewer and settings, animated bottom sheets, and lifted gridState.
 */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun ShizukuMainContent(
    state: GalleryUiState,
    initialViewerDetailsExpanded: Boolean = false,
    onOpenSearch: () -> Unit = {},
    onCloseSearch: () -> Unit = {},
    onSearchQueryChange: (String) -> Unit = {},
    onOpenSettings: () -> Unit = {},
    onCloseSettings: () -> Unit = {},
    onTestConnection: (String, String) -> Unit = { _, _ -> },
    onSaveSettings: (String, String) -> Unit = { _, _ -> },
    onSelectThemeMode: (ThemeMode) -> Unit = {},
    onClearForwardCache: () -> Unit = {},
    onOpenQueueSheet: () -> Unit = {},
    onCloseQueueSheet: () -> Unit = {},
    onRetryUpload: (String) -> Unit = {},
    onRetryAllFailed: () -> Unit = {},
    onRemoveUpload: (String) -> Unit = {},
    onClearCollectionFilter: () -> Unit = {},
    onOpenCollection: (AdminCollectionDto) -> Unit = {},
    onRetryCollections: () -> Unit = {},
    onRefresh: () -> Unit = {},
    onLoadMore: () -> Unit = {},
    onMediaClick: (AdminMediaDto) -> Unit = {},
    onMediaLongPress: (AdminMediaDto) -> Unit = {},
    onToggleSelectAll: () -> Unit = {},
    onClearSelection: () -> Unit = {},
    onOpenBatchCollection: () -> Unit = {},
    onCloseBatchCollection: () -> Unit = {},
    onConfirmBatchCollections: (List<String>) -> Unit = {},
    onBatchSetVisibility: (MediaVisibility) -> Unit = {},
    onBatchTrash: () -> Unit = {},
    onUndoTrash: () -> Unit = {},
    onOpenTrash: () -> Unit = {},
    onOpenPublicWall: () -> Unit = {},
    onCloseTrash: () -> Unit = {},
    onReloadTrash: () -> Unit = {},
    onRestoreFromTrash: (Set<String>) -> Unit = {},
    onPurge: (Set<String>) -> Unit = {},
    onCreateCollection: (name: String, onCreated: (AdminCollectionDto) -> Unit) -> Unit = { _, _ -> },
    onQuickAddClick: () -> Unit = {},
    onViewerPageChanged: (String) -> Unit = {},
    onCloseViewer: () -> Unit = {},
    onForwardShare: (AdminMediaDto) -> Unit = {},
    copyImageStatus: CopyImageStatus = CopyImageStatus.Idle,
    onCopyImage: (AdminMediaDto) -> Unit = {},
    onSaveToAlbum: (AdminMediaDto) -> Unit = {},
    onCopyPublicLink: (AdminMediaDto) -> Unit = {},
    onToggleVisibility: (AdminMediaDto) -> Unit = {},
    onRecognizeText: (AdminMediaDto) -> Unit = {},
    onSaveMetadata: (
        mediaId: String,
        title: String,
        tagsDraft: String,
        note: String,
        collectionIds: List<String>,
        onSaved: () -> Unit,
    ) -> Unit = { _, _, _, _, _, _ -> },
    onTrashMedia: (AdminMediaDto) -> Unit = {},
    clipboardBannerVisible: Boolean = false,
    clipboardIngestState: ShareIngestUiState? = null,
    onWallForegroundEligibleChanged: (Boolean) -> Unit = {},
    onPasteFromBanner: () -> Unit = {},
    onDismissPasteBanner: () -> Unit = {},
    onPasteManually: () -> Unit = {},
    onToggleIngestVisibility: () -> Unit = {},
    onToggleIngestCollection: (String) -> Unit = {},
    onSelectIngestUnorganized: () -> Unit = {},
    onCreateIngestCollection: (String) -> Unit = {},
    onIngestTagsChange: (String) -> Unit = {},
    onIngestSourceUrlChange: (String) -> Unit = {},
    onIngestNoteChange: (String) -> Unit = {},
    onSubmitIngest: () -> Unit = {},
    onDismissIngest: () -> Unit = {},
    updateVersion: String? = null,
    onDownloadUpdate: () -> Unit = {},
    onDismissUpdate: () -> Unit = {},
) {
    val reducedMotion = rememberReducedMotion()
    val gridState = rememberLazyGridState()
    val uiScope = rememberCoroutineScope()

    var viewerBackProgress by remember { mutableFloatStateOf(0f) }
    var settingsBackProgress by remember { mutableFloatStateOf(0f) }

    // More than a handful is worth a question; fewer can simply be undone.
    var pendingTrashConfirmCount by remember { mutableStateOf<Int?>(null) }

    val ingestOpen = clipboardIngestState != null
    // Kept after a save empties the state, so the sheet slides away instead of vanishing.
    var lastIngest by remember { mutableStateOf<ShareIngestUiState?>(null) }
    SideEffect {
        if (clipboardIngestState != null) {
            lastIngest = clipboardIngestState
        }
    }
    val ingestOnScreen = clipboardIngestState ?: lastIngest
    // A paste's sheet owns back until it is off screen, its exit included: nothing underneath may answer it.
    val ingestShown = ingestOnScreen != null

    // The clipboard is only looked at, and the banner only shown, over a wall nothing else is covering.
    val wallUncovered = state.isMainWallNormal && !ingestShown && pendingTrashConfirmCount == null
    val peekEligible = LocalWindowInfo.current.isWindowFocused && wallUncovered
    LaunchedEffect(peekEligible) { onWallForegroundEligibleChanged(peekEligible) }

    // The wall runs under the status bar and the bar: a picture brought into view stops below both.
    val density = LocalDensity.current
    val barHeightPx = with(density) { WallBarHeight.roundToPx() } + WindowInsets.statusBars.getTop(density)
    val ensureMediaVisibleInGrid: (String) -> Unit = { mediaId ->
        val index = state.wallIndexOf(mediaId)
        if (index >= 0 && gridState.layoutInfo.visibleItemsInfo.none { it.key == mediaId }) {
            uiScope.launch { gridState.scrollToItem(index, scrollOffset = -barHeightPx) }
        }
    }

    val closeViewerWithGridSync: () -> Unit = {
        state.viewerMediaId?.let(ensureMediaVisibleInGrid)
        onCloseViewer()
    }

    // Predictive Back drives live stage scaling on fullscreen viewer before triggering shared exit
    PredictiveBackHandler(
        enabled = state.viewerMediaId != null &&
            !state.showSettings &&
            !state.showTrash &&
            !state.showQueueSheet &&
            !ingestShown,
    ) { progressFlow ->
        try {
            progressFlow.collect { backEvent ->
                viewerBackProgress = backEvent.progress
            }
            // Left where it is: the picture flies back from here, and the next opening starts at 0.
            closeViewerWithGridSync()
        } catch (_: CancellationException) {
            viewerBackProgress = 0f
        }
    }

    // Predictive Back drives horizontal slide preview on Settings before dismissing
    PredictiveBackHandler(
        enabled = state.showSettings && !state.showTrash && !state.showQueueSheet && !ingestShown,
    ) { progressFlow ->
        try {
            progressFlow.collect { backEvent ->
                settingsBackProgress = backEvent.progress
            }
            settingsBackProgress = 0f
            onCloseSettings()
        } catch (_: CancellationException) {
            settingsBackProgress = 0f
        }
    }

    BackHandler(
        enabled = state.isSelectionMode &&
            state.viewerMediaId == null &&
            !state.showSettings &&
            !state.showQueueSheet &&
            !state.showBatchCollectionSheet &&
            !ingestShown,
    ) {
        onClearSelection()
    }
    BackHandler(
        enabled = state.searchActive &&
            state.viewerMediaId == null &&
            !state.isSelectionMode &&
            !state.showSettings &&
            !state.showQueueSheet &&
            !ingestShown,
    ) {
        onCloseSearch()
    }
    BackHandler(
        enabled = state.selectedCollection != null &&
            state.viewerMediaId == null &&
            !state.isSelectionMode &&
            !state.searchActive &&
            !state.showSettings &&
            !state.showQueueSheet &&
            !ingestShown,
    ) {
        onClearCollectionFilter()
    }

    val isViewerOpen = state.viewerMediaId != null
    LaunchedEffect(isViewerOpen) {
        if (isViewerOpen) {
            viewerBackProgress = 0f
        }
    }
    val colors = ShizukuTheme.colors
    val isCoveredByFullscreen = isViewerOpen || state.showSettings || state.showTrash
    val viewerTransitionMs = if (reducedMotion) ShizukuTokens.MOTION_REDUCED_MS else ShizukuTokens.MOTION_FULLSCREEN_MS
    val feedbackMs = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.wall),
    ) {
        SharedTransitionLayout {
            Box(modifier = Modifier.fillMaxSize()) {
                // Keep GalleryHomeScreen permanently composed underneath so grid scroll offset and
                // shared element targets never reset; hide semantics/focus while fullscreen overlay is up.
                val backgroundModifier = if (isCoveredByFullscreen) {
                    Modifier
                        .fillMaxSize()
                        .focusProperties { canFocus = false }
                        .clearAndSetSemantics {}
                } else {
                    Modifier.fillMaxSize()
                }
                Box(modifier = backgroundModifier) {
                    GalleryHomeScreen(
                        state = state,
                        gridState = gridState,
                        sharedTransitionScope = this@SharedTransitionLayout,
                        isViewerOpen = isViewerOpen,
                        reducedMotion = reducedMotion,
                        onOpenSearch = onOpenSearch,
                        onCloseSearch = onCloseSearch,
                        onSearchQueryChange = onSearchQueryChange,
                        onOpenSettings = onOpenSettings,
                        onOpenTrash = onOpenTrash,
                        onOpenPublicWall = onOpenPublicWall,
                        onOpenQueueSheet = onOpenQueueSheet,
                        onClearCollectionFilter = onClearCollectionFilter,
                        onOpenCollection = onOpenCollection,
                        onRetryCollections = onRetryCollections,
                        onRefresh = onRefresh,
                        onLoadMore = onLoadMore,
                        onMediaClick = onMediaClick,
                        onMediaLongPress = onMediaLongPress,
                        onToggleSelectAll = onToggleSelectAll,
                        onClearSelection = onClearSelection,
                        onBatchCollect = onOpenBatchCollection,
                        onBatchSetVisibility = onBatchSetVisibility,
                        onBatchTrash = {
                            if (state.selectedMediaIds.size > ASK_ABOVE) {
                                pendingTrashConfirmCount = state.selectedMediaIds.size
                            } else {
                                onBatchTrash()
                            }
                        },
                        onQuickAddClick = onQuickAddClick,
                        onCreateCollection = { name -> onCreateCollection(name, onOpenCollection) },
                        pasteBannerVisible = clipboardBannerVisible && wallUncovered,
                        onPasteFromBanner = onPasteFromBanner,
                        onDismissPasteBanner = onDismissPasteBanner,
                        onPasteManually = onPasteManually,
                        updateVersion = updateVersion.takeIf { wallUncovered },
                        onDownloadUpdate = onDownloadUpdate,
                        onDismissUpdate = onDismissUpdate,
                    )
                }

                AnimatedVisibility(
                    visible = isViewerOpen,
                    enter = fadeIn(tween(viewerTransitionMs, easing = ShizukuTokens.ContinuityEasing)),
                    exit = fadeOut(tween(viewerTransitionMs, easing = ShizukuTokens.ContinuityEasing)),
                    label = "viewerOverlayVisibility",
                ) {
                    DisposableEffect(Unit) { onDispose { viewerBackProgress = 0f } }
                    MediaViewerScreen(
                        items = state.mediaItems,
                        initialMediaId = state.viewerMediaId.orEmpty(),
                        total = state.wallTotal ?: state.mediaItems.size,
                        collections = state.collections,
                        serverBaseUrl = state.config.serverBaseUrl,
                        previewBitmaps = state.previewBitmaps,
                        isMutating = state.isMutating,
                        isForwarding = state.isForwarding,
                        isSavingToAlbum = state.isSavingToAlbum,
                        copyImageStatus = copyImageStatus,
                        isRecognizing = state.isRecognizing,
                        predictiveBackProgress = { viewerBackProgress },
                        reducedMotion = reducedMotion,
                        sharedTransitionScope = this@SharedTransitionLayout,
                        animatedVisibilityScope = this@AnimatedVisibility,
                        initialDetailsExpanded = initialViewerDetailsExpanded,
                        onPageChanged = { newMediaId ->
                            ensureMediaVisibleInGrid(newMediaId)
                            onViewerPageChanged(newMediaId)
                        },
                        onClose = closeViewerWithGridSync,
                        onForwardShare = onForwardShare,
                        onCopyImage = onCopyImage,
                        onSaveToAlbum = onSaveToAlbum,
                        onCopyPublicLink = onCopyPublicLink,
                        onToggleVisibility = onToggleVisibility,
                        onRecognizeText = onRecognizeText,
                        onCreateCollection = onCreateCollection,
                        onSaveMetadata = onSaveMetadata,
                        onTrash = onTrashMedia,
                    )
                }
            }
        }

        SidePage(visible = state.showSettings, reducedMotion = reducedMotion) {
            ShizukuSettingsScreen(
                config = state.config,
                themeMode = state.themeMode,
                connectionTest = state.connectionTest,
                queueSize = state.actionableQueueItems.size,
                forwardCacheBytes = state.forwardCacheBytes,
                onBack = onCloseSettings,
                onTestConnection = onTestConnection,
                onSave = onSaveSettings,
                onSelectThemeMode = onSelectThemeMode,
                onClearForwardCache = onClearForwardCache,
                onOpenQueueSheet = onOpenQueueSheet,
                onOpenTrash = onOpenTrash,
                modifier = Modifier.graphicsLayer {
                    if (!reducedMotion && settingsBackProgress > 0f) {
                        translationX = size.width * settingsBackProgress * 0.28f
                    }
                },
            )
        }

        BackHandler(enabled = state.showTrash && !ingestShown) { onCloseTrash() }
        SidePage(visible = state.showTrash, reducedMotion = reducedMotion) {
            TrashScreen(
                trash = state.trash,
                serverBaseUrl = state.config.serverBaseUrl,
                previewBitmaps = state.previewBitmaps,
                isMutating = state.isMutating,
                onBack = onCloseTrash,
                onReload = onReloadTrash,
                onRestore = onRestoreFromTrash,
                onPurge = onPurge,
            )
        }

        if (state.showQueueSheet) {
            UploadQueueSheet(
                items = state.actionableQueueItems,
                previewBitmaps = state.previewBitmaps,
                onDismiss = onCloseQueueSheet,
                onRetryItem = onRetryUpload,
                onRetryAllFailed = onRetryAllFailed,
                onRemoveItem = onRemoveUpload,
            )
        }

        if (state.showBatchCollectionSheet) {
            BatchCollectionPickerSheet(
                collections = state.collections,
                selectedMediaCount = state.selectedMediaIds.size,
                collectionsError = state.collectionsError,
                isLoading = state.collectionsLoading,
                onRetryCollections = onRetryCollections,
                onDismiss = onCloseBatchCollection,
                onConfirm = onConfirmBatchCollections,
                onCreateCollection = onCreateCollection,
            )
        }

        pendingTrashConfirmCount?.let { count ->
            ChoiceSheet(
                title = "把 $count 张图片移入回收站？",
                primary = "移入回收站",
                danger = true,
                onPrimary = onBatchTrash,
                onClosed = { pendingTrashConfirmCount = null },
            )
        }

        ingestOnScreen?.let { shown ->
            ShareIngestSheet(
                state = shown,
                visible = ingestOpen,
                onDismiss = {
                    lastIngest = null
                    // Already empty when a save closed it; only a sheet left without saving is cancelled.
                    if (ingestOpen) {
                        onDismissIngest()
                    }
                },
                onToggleVisibility = onToggleIngestVisibility,
                onToggleCollection = onToggleIngestCollection,
                onSelectUnorganized = onSelectIngestUnorganized,
                onCreateCollection = onCreateIngestCollection,
                onTagsChange = onIngestTagsChange,
                onSourceUrlChange = onIngestSourceUrlChange,
                onNoteChange = onIngestNoteChange,
                onSubmit = onSubmitIngest,
            )
        }

        AnimatedContent(
            targetState = state.feedback,
            modifier = Modifier
                .align(Alignment.TopCenter)
                .statusBarsPadding()
                // Below the top bar, so it never covers half a word.
                .padding(top = WallBarHeight, start = ShizukuTokens.Space24, end = ShizukuTokens.Space24),
            transitionSpec = { fadeIn(tween(feedbackMs)) togetherWith fadeOut(tween(feedbackMs)) },
            label = "feedback",
        ) { feedback ->
            if (feedback != null) {
                Row(
                    modifier = Modifier
                        .padding(ShizukuTokens.Space16)
                        .floatShadow(12.dp)
                        .background(colors.surface, ShizukuTokens.ShapeMenu)
                        .border(1.dp, colors.separator, ShizukuTokens.ShapeMenu)
                        .heightIn(min = 48.dp)
                        .padding(start = ShizukuTokens.Space16, end = if (feedback.canUndo) 0.dp else ShizukuTokens.Space16),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = feedback.message,
                        style = MaterialTheme.typography.labelLarge,
                        color = if (feedback.isError) colors.danger else colors.ink,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .weight(1f, fill = false)
                            .padding(vertical = ShizukuTokens.Space12),
                    )
                    if (feedback.canUndo) {
                        TextAction(label = "撤销", onClick = onUndoTrash)
                    }
                }
            }
        }
    }
}

/** A full page that comes in from the right. */
@Composable
private fun SidePage(visible: Boolean, reducedMotion: Boolean, content: @Composable () -> Unit) {
    val motion = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)
    val fade = tween<Float>(motion, easing = ShizukuTokens.ContinuityEasing)
    val slide = tween<IntOffset>(motion, easing = ShizukuTokens.ContinuityEasing)
    AnimatedVisibility(
        visible = visible,
        enter = if (reducedMotion) fadeIn(fade) else slideInHorizontally(slide) { it } + fadeIn(fade),
        exit = if (reducedMotion) fadeOut(fade) else slideOutHorizontally(slide) { it } + fadeOut(fade),
        label = "sidePage",
    ) {
        content()
    }
}

private const val FEEDBACK_MS = 2800L
private const val UNDO_MS = 5000L
private const val ASK_ABOVE = 10

private fun copyPublicMediaLink(
    context: Context,
    serverBaseUrl: String,
    media: AdminMediaDto,
    controller: GalleryController,
) {
    if (media.visibility != "public") {
        controller.showMessage("仅已公开的图片可复制公开链接", isError = true)
        return
    }
    try {
        val publicUrl = ShizukuApiClient.buildPublicMediaUrl(serverBaseUrl, media.id)
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        clipboard?.setPrimaryClip(ClipData.newPlainText("Shizuku 公开链接", publicUrl))
        controller.showMessage("已复制公开链接")
    } catch (err: Exception) {
        controller.showMessage(err.message ?: "复制公开链接失败", isError = true)
    }
}

private fun openPublicWall(context: Context, serverBaseUrl: String, controller: GalleryController) {
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("${ServerUrlNormalizer.normalize(serverBaseUrl)}/")))
    } catch (_: ActivityNotFoundException) {
        controller.showMessage("没有能打开网页的应用", isError = true)
    }
}

/** Remembers the tag only once the page really opened, so a phone without a browser keeps the row. */
private fun openReleasePage(context: Context, url: String, controller: GalleryController) {
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        controller.update.dismiss()
    } catch (_: ActivityNotFoundException) {
        controller.showMessage("没有能打开网页的应用", isError = true)
    }
}
