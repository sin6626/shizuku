package app.shizuku.gallery.ui.gallery

import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.components.bottomSafePadding
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import kotlin.math.abs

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
    onCreateCollection: (String) -> Unit,
    pasteBannerVisible: Boolean,
    onPasteFromBanner: () -> Unit,
    onDismissPasteBanner: () -> Unit,
    onPasteManually: () -> Unit,
    updateVersion: String?,
    onDownloadUpdate: () -> Unit,
    onDismissUpdate: () -> Unit,
) {
    // Reset scroll once the target wall's data is actually shown, avoiding a visible jump on stale items.
    val wall = state.loaded?.let { "${it.collectionId}|${it.query}" }
        ?: "${state.selectedCollection?.id}|${state.searchQuery}"
    var shownWall by rememberSaveable { mutableStateOf(wall) }
    val bar = remember(gridState) { WallBarScroll(atTop = { gridState.firstVisibleItemIndex == 0 }) }
    LaunchedEffect(wall) {
        if (shownWall != wall) {
            shownWall = wall
            bar.isShown = true
            gridState.scrollToItem(0)
        }
    }
    val barShown = animateFloatAsState(
        // A wall too short to scroll can never be scrolled to bring the bar back.
        targetValue = if (bar.isShown || state.wallNotice != null || !gridState.canScrollBackward) 1f else 0f,
        animationSpec = tween(
            ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion),
            easing = ShizukuTokens.ContinuityEasing,
        ),
        label = "wallBar",
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ShizukuTheme.colors.wall)
            .statusBarsPadding(),
    ) {
        PullToRefreshBox(
            isRefreshing = state.isRefreshing,
            onRefresh = onRefresh,
            modifier = Modifier
                .fillMaxSize()
                .clipToBounds(),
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
                    modifier = Modifier.nestedScroll(bar),
                )
            }
            WallBar(
                state = state,
                onOpenSettings = onOpenSettings,
                onOpenQueueSheet = onOpenQueueSheet,
                modifier = Modifier.graphicsLayer { translationY = -size.height * (1f - barShown.value) },
            )
        }

        if (state.config.isConfigured) {
            GalleryDock(
                state = state,
                reducedMotion = reducedMotion,
                onOpenSearch = onOpenSearch,
                onCloseSearch = onCloseSearch,
                onSearchQueryChange = onSearchQueryChange,
                onShowAll = onClearCollectionFilter,
                onOpenCollection = onOpenCollection,
                onRetryCollections = onRetryCollections,
                onQuickAddClick = onQuickAddClick,
                onToggleSelectAll = onToggleSelectAll,
                onClearSelection = onClearSelection,
                onBatchCollect = onBatchCollect,
                onBatchSetVisibility = onBatchSetVisibility,
                onBatchTrash = onBatchTrash,
                onCreateCollection = onCreateCollection,
                pasteBannerVisible = pasteBannerVisible,
                onPasteFromBanner = onPasteFromBanner,
                onDismissPasteBanner = onDismissPasteBanner,
                onPasteManually = onPasteManually,
                updateVersion = updateVersion,
                onDownloadUpdate = onDownloadUpdate,
                onDismissUpdate = onDismissUpdate,
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .bottomSafePadding()
                    .imePadding()
                    .padding(ShizukuTokens.Space12),
            )
        }
    }
}

/** The bar leaves on the way down and is back with the first move up. It never covers a wall shown from the top. */
private class WallBarScroll(private val atTop: () -> Boolean) : NestedScrollConnection {
    var isShown by mutableStateOf(true)
    private var travel = 0f

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        // A finger at rest trembles: only a real stretch in one direction counts.
        travel = if (travel * consumed.y < 0f) consumed.y else travel + consumed.y
        if (atTop()) {
            isShown = true
        } else if (abs(travel) > TREMBLE_PX) {
            isShown = travel > 0f
        }
        return Offset.Zero
    }
}

private const val TREMBLE_PX = 24f
