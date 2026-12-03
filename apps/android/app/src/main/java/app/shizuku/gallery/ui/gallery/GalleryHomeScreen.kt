package app.shizuku.gallery.ui.gallery

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.R
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens
import coil3.compose.AsyncImage

@OptIn(ExperimentalSharedTransitionApi::class, ExperimentalMaterial3Api::class)
@Composable
fun GalleryHomeScreen(
    state: GalleryUiState,
    gridState: LazyStaggeredGridState,
    sharedTransitionScope: SharedTransitionScope,
    isViewerOpen: Boolean,
    reducedMotion: Boolean,
    onSelectTab: (GalleryTab) -> Unit,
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
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ShizukuColors.Background)
            .statusBarsPadding(),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            GalleryTopBar(
                state = state,
                onOpenSearch = onOpenSearch,
                onCloseSearch = onCloseSearch,
                onSearchQueryChange = onSearchQueryChange,
                onOpenSettings = onOpenSettings,
                onOpenQueueSheet = onOpenQueueSheet,
                onClearCollectionFilter = onClearCollectionFilter,
                onSelectAll = onSelectAll,
                onClearSelection = onClearSelection,
            )

            when {
                !state.config.isConfigured && state.previewBitmaps.isEmpty() -> {
                    UnconfiguredPrompt(onOpenSettings = onOpenSettings)
                }

                state.activeTab == GalleryTab.COLLECTIONS -> {
                    CollectionsListContent(
                        collections = state.collections,
                        serverBaseUrl = state.config.serverBaseUrl,
                        previewBitmaps = state.previewBitmaps,
                        isLoading = state.collectionsLoading,
                        errorMessage = state.collectionsError,
                        onOpenCollection = onOpenCollection,
                        onRetry = onRetryCollections,
                    )
                }

                else -> {
                    PullToRefreshBox(
                        isRefreshing = state.isRefreshing,
                        onRefresh = onRefresh,
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        GalleryMasonryContent(
                            state = state,
                            gridState = gridState,
                            sharedTransitionScope = sharedTransitionScope,
                            isViewerOpen = isViewerOpen,
                            reducedMotion = reducedMotion,
                            onLoadMore = onLoadMore,
                            onMediaClick = onMediaClick,
                            onMediaLongPress = onMediaLongPress,
                            onRetry = onRefresh,
                        )
                    }
                }
            }
        }

        // Single-hand floating solid #FFFFFF capsule: smoothly morphs between nav and batch bar
        if (state.config.isConfigured || state.previewBitmaps.isNotEmpty()) {
            FloatingGalleryBottomDock(
                state = state,
                reducedMotion = reducedMotion,
                onSelectTab = onSelectTab,
                onQuickAddClick = onQuickAddClick,
                onBatchCollect = onBatchCollect,
                onBatchSetVisibility = onBatchSetVisibility,
                onBatchTrash = onBatchTrash,
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .navigationBarsPadding()
                    .padding(bottom = ShizukuTokens.Space20),
            )
        }
    }
}

