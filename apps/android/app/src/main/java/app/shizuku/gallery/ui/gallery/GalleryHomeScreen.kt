package app.shizuku.gallery.ui.gallery

import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuTokens

@OptIn(ExperimentalSharedTransitionApi::class, ExperimentalMaterial3Api::class)
@Composable
fun GalleryHomeScreen(
    state: GalleryUiState,
    gridState: LazyStaggeredGridState,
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
    onSelectAll: () -> Unit,
    onClearSelection: () -> Unit,
    onBatchCollect: () -> Unit,
    onBatchSetVisibility: (MediaVisibility) -> Unit,
    onBatchTrash: () -> Unit,
    onQuickAddClick: () -> Unit,
) {
    // Another collection or another search is another wall: start it from the top.
    val wall = "${state.selectedCollection?.id}|${state.searchQuery}"
    var shownWall by rememberSaveable { mutableStateOf(wall) }
    LaunchedEffect(wall) {
        if (shownWall != wall) {
            shownWall = wall
            gridState.scrollToItem(0)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ShizukuColors.Wall)
            .statusBarsPadding(),
    ) {
        PullToRefreshBox(
            isRefreshing = state.isRefreshing,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxSize(),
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
                    opening = {
                        WallOpening(
                            state = state,
                            onOpenSettings = onOpenSettings,
                            onOpenQueueSheet = onOpenQueueSheet,
                        )
                    },
                    notice = notice,
                )
            } else {
                GalleryWall(
                    state = state,
                    gridState = gridState,
                    sharedTransitionScope = sharedTransitionScope,
                    isViewerOpen = isViewerOpen,
                    reducedMotion = reducedMotion,
                    onOpenSettings = onOpenSettings,
                    onOpenQueueSheet = onOpenQueueSheet,
                    notice = notice,
                    onLoadMore = onLoadMore,
                    onMediaClick = onMediaClick,
                    onMediaLongPress = onMediaLongPress,
                )
            }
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
                onSelectAll = onSelectAll,
                onClearSelection = onClearSelection,
                onBatchCollect = onBatchCollect,
                onBatchSetVisibility = onBatchSetVisibility,
                onBatchTrash = onBatchTrash,
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .navigationBarsPadding()
                    .imePadding()
                    .padding(ShizukuTokens.Space12),
            )
        }
    }
}
