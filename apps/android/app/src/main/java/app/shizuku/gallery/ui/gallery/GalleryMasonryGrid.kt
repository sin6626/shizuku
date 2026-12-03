package app.shizuku.gallery.ui.gallery

import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridState
import androidx.compose.foundation.lazy.staggeredgrid.LazyVerticalStaggeredGrid
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridCells
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridItemSpan
import androidx.compose.foundation.lazy.staggeredgrid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.core.media.ThumbHashDecoder
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens
import coil3.compose.AsyncImage

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
internal fun GalleryMasonryContent(
    state: GalleryUiState,
    gridState: LazyStaggeredGridState,
    sharedTransitionScope: SharedTransitionScope,
    isViewerOpen: Boolean,
    reducedMotion: Boolean,
    onLoadMore: () -> Unit,
    onMediaClick: (AdminMediaDto) -> Unit,
    onMediaLongPress: (AdminMediaDto) -> Unit,
    onRetry: () -> Unit,
) {
    if (state.loadError != null && state.mediaItems.isEmpty()) {
        CenteredActionState(
            title = state.loadError,
            actionLabel = "重试",
            onAction = onRetry,
        )
        return
    }

    if (!state.isLoading && state.mediaItems.isEmpty()) {
        val emptyTitle = when {
            state.searchQuery.isNotBlank() -> "未找到匹配图片"
            state.selectedCollection != null -> "合集暂无图片"
            else -> "还没有收藏图片"
        }
        CenteredActionState(
            title = emptyTitle,
            actionLabel = null,
            onAction = {},
        )
        return
    }

    val shouldLoadMore by remember(state.mediaItems.size, state.nextCursor) {
        derivedStateOf {
            val lastVisible = gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            state.nextCursor != null && state.mediaItems.isNotEmpty() && lastVisible >= state.mediaItems.size - 6
        }
    }
    LaunchedEffect(shouldLoadMore) {
        if (shouldLoadMore) {
            onLoadMore()
        }
    }

    val placementSpec = tween<IntOffset>(
        durationMillis = if (reducedMotion) ShizukuTokens.MOTION_REDUCED_MS else ShizukuTokens.MOTION_MENU_MS,
        easing = ShizukuTokens.ContinuityEasing,
    )

    LazyVerticalStaggeredGrid(
        state = gridState,
        columns = StaggeredGridCells.Fixed(2),
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(
            start = ShizukuTokens.ScreenHorizontalPadding,
            end = ShizukuTokens.ScreenHorizontalPadding,
            top = ShizukuTokens.Space12,
            bottom = dockClearancePadding(),
        ),
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.GalleryGap),
        verticalItemSpacing = ShizukuTokens.GalleryGap,
    ) {
        items(
            items = state.mediaItems,
            key = { it.id },
        ) { media ->
            GalleryMasonryTile(
                media = media,
                serverBaseUrl = state.config.serverBaseUrl,
                previewBitmap = state.previewBitmaps[media.id],
                selectionMode = state.isSelectionMode,
                selected = media.id in state.selectedMediaIds,
                sharedTransitionScope = sharedTransitionScope,
                isViewerOpen = isViewerOpen,
                reducedMotion = reducedMotion,
                onClick = { onMediaClick(media) },
                onLongClick = { onMediaLongPress(media) },
                modifier = Modifier.animateItem(placementSpec = placementSpec),
            )
        }

        if (state.isLoadingMore) {
            item(span = StaggeredGridItemSpan.FullLine, key = "__loading_more__") {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = ShizukuTokens.Space16),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "加载更多…",
                        style = MaterialTheme.typography.labelMedium,
                        color = ShizukuColors.TextSecondary,
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalSharedTransitionApi::class, ExperimentalFoundationApi::class)
@Composable
private fun GalleryMasonryTile(
    media: AdminMediaDto,
    serverBaseUrl: String,
    previewBitmap: ImageBitmap?,
    selectionMode: Boolean,
    selected: Boolean,
    sharedTransitionScope: SharedTransitionScope,
    isViewerOpen: Boolean,
    reducedMotion: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val ratio = remember(media.width, media.height) {
        if (media.width > 0 && media.height > 0) {
            (media.width.toFloat() / media.height.toFloat()).coerceIn(0.35f, 2.4f)
        } else {
            1f
        }
    }
    val thumbHashBitmap = remember(media.thumbhash) {
        ThumbHashDecoder.decodeBase64ToImageBitmap(media.thumbhash)
    }
    val resolvedThumbUrl = remember(serverBaseUrl, media.thumbUrl) {
        ShizukuApiClient.resolveUrl(serverBaseUrl, media.thumbUrl)
    }
    val isPublic = media.visibility == "public"
    val isGif = media.mediaType.equals("gif", ignoreCase = true) ||
        media.mimeType.equals("image/gif", ignoreCase = true)

    val borderStroke = if (selected) {
        BorderStroke(2.dp, ShizukuColors.Primary)
    } else {
        BorderStroke(1.dp, ShizukuColors.Separator)
    }
    val boundsDurationMs = if (reducedMotion) ShizukuTokens.MOTION_REDUCED_MS else ShizukuTokens.MOTION_FULLSCREEN_MS

    with(sharedTransitionScope) {
        Box(
            modifier = modifier
                .sharedElementWithCallerManagedVisibility(
                    sharedContentState = rememberSharedContentState(key = sharedMediaElementKey(media.id)),
                    visible = !isViewerOpen,
                    boundsTransform = { _, _ ->
                        tween(durationMillis = boundsDurationMs, easing = ShizukuTokens.ContinuityEasing)
                    },
                )
                .fillMaxWidth()
                .aspectRatio(ratio)
                .clip(ShizukuTokens.ShapeTile)
                .background(ShizukuColors.SurfaceSubtle)
                .border(borderStroke, ShizukuTokens.ShapeTile)
                .combinedClickable(
                    onClick = onClick,
                    onLongClick = onLongClick,
                ),
        ) {
            if (previewBitmap != null) {
                Image(
                    bitmap = previewBitmap,
                    contentDescription = media.title ?: "收藏图片",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                if (thumbHashBitmap != null) {
                    Image(
                        bitmap = thumbHashBitmap,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
                AsyncImage(
                    model = resolvedThumbUrl,
                    contentDescription = media.title ?: "收藏图片",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }

            // Public badge (top-left solid #FFFFFF pill with cobalt dot per DESIGN.md)
            if (isPublic) {
                Row(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(ShizukuTokens.Space8)
                        .clip(ShizukuTokens.ShapePill)
                        .background(ShizukuColors.Surface)
                        .border(1.dp, ShizukuColors.Separator, ShizukuTokens.ShapePill)
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(6.dp)
                            .clip(CircleShape)
                            .background(ShizukuColors.Primary),
                    )
                    Text(
                        text = "已公开",
                        style = MaterialTheme.typography.labelMedium,
                        color = ShizukuColors.TextPrimary,
                    )
                }
            }

            // High-contrast GIF badge (bottom-left)
            if (isGif) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(ShizukuTokens.Space8)
                        .clip(ShizukuTokens.ShapeControl)
                        .background(Color(0xD9181818))
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                ) {
                    Text(
                        text = "GIF",
                        style = MaterialTheme.typography.labelMedium.copy(
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = 0.5.sp,
                        ),
                        color = ShizukuColors.OnPrimary,
                    )
                }
            }

            // Selection checkbox overlay (only shown while in multi-select mode)
            if (selectionMode) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(ShizukuTokens.Space8)
                        .size(24.dp)
                        .clip(CircleShape)
                        .background(if (selected) ShizukuColors.Primary else ShizukuColors.Surface)
                        .border(
                            width = 1.5.dp,
                            color = if (selected) ShizukuColors.Primary else ShizukuColors.Separator,
                            shape = CircleShape,
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    if (selected) {
                        Icon(
                            imageVector = ShizukuIcons.Check,
                            contentDescription = "已选中",
                            tint = ShizukuColors.OnPrimary,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
            }
        }
    }
}

internal fun sharedMediaElementKey(mediaId: String): String = "shizuku_media_$mediaId"

/**
 * Bottom room so the last row scrolls clear of the floating dock: dock (56dp) + its 20dp lift
 * + breathing room, plus the live navigation-bar inset (3-button nav is taller than gesture nav).
 */
@Composable
internal fun dockClearancePadding(): Dp =
    112.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