@Composable
private fun GalleryTopBar(
    state: GalleryUiState,
    onOpenSearch: () -> Unit,
    onCloseSearch: () -> Unit,
    onSearchQueryChange: (String) -> Unit,
    onOpenSettings: () -> Unit,
    onOpenQueueSheet: () -> Unit,
    onClearCollectionFilter: () -> Unit,
    onSelectAll: () -> Unit,
    onClearSelection: () -> Unit,
) {
    val searchFocusRequester = remember { FocusRequester() }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(56.dp)
            .background(ShizukuColors.Background)
            .padding(horizontal = ShizukuTokens.ScreenHorizontalPadding),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        when {
            state.isSelectionMode -> {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
                ) {
                    TopIconButton(
                        icon = ShizukuIcons.Close,
                        contentDescription = "退出多选",
                        onClick = onClearSelection,
                    )
                    Text(
                        text = "已选 ${state.selectedMediaIds.size} 张",
                        style = MaterialTheme.typography.titleLarge,
                        color = ShizukuColors.TextPrimary,
                    )
                }
                Box(
                    modifier = Modifier
                        .height(36.dp)
                        .clip(ShizukuTokens.ShapePill)
                        .background(ShizukuColors.PrimarySoft)
                        .clickable(role = Role.Button, onClick = onSelectAll)
                        .padding(horizontal = ShizukuTokens.Space16),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "全选",
                        style = MaterialTheme.typography.labelLarge,
                        color = ShizukuColors.Primary,
                    )
                }
            }

            state.searchActive -> {
                LaunchedEffect(Unit) {
                    runCatching { searchFocusRequester.requestFocus() }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
                ) {
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .height(40.dp)
                            .clip(ShizukuTokens.ShapeControl)
                            .background(ShizukuColors.SurfaceSubtle)
                            .padding(horizontal = ShizukuTokens.Space12),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                    ) {
                        Icon(
                            imageVector = ShizukuIcons.Search,
                            contentDescription = null,
                            tint = ShizukuColors.TextSecondary,
                            modifier = Modifier.size(20.dp),
                        )
                        Box(modifier = Modifier.weight(1f)) {
                            if (state.searchQuery.isEmpty()) {
                                Text(
                                    text = "搜索标题、标签、备注或 OCR",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = ShizukuColors.TextSecondary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            BasicTextField(
                                value = state.searchQuery,
                                onValueChange = onSearchQueryChange,
                                singleLine = true,
                                textStyle = MaterialTheme.typography.bodyMedium.copy(
                                    color = ShizukuColors.TextPrimary,
                                ),
                                cursorBrush = SolidColor(ShizukuColors.Primary),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .focusRequester(searchFocusRequester),
                            )
                        }
                        if (state.searchQuery.isNotEmpty()) {
                            Icon(
                                imageVector = ShizukuIcons.Close,
                                contentDescription = "清空搜索",
                                tint = ShizukuColors.TextSecondary,
                                modifier = Modifier
                                    .size(20.dp)
                                    .clickable(onClick = { onSearchQueryChange("") }),
                            )
                        }
                    }

                    Text(
                        text = "取消",
                        style = MaterialTheme.typography.labelLarge,
                        color = ShizukuColors.Primary,
                        modifier = Modifier
                            .clip(ShizukuTokens.ShapeControl)
                            .clickable(role = Role.Button, onClick = onCloseSearch)
                            .padding(horizontal = ShizukuTokens.Space8, vertical = ShizukuTokens.Space8),
                    )
                }
            }

            else -> {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
                    modifier = Modifier.weight(1f),
                ) {
                    if (state.selectedCollection != null) {
                        TopIconButton(
                            icon = ShizukuIcons.ArrowLeft,
                            contentDescription = "返回全部图库",
                            onClick = onClearCollectionFilter,
                        )
                        Text(
                            text = state.selectedCollection.name,
                            style = MaterialTheme.typography.titleLarge,
                            color = ShizukuColors.TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    } else {
                        Image(
                            painter = painterResource(id = R.drawable.ic_shizuku_brand_light),
                            contentDescription = "Shizuku",
                            modifier = Modifier.size(32.dp),
                        )
                        Text(
                            text = "Shizuku",
                            style = MaterialTheme.typography.titleLarge,
                            color = ShizukuColors.TextPrimary,
                        )
                    }
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                ) {
                    if (state.queueBadgeVisible) {
                        UploadQueueStatusPill(
                            activeCount = state.activeUploadCount,
                            failedCount = state.failedUploadCount,
                            onClick = onOpenQueueSheet,
                        )
                    }
                    TopIconButton(
                        icon = ShizukuIcons.Search,
                        contentDescription = "搜索",
                        onClick = onOpenSearch,
                    )
                    TopIconButton(
                        icon = ShizukuIcons.Settings,
                        contentDescription = "设置",
                        onClick = onOpenSettings,
                    )
                }
            }
        }
    }
}

@Composable
private fun TopIconButton(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .size(40.dp)
            .clip(ShizukuTokens.ShapeControl)
            .background(ShizukuColors.SurfaceSubtle)
            .clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = ShizukuColors.TextPrimary,
            modifier = Modifier.size(ShizukuTokens.IconBoxSize),
        )
    }
}

@Composable
private fun UploadQueueStatusPill(
    activeCount: Int,
    failedCount: Int,
    onClick: () -> Unit,
) {
    val hasFailure = failedCount > 0
    val bgColor = if (hasFailure) ShizukuColors.Danger.copy(alpha = 0.1f) else ShizukuColors.PrimarySoft
    val accentColor = if (hasFailure) ShizukuColors.Danger else ShizukuColors.Primary
    val label = if (hasFailure) "失败 $failedCount" else "待同步 $activeCount"

    Row(
        modifier = Modifier
            .height(32.dp)
            .clip(ShizukuTokens.ShapePill)
            .background(bgColor)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = ShizukuTokens.Space12),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier = Modifier
                .size(6.dp)
                .clip(CircleShape)
                .background(accentColor),
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = accentColor,
        )
    }
}

