package app.shizuku.gallery.ui.gallery

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.PredictiveBackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.staggeredgrid.rememberLazyStaggeredGridState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ShizukuContainer
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.ui.settings.BatchCollectionPickerSheet
import app.shizuku.gallery.ui.settings.ShizukuSettingsScreen
import app.shizuku.gallery.ui.settings.UploadQueueSheet
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuTokens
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

    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia(maxItems = 20),
    ) { uris ->
        if (uris.isNotEmpty()) {
            controller.enqueuePickedPhotos(context, uris)
        }
    }

    LaunchedEffect(state.feedback) {
        if (state.feedback != null) {
            delay(2800L)
            controller.dismissFeedback()
        }
    }

    ShizukuMainContent(
        state = state,
        onSelectTab = controller::selectTab,
        onOpenSearch = controller::openSearch,
        onCloseSearch = controller::closeSearch,
        onSearchQueryChange = controller::updateSearchQuery,
        onOpenSettings = controller::openSettings,
        onCloseSettings = controller::closeSettings,
        onTestConnection = controller::testConnection,
        onSaveSettings = controller::saveSettings,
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
        onSelectAll = controller::selectAllVisible,
        onClearSelection = controller::clearSelection,
        onOpenBatchCollection = controller::openBatchCollectionPicker,
        onCloseBatchCollection = controller::closeBatchCollectionPicker,
        onConfirmBatchCollections = controller::batchAddCollections,
        onBatchSetVisibility = controller::batchSetVisibility,
        onBatchTrash = controller::batchTrash,
        onQuickAddClick = {
            photoPickerLauncher.launch(
                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
            )
        },
        onViewerPageChanged = controller::selectViewerMedia,
        onCloseViewer = controller::closeViewer,
        onForwardShare = { media ->
            controller.prepareForwardShare(media) { prepared ->
                try {
                    val chooser = container.forwardShareManager.buildShareChooserIntent(context, prepared)
                    context.startActivity(chooser)
                } catch (err: Exception) {
                    controller.showMessage(err.message ?: "未找到可用的系统分享应用", isError = true)
                }
            }
        },
        onCopyPublicLink = { media ->
            copyPublicMediaLink(context, state.config.serverBaseUrl, media, controller)
        },
        onToggleVisibility = controller::toggleVisibility,
        onSaveMetadata = controller::saveMediaMetadata,
        onTrashMedia = { media -> controller.trashMedia(media.id) },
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
    onSelectTab: (GalleryTab) -> Unit = {},
    onOpenSearch: () -> Unit = {},
    onCloseSearch: () -> Unit = {},
    onSearchQueryChange: (String) -> Unit = {},
    onOpenSettings: () -> Unit = {},
    onCloseSettings: () -> Unit = {},
    onTestConnection: (String, String) -> Unit = { _, _ -> },
    onSaveSettings: (String, String) -> Unit = { _, _ -> },
    onClearForwardCache: () -> Unit = {},
    onOpenQueueSheet: () -> Unit = {},
    onCloseQueueSheet: () -> Unit = {},
    onRetryUpload: (String) -> Unit = {},
    onRetryAllFailed: () -> Unit = {},
    onRemoveUpload: (String) -> Unit = {},
    onClearCollectionFilter: () -> Unit = {},
    onOpenCollection: (app.shizuku.gallery.core.network.AdminCollectionDto) -> Unit = {},
    onRetryCollections: () -> Unit = {},
    onRefresh: () -> Unit = {},
    onLoadMore: () -> Unit = {},
    onMediaClick: (AdminMediaDto) -> Unit = {},
    onMediaLongPress: (AdminMediaDto) -> Unit = {},
    onSelectAll: () -> Unit = {},
    onClearSelection: () -> Unit = {},
    onOpenBatchCollection: () -> Unit = {},
    onCloseBatchCollection: () -> Unit = {},
    onConfirmBatchCollections: (List<String>) -> Unit = {},
    onBatchSetVisibility: (app.shizuku.gallery.core.ingest.MediaVisibility) -> Unit = {},
    onBatchTrash: () -> Unit = {},
    onQuickAddClick: () -> Unit = {},
    onViewerPageChanged: (String) -> Unit = {},
    onCloseViewer: () -> Unit = {},
    onForwardShare: (AdminMediaDto) -> Unit = {},
    onCopyPublicLink: (AdminMediaDto) -> Unit = {},
    onToggleVisibility: (AdminMediaDto) -> Unit = {},
    onSaveMetadata: (
        mediaId: String,
        title: String,
        tagsDraft: String,
        note: String,
        collectionIds: List<String>,
        onSaved: () -> Unit,
    ) -> Unit = { _, _, _, _, _, _ -> },
    onTrashMedia: (AdminMediaDto) -> Unit = {},
) {
    val reducedMotion = rememberGalleryReducedMotion()
    val gridState = rememberLazyStaggeredGridState()
    val uiScope = rememberCoroutineScope()

    var viewerBackProgress by remember { mutableFloatStateOf(0f) }
    var settingsBackProgress by remember { mutableFloatStateOf(0f) }

    // Retain the active viewer media ID across AnimatedVisibility exit so the shared element
    // stays mounted and settles cleanly back into its underlying masonry slot.
    var retainedViewerMediaId by rememberSaveable { mutableStateOf(state.viewerMediaId) }
    LaunchedEffect(state.viewerMediaId) {
        if (state.viewerMediaId != null) {
            retainedViewerMediaId = state.viewerMediaId
        }
    }

    val ensureMediaVisibleInGrid: (String) -> Unit = { mediaId ->
        val index = state.mediaItems.indexOfFirst { it.id == mediaId }
        if (index >= 0) {
            val isVisible = gridState.layoutInfo.visibleItemsInfo.any { it.index == index }
            if (!isVisible) {
                uiScope.launch { gridState.scrollToItem(index) }
            }
        }
    }

    val closeViewerWithGridSync: () -> Unit = {
        (state.viewerMediaId ?: retainedViewerMediaId)?.let(ensureMediaVisibleInGrid)
        onCloseViewer()
    }

    // Predictive Back drives live stage scaling on fullscreen viewer before triggering shared exit
    PredictiveBackHandler(enabled = state.viewerMediaId != null && !state.showSettings) { progressFlow ->
        try {
            progressFlow.collect { backEvent ->
                viewerBackProgress = backEvent.progress
            }
            viewerBackProgress = 0f
            closeViewerWithGridSync()
        } catch (_: CancellationException) {
            viewerBackProgress = 0f
        }
    }

    // Predictive Back drives horizontal slide preview on Settings before dismissing
    PredictiveBackHandler(enabled = state.showSettings) { progressFlow ->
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

    BackHandler(enabled = state.isSelectionMode && state.viewerMediaId == null && !state.showSettings && !state.showQueueSheet && !state.showBatchCollectionSheet) {
        onClearSelection()
    }
    BackHandler(
        enabled = state.searchActive &&
            state.viewerMediaId == null &&
            !state.isSelectionMode &&
            !state.showSettings &&
            !state.showQueueSheet,
    ) {
        onCloseSearch()
    }
    BackHandler(
        enabled = state.selectedCollection != null &&
            state.viewerMediaId == null &&
            !state.isSelectionMode &&
            !state.searchActive &&
            !state.showSettings &&
            !state.showQueueSheet,
    ) {
        onClearCollectionFilter()
    }

    val isViewerOpen = state.viewerMediaId != null
    val isCoveredByFullscreen = isViewerOpen || state.showSettings
    val viewerTransitionMs = if (reducedMotion) ShizukuTokens.MOTION_REDUCED_MS else ShizukuTokens.MOTION_FULLSCREEN_MS
    val settingsTransitionMs = if (reducedMotion) ShizukuTokens.MOTION_REDUCED_MS else ShizukuTokens.MOTION_MENU_MS

    Box(modifier = Modifier.fillMaxSize()) {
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
                        onSelectTab = onSelectTab,
                        onOpenSearch = onOpenSearch,
                        onCloseSearch = onCloseSearch,
                        onSearchQueryChange = onSearchQueryChange,
                        onOpenSettings = onOpenSettings,
                        onOpenQueueSheet = onOpenQueueSheet,
                        onClearCollectionFilter = onClearCollectionFilter,
                        onOpenCollection = onOpenCollection,
                        onRetryCollections = onRetryCollections,
                        onRefresh = onRefresh,
                        onLoadMore = onLoadMore,
                        onMediaClick = onMediaClick,
                        onMediaLongPress = onMediaLongPress,
                        onSelectAll = onSelectAll,
                        onClearSelection = onClearSelection,
                        onBatchCollect = onOpenBatchCollection,
                        onBatchSetVisibility = onBatchSetVisibility,
                        onBatchTrash = onBatchTrash,
                        onQuickAddClick = onQuickAddClick,
                    )
                }

                AnimatedVisibility(
                    visible = isViewerOpen,
                    enter = fadeIn(tween(viewerTransitionMs, easing = ShizukuTokens.ContinuityEasing)),
                    exit = fadeOut(tween(viewerTransitionMs, easing = ShizukuTokens.ContinuityEasing)),
                    label = "viewerOverlayVisibility",
                ) {
                    val activeMediaId = retainedViewerMediaId ?: state.mediaItems.firstOrNull()?.id.orEmpty()
                    MediaViewerScreen(
                        items = state.mediaItems,
                        initialMediaId = activeMediaId,
                        collections = state.collections,
                        serverBaseUrl = state.config.serverBaseUrl,
                        previewBitmaps = state.previewBitmaps,
                        isMutating = state.isMutating,
                        isForwarding = state.isForwarding,
                        predictiveBackProgress = viewerBackProgress,
                        reducedMotion = reducedMotion,
                        sharedTransitionScope = this@SharedTransitionLayout,
                        animatedVisibilityScope = this@AnimatedVisibility,
                        initialDetailsExpanded = initialViewerDetailsExpanded,
                        onPageChanged = { newMediaId ->
                            retainedViewerMediaId = newMediaId
                            ensureMediaVisibleInGrid(newMediaId)
                            onViewerPageChanged(newMediaId)
                        },
                        onClose = closeViewerWithGridSync,
                        onForwardShare = onForwardShare,
                        onCopyPublicLink = onCopyPublicLink,
                        onToggleVisibility = onToggleVisibility,
                        onSaveMetadata = onSaveMetadata,
                        onTrash = onTrashMedia,
                    )
                }
            }
        }

        // Settings transitions horizontally on ContinuityEasing (or 150ms fade when reducedMotion)
        AnimatedVisibility(
            visible = state.showSettings,
            enter = if (reducedMotion) {
                fadeIn(tween(settingsTransitionMs, easing = ShizukuTokens.ContinuityEasing))
            } else {
                slideInHorizontally(
                    animationSpec = tween(settingsTransitionMs, easing = ShizukuTokens.ContinuityEasing),
                    initialOffsetX = { it },
                ) + fadeIn(tween(settingsTransitionMs, easing = ShizukuTokens.ContinuityEasing))
            },
            exit = if (reducedMotion) {
                fadeOut(tween(settingsTransitionMs, easing = ShizukuTokens.ContinuityEasing))
            } else {
                slideOutHorizontally(
                    animationSpec = tween(settingsTransitionMs, easing = ShizukuTokens.ContinuityEasing),
                    targetOffsetX = { it },
                ) + fadeOut(tween(settingsTransitionMs, easing = ShizukuTokens.ContinuityEasing))
            },
            label = "settingsSlideVisibility",
        ) {
            ShizukuSettingsScreen(
                config = state.config,
                connectionTest = state.connectionTest,
                onBack = onCloseSettings,
                onTestConnection = onTestConnection,
                onSave = onSaveSettings,
                onClearForwardCache = onClearForwardCache,
                modifier = Modifier.graphicsLayer {
                    if (!reducedMotion && settingsBackProgress > 0f) {
                        translationX = size.width * settingsBackProgress * 0.28f
                    }
                },
            )
        }

        if (state.showQueueSheet) {
            UploadQueueSheet(
                items = state.actionableQueueItems,
                reducedMotion = reducedMotion,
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
                reducedMotion = reducedMotion,
                onRetryCollections = onRetryCollections,
                onDismiss = onCloseBatchCollection,
                onConfirm = onConfirmBatchCollections,
            )
        }

        // Subtle solid #FFFFFF feedback pill near top bar
        val feedback = state.feedback
        if (feedback != null) {
            Surface(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .statusBarsPadding()
                    .padding(top = 64.dp, start = ShizukuTokens.Space24, end = ShizukuTokens.Space24),
                shape = ShizukuTokens.ShapePill,
                color = ShizukuColors.SurfacePanel,
                border = BorderStroke(
                    width = 1.dp,
                    color = if (feedback.isError) ShizukuColors.Danger.copy(alpha = 0.35f) else ShizukuColors.Separator,
                ),
            ) {
                Text(
                    text = feedback.message,
                    style = MaterialTheme.typography.labelLarge,
                    color = if (feedback.isError) ShizukuColors.Danger else ShizukuColors.TextPrimary,
                    modifier = Modifier.padding(horizontal = ShizukuTokens.Space16, vertical = ShizukuTokens.Space8),
                )
            }
        }
    }
}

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

@Composable
private fun rememberGalleryReducedMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        Settings.Global.getFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1f,
        ) == 0f
    }
}
