package app.shizuku.gallery.ui.gallery

import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.update.UpdateState
import app.shizuku.gallery.ui.components.bottomSafeInsets
import app.shizuku.gallery.ui.components.bottomSafePadding
import app.shizuku.gallery.ui.theme.LocalPrintsBackdrop
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import com.kyant.backdrop.backdrops.layerBackdrop
import com.kyant.backdrop.backdrops.rememberLayerBackdrop
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState

@OptIn(ExperimentalSharedTransitionApi::class, ExperimentalMaterial3Api::class)
@Composable
fun GalleryHomeScreen(
    state: GalleryUiState,
    gridState: LazyGridState,
    sharedTransitionScope: SharedTransitionScope,
    isViewerOpen: Boolean,
    reducedMotion: Boolean,
    onOpenSearch: () -> Unit,
    onCloseSearch: () -> Unit,
    onSearchQueryChange: (String) -> Unit,
    onOpenSettings: () -> Unit,
    onOpenTrash: () -> Unit,
    onOpenPublicWall: () -> Unit,
    onOpenQueueSheet: () -> Unit,
    onClearCollectionFilter: () -> Unit,
    onOpenCollection: (AdminCollectionDto) -> Unit,
    onRetryCollections: () -> Unit,
    onRefresh: () -> Unit,
    onLoadMore: () -> Unit,
    onMediaClick: (AdminMediaDto) -> Unit,
    onMediaLongPress: (AdminMediaDto) -> Unit,
    onToggleSelectAll: () -> Unit,
    onClearSelection: () -> Unit,
    onBatchCollect: () -> Unit,
    onBatchSetVisibility: (MediaVisibility) -> Unit,
    onBatchTrash: () -> Unit,
    onQuickAddClick: () -> Unit,
    onCreateCollection: (name: String, onCreated: (AdminCollectionDto) -> Unit) -> Unit,
    pasteBannerVisible: Boolean,
    onPasteFromBanner: () -> Unit,
    onDismissPasteBanner: () -> Unit,
    onPasteManually: () -> Unit,
    update: UpdateState,
    onProceedUpdate: () -> Unit,
    onDismissUpdate: () -> Unit,
) {
    // Reset scroll once the target wall's data is actually shown, avoiding a visible jump on stale items.
    val wall = state.loaded?.let { "${it.collectionId}|${it.query}" }
        ?: "${state.selectedCollection?.id}|${state.searchQuery}"
    var shownWall by rememberSaveable { mutableStateOf(wall) }
    LaunchedEffect(wall) {
        if (shownWall != wall) {
            shownWall = wall
            gridState.scrollToItem(0)
        }
    }
    var contentsShown by rememberSaveable { mutableStateOf(false) }
    // The table of contents is for the wall as it is: searching or choosing closes it.
    LaunchedEffect(state.searchActive, state.isSelectionMode) {
        if (state.searchActive || state.isSelectionMode) contentsShown = false
    }
    val haze = rememberHazeState()
    val onWall = animateFloatAsState(
        targetValue = if (isViewerOpen) 0f else 1f,
        animationSpec = tween(ShizukuTokens.motion(ShizukuTokens.MOTION_FULLSCREEN_MS, reducedMotion), easing = ShizukuTokens.ContinuityEasing),
        label = "dockOnWall",
    )
    val prints = rememberLayerBackdrop()
    val dockBottom = bottomSafeInsets.asPaddingValues().calculateBottomPadding() + DockLift
    val dock = DockPlace(start = ShizukuTokens.Space12, end = ShizukuTokens.Space12 + DockRowHeight + DockDropGap, bottom = dockBottom)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ShizukuTheme.colors.wall),
    ) {
        val pull = rememberPullToRefreshState()
        PullToRefreshBox(
            isRefreshing = state.isRefreshing,
            onRefresh = onRefresh,
            state = pull,
            indicator = {
                PullToRefreshDefaults.Indicator(
                    state = pull,
                    isRefreshing = state.isRefreshing,
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .statusBarsPadding()
                        .padding(top = WallBarHeight),
                )
            },
            modifier = Modifier
                .fillMaxSize()
                .clipToBounds(),
        ) {
            // The wall runs edge to edge under both bars: they blur and bend what passes under them.
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .layerBackdrop(prints)
                    .hazeSource(haze),
            ) {
                val notice = @Composable {
                    state.wallNotice?.let {
                        WallNoticeContent(
                            notice = it,
                            onOpenSettings = onOpenSettings,
                            onRetry = onRefresh,
                            onQuickAddClick = onQuickAddClick,
                            onCloseSearch = onCloseSearch,
                        )
                    }
                    Unit
                }
                if (state.wallNotice != null && state.wallUploads.isEmpty()) {
                    EmptyWall(
                        opening = { WallOpening(state) },
                        notice = notice,
                    )
                } else {
                    GalleryWall(
                        state = state,
                        gridState = gridState,
                        sharedTransitionScope = sharedTransitionScope,
                        isViewerOpen = isViewerOpen,
                        reducedMotion = reducedMotion,
                        onOpenQueueSheet = onOpenQueueSheet,
                        notice = notice,
                        onLoadMore = onLoadMore,
                        onMediaClick = onMediaClick,
                        onMediaLongPress = onMediaLongPress,
                    )
                }
            }
        }
        WallBar(
            state = state,
            haze = haze,
            level = { gridState.seenFraction() },
            onToggleSelectAll = onToggleSelectAll,
            onClearSelection = onClearSelection,
            onOpenSettings = onOpenSettings,
            onOpenQueueSheet = onOpenQueueSheet,
        )

        if (state.config.isConfigured) {
            CompositionLocalProvider(LocalPrintsBackdrop provides prints) {
                GalleryDock(
                    state = state,
                    reducedMotion = reducedMotion,
                    onOpenContents = { contentsShown = true },
                    onOpenSearch = onOpenSearch,
                    onCloseSearch = onCloseSearch,
                    onSearchQueryChange = onSearchQueryChange,
                    onQuickAddClick = onQuickAddClick,
                    onBatchCollect = onBatchCollect,
                    onBatchSetVisibility = onBatchSetVisibility,
                    onBatchTrash = onBatchTrash,
                    pasteBannerVisible = pasteBannerVisible,
                    onPasteFromBanner = onPasteFromBanner,
                    onDismissPasteBanner = onDismissPasteBanner,
                    onPasteManually = onPasteManually,
                    update = update,
                    onProceedUpdate = onProceedUpdate,
                    onDismissUpdate = onDismissUpdate,
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .bottomSafePadding()
                        .imePadding()
                        .padding(start = ShizukuTokens.Space12, end = ShizukuTokens.Space12, bottom = DockLift)
                        // A picture flying to or from the viewer passes under the dock, not over it; on the way the
                        // dock fades with the wall it floats on.
                        .then(with(sharedTransitionScope) { Modifier.renderInSharedTransitionScopeOverlay(zIndexInOverlay = 1f) })
                        // Faded without an offscreen buffer: one would be cut to the dock's bounds and take the
                        // glass's shadow, which lies outside them, away until the fade is over.
                        .graphicsLayer {
                            alpha = onWall.value
                            compositingStrategy = CompositingStrategy.ModulateAlpha
                        }
                        // Under the table of contents the dock's glass stays, for the sheet to grow out of.
                        .then(if (contentsShown) Modifier.clearAndSetSemantics {} else Modifier),
                )
            }
            WallContents(
                shown = contentsShown,
                state = state,
                dock = dock,
                reducedMotion = reducedMotion,
                onDismiss = { contentsShown = false },
                onShowAll = onClearCollectionFilter,
                onOpenCollection = onOpenCollection,
                onRetryCollections = onRetryCollections,
                onCreateCollection = onCreateCollection,
                onOpenTrash = onOpenTrash,
                onOpenSettings = onOpenSettings,
                onOpenPublicWall = onOpenPublicWall,
            )
        }
    }
}

/** The dock's bottom edge above the gesture bar. */
private val DockLift = 4.dp

/** How much of the wall has been seen, for the water line: 0 at the top, 1 at the bottom. */
private fun LazyGridState.seenFraction(): Float {
    val info = layoutInfo
    val visible = info.visibleItemsInfo
    if (visible.isEmpty() || (!canScrollForward && !canScrollBackward)) return if (visible.isEmpty()) 0f else 1f
    if (!canScrollForward) return 1f
    val first = visible.first()
    val passed = firstVisibleItemIndex + firstVisibleItemScrollOffset / first.size.height.coerceAtLeast(1).toFloat()
    return passed / (info.totalItemsCount - visible.size).coerceAtLeast(1)
}