@Composable
private fun CollectionsListContent(
    collections: List<AdminCollectionDto>,
    serverBaseUrl: String,
    previewBitmaps: Map<String, ImageBitmap>,
    isLoading: Boolean,
    errorMessage: String?,
    onOpenCollection: (AdminCollectionDto) -> Unit,
    onRetry: () -> Unit,
) {
    if (errorMessage != null && collections.isEmpty()) {
        CenteredActionState(
            title = errorMessage,
            actionLabel = "重试",
            onAction = onRetry,
        )
        return
    }

    if (!isLoading && collections.isEmpty()) {
        CenteredActionState(
            title = "还没有合集",
            actionLabel = null,
            onAction = {},
        )
        return
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(
            start = ShizukuTokens.ScreenHorizontalPadding,
            end = ShizukuTokens.ScreenHorizontalPadding,
            top = ShizukuTokens.Space12,
            bottom = dockClearancePadding(),
        ),
        verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
    ) {
        items(collections, key = { it.id }) { collection ->
            CollectionListCard(
                collection = collection,
                serverBaseUrl = serverBaseUrl,
                previewBitmap = collection.coverMediaId?.let { previewBitmaps[it] },
                onClick = { onOpenCollection(collection) },
            )
        }
    }
}

@Composable
private fun CollectionListCard(
    collection: AdminCollectionDto,
    serverBaseUrl: String,
    previewBitmap: ImageBitmap?,
    onClick: () -> Unit,
) {
    val isPublic = collection.visibility == "public"
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(ShizukuTokens.ShapeTile)
            .background(ShizukuColors.Surface)
            .border(1.dp, ShizukuColors.Separator, ShizukuTokens.ShapeTile)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(ShizukuTokens.Space12),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space16),
    ) {
        Box(
            modifier = Modifier
                .size(64.dp)
                .clip(ShizukuTokens.ShapeControl)
                .background(ShizukuColors.SurfaceSubtle)
                .border(1.dp, ShizukuColors.Separator, ShizukuTokens.ShapeControl),
            contentAlignment = Alignment.Center,
        ) {
            when {
                previewBitmap != null -> Image(
                    bitmap = previewBitmap,
                    contentDescription = collection.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )

                !collection.coverThumbUrl.isNullOrBlank() -> AsyncImage(
                    model = ShizukuApiClient.resolveUrl(serverBaseUrl, collection.coverThumbUrl),
                    contentDescription = collection.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )

                else -> Icon(
                    imageVector = ShizukuIcons.Collections,
                    contentDescription = null,
                    tint = ShizukuColors.TextSecondary,
                    modifier = Modifier.size(ShizukuTokens.IconBoxSize),
                )
            }
        }

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
        ) {
            Text(
                text = collection.name,
                style = MaterialTheme.typography.titleMedium,
                color = ShizukuColors.TextPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
            ) {
                Text(
                    text = "${collection.mediaCount} 张",
                    style = MaterialTheme.typography.labelMedium,
                    color = ShizukuColors.TextSecondary,
                )
                Row(
                    modifier = Modifier
                        .clip(ShizukuTokens.ShapePill)
                        .background(if (isPublic) ShizukuColors.PrimarySoft else ShizukuColors.SurfaceSubtle)
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(5.dp)
                            .clip(CircleShape)
                            .background(if (isPublic) ShizukuColors.Primary else ShizukuColors.TextSecondary),
                    )
                    Text(
                        text = if (isPublic) "公开" else "私密",
                        style = MaterialTheme.typography.labelMedium,
                        color = if (isPublic) ShizukuColors.Primary else ShizukuColors.TextSecondary,
                    )
                }
            }
        }
    }
}

@Composable
private fun FloatingGalleryBottomDock(
    state: GalleryUiState,
    reducedMotion: Boolean,
    onSelectTab: (GalleryTab) -> Unit,
    onQuickAddClick: () -> Unit,
    onBatchCollect: () -> Unit,
    onBatchSetVisibility: (MediaVisibility) -> Unit,
    onBatchTrash: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val durationMs = if (reducedMotion) ShizukuTokens.MOTION_REDUCED_MS else ShizukuTokens.MOTION_PILL_MS

    Surface(
        // Floating-token shadow (~0 4 16 rgba(24,24,24,.06)) instead of a heavy grey drop shadow
        modifier = modifier.shadow(
            elevation = 12.dp,
            shape = ShizukuTokens.ShapePill,
            ambientColor = DockShadowColor,
            spotColor = DockShadowColor,
        ),
        shape = ShizukuTokens.ShapePill,
        color = ShizukuColors.SurfacePanel,
        border = BorderStroke(1.dp, ShizukuColors.Separator),
    ) {
        AnimatedContent(
            targetState = state.isSelectionMode,
            transitionSpec = {
                fadeIn(tween(durationMs, easing = ShizukuTokens.ContinuityEasing)) togetherWith
                    fadeOut(tween(durationMs / 2, easing = ShizukuTokens.ContinuityEasing))
            },
            label = "bottomDockMorph",
        ) { selectionMode ->
            if (!selectionMode) {
                Row(
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
                ) {
                    DockTabPill(
                        label = "图库",
                        selected = state.activeTab == GalleryTab.GALLERY,
                        onClick = { onSelectTab(GalleryTab.GALLERY) },
                    )
                    DockTabPill(
                        label = "合集",
                        selected = state.activeTab == GalleryTab.COLLECTIONS,
                        onClick = { onSelectTab(GalleryTab.COLLECTIONS) },
                    )
                    Spacer(modifier = Modifier.width(ShizukuTokens.Space4))
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(CircleShape)
                            .background(ShizukuColors.Primary)
                            .clickable(role = Role.Button, onClick = onQuickAddClick),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = ShizukuIcons.Plus,
                            contentDescription = "收图",
                            tint = ShizukuColors.OnPrimary,
                            modifier = Modifier.size(ShizukuTokens.IconBoxSize),
                        )
                    }
                }
            } else {
                Row(
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
                ) {
                    BatchActionPill(
                        label = "归集",
                        icon = ShizukuIcons.FolderPlus,
                        tint = ShizukuColors.TextPrimary,
                        enabled = !state.isMutating,
                        onClick = onBatchCollect,
                    )
                    BatchActionPill(
                        label = "公开",
                        icon = ShizukuIcons.Globe,
                        tint = ShizukuColors.Primary,
                        enabled = !state.isMutating,
                        onClick = { onBatchSetVisibility(MediaVisibility.PUBLIC) },
                    )
                    BatchActionPill(
                        label = "私密",
                        icon = ShizukuIcons.Lock,
                        tint = ShizukuColors.TextPrimary,
                        enabled = !state.isMutating,
                        onClick = { onBatchSetVisibility(MediaVisibility.PRIVATE) },
                    )
                    BatchActionPill(
                        label = "删除",
                        icon = ShizukuIcons.Trash,
                        tint = ShizukuColors.Danger,
                        enabled = !state.isMutating,
                        onClick = onBatchTrash,
                    )
                }
            }
        }
    }
}

@Composable
private fun DockTabPill(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .height(40.dp)
            .clip(ShizukuTokens.ShapePill)
            .background(if (selected) ShizukuColors.PrimarySoft else Color.Transparent)
            .clickable(role = Role.Tab, onClick = onClick)
            .padding(horizontal = ShizukuTokens.Space16),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelLarge.copy(
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
            ),
            color = if (selected) ShizukuColors.Primary else ShizukuColors.TextSecondary,
        )
    }
}

@Composable
private fun BatchActionPill(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    tint: Color,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .height(40.dp)
            .clip(ShizukuTokens.ShapePill)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = ShizukuTokens.Space12),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = tint,
            modifier = Modifier.size(18.dp),
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp),
            color = tint,
        )
    }
}

@Composable
private fun UnconfiguredPrompt(onOpenSettings: () -> Unit) {
    CenteredActionState(
        title = "连接你的 Shizuku 图库",
        actionLabel = "配置服务端",
        onAction = onOpenSettings,
    )
}

@Composable
internal fun CenteredActionState(
    title: String,
    actionLabel: String?,
    onAction: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = ShizukuTokens.Space32),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space20),
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.bodyLarge,
                color = ShizukuColors.TextSecondary,
            )
            if (actionLabel != null) {
                Box(
                    modifier = Modifier
                        .height(44.dp)
                        .clip(ShizukuTokens.ShapePill)
                        .background(ShizukuColors.Primary)
                        .clickable(role = Role.Button, onClick = onAction)
                        .padding(horizontal = ShizukuTokens.Space24),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = actionLabel,
                        style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                        color = ShizukuColors.OnPrimary,
                    )
                }
            }
        }
    }
}

// Multiplied by the platform shadow alpha (~0.19 spot / ~0.04 ambient): lands near the web --shadow-floating.
private val DockShadowColor = Color(0x66181818)
