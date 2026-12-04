package app.shizuku.gallery.ui.gallery

import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridState
import androidx.compose.foundation.lazy.staggeredgrid.LazyVerticalStaggeredGrid
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridCells
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridItemSpan
import androidx.compose.foundation.lazy.staggeredgrid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.media.ThumbHashDecoder
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.queue.PendingUploadEntity
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.ui.components.RisingPicture
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.cyanotype
import coil3.compose.AsyncImage
import coil3.decode.DataSource

/** Two columns, original proportions, nothing but pictures. The opening scrolls away with them. */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
internal fun GalleryWall(
    state: GalleryUiState,
    gridState: LazyStaggeredGridState,
    sharedTransitionScope: SharedTransitionScope,
    isViewerOpen: Boolean,
    reducedMotion: Boolean,
    onOpenSettings: () -> Unit,
    onOpenQueueSheet: () -> Unit,
    onRetry: () -> Unit,
    onLoadMore: () -> Unit,
    onMediaClick: (AdminMediaDto) -> Unit,
    onMediaLongPress: (AdminMediaDto) -> Unit,
) {
    val shouldLoadMore by remember(state.mediaItems.size, state.nextCursor) {
        derivedStateOf {
            val layout = gridState.layoutInfo
            val lastVisible = layout.visibleItemsInfo.lastOrNull()?.index ?: 0
            state.nextCursor != null && state.mediaItems.isNotEmpty() && lastVisible >= layout.totalItemsCount - 6
        }
    }
    LaunchedEffect(shouldLoadMore) {
        if (shouldLoadMore) {
            onLoadMore()
        }
    }

    val placementSpec = tween<IntOffset>(
        durationMillis = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion),
        easing = ShizukuTokens.ContinuityEasing,
    )

    LazyVerticalStaggeredGrid(
        state = gridState,
        columns = StaggeredGridCells.Fixed(2),
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(
            start = ShizukuTokens.WallGap,
            end = ShizukuTokens.WallGap,
            bottom = dockClearance(),
        ),
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.WallGap),
        verticalItemSpacing = ShizukuTokens.WallGap,
    ) {
        // Always exactly one item, so GalleryUiState.wallIndexOf can count on it.
        item(key = "__opening__", span = StaggeredGridItemSpan.FullLine) {
            WallOpening(state = state, onOpenSettings = onOpenSettings, onOpenQueueSheet = onOpenQueueSheet)
        }

        items(items = state.wallUploads, key = { "upload_${it.id}" }) { upload ->
            UploadPrint(
                upload = upload,
                previewBitmap = state.previewBitmaps[upload.id],
                onClick = onOpenQueueSheet,
                modifier = Modifier.animateItem(placementSpec = placementSpec),
            )
        }

        items(items = state.mediaItems, key = { it.id }) { media ->
            WallPrint(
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
            item(key = "__loading_more__", span = StaggeredGridItemSpan.FullLine) {
                Text(
                    text = "加载中…",
                    style = MaterialTheme.typography.labelMedium,
                    color = ShizukuColors.InkTertiary,
                    modifier = Modifier.padding(ShizukuTokens.Space12),
                )
            }
        }

        val notice = state.wallNotice
        if (notice != null) {
            item(key = "__notice__", span = StaggeredGridItemSpan.FullLine) {
                WallNoticeText(notice = notice, onOpenSettings = onOpenSettings, onRetry = onRetry)
            }
        }
    }
}

@OptIn(ExperimentalSharedTransitionApi::class, ExperimentalFoundationApi::class)
@Composable
private fun WallPrint(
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
    val thumbHash = remember(media.thumbhash) { ThumbHashDecoder.decodeBase64ToImageBitmap(media.thumbhash) }
    val thumbUrl = remember(serverBaseUrl, media.thumbUrl) {
        ShizukuApiClient.resolveUrl(serverBaseUrl, media.thumbUrl)
    }
    // Saved with the grid item: a picture that has developed once stays in colour when scrolled back to.
    var inHand by rememberSaveable(media.id) { mutableStateOf(previewBitmap != null) }
    var fromCache by remember(media.id) { mutableStateOf(false) }
    val developed = animateFloatAsState(
        targetValue = if (inHand) 1f else 0f,
        animationSpec = if (fromCache) {
            snap()
        } else {
            tween(ShizukuTokens.motion(ShizukuTokens.MOTION_DEVELOP_MS, reducedMotion))
        },
        label = "develop",
    )
    val kept = animateFloatAsState(
        targetValue = if (selectionMode && !selected) 0f else 1f,
        animationSpec = tween(
            durationMillis = ShizukuTokens.motion(ShizukuTokens.MOTION_PILL_MS, reducedMotion),
            easing = ShizukuTokens.ContinuityEasing,
        ),
        label = "keep",
    )

    with(sharedTransitionScope) {
        Box(
            modifier = modifier
                .sharedElementWithCallerManagedVisibility(
                    sharedContentState = rememberSharedContentState(key = sharedMediaElementKey(media.id)),
                    visible = !isViewerOpen,
                    boundsTransform = { _, _ ->
                        tween(
                            durationMillis = ShizukuTokens.motion(ShizukuTokens.MOTION_FULLSCREEN_MS, reducedMotion),
                            easing = ShizukuTokens.ContinuityEasing,
                        )
                    },
                )
                .fillMaxWidth()
                .aspectRatio(media.ratio)
                .clip(ShizukuTokens.ShapePrint)
                .background(ShizukuColors.Ice)
                .combinedClickable(
                    role = Role.Button,
                    onLongClickLabel = "多选",
                    onLongClick = onLongClick,
                    onClick = onClick,
                )
                .semantics {
                    contentDescription = media.title ?: "图片"
                    if (selectionMode) {
                        this.selected = selected
                    }
                },
        ) {
            Box(
                modifier = Modifier
                    .matchParentSize()
                    .cyanotype { developed.value * kept.value },
            ) {
                if (previewBitmap != null) {
                    Image(
                        bitmap = previewBitmap,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                    if (thumbHash != null) {
                        Image(
                            bitmap = thumbHash,
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    AsyncImage(
                        model = thumbUrl,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        onSuccess = { success ->
                            fromCache = success.result.dataSource == DataSource.MEMORY_CACHE
                            inHand = true
                        },
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }

            PrintEdge()
            if (media.visibility == "public" && !(selectionMode && selected)) {
                WallNotch {
                    Icon(
                        imageVector = ShizukuIcons.Drop,
                        contentDescription = "已公开",
                        tint = ShizukuColors.Accent,
                        modifier = Modifier.padding(start = 3.dp, top = 5.dp, end = 5.dp, bottom = 2.dp),
                    )
                }
            }
            if (media.isGif) {
                Text(
                    text = "GIF",
                    style = MaterialTheme.typography.labelSmall,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(6.dp)
                        .background(ShizukuColors.Wall, RoundedCornerShape(5.dp))
                        .padding(horizontal = 6.dp, vertical = 1.dp),
                )
            }
            if (selectionMode && selected) {
                Box(
                    modifier = Modifier
                        .matchParentSize()
                        .border(3.dp, ShizukuColors.Accent, ShizukuTokens.ShapePrint)
                        .padding(3.dp)
                        .border(2.dp, ShizukuColors.Wall, RectangleShape),
                )
            }
        }
    }
}

/** A picture on its way in: blue and white, with colour rising like water while it uploads. */
@Composable
private fun UploadPrint(
    upload: PendingUploadEntity,
    previewBitmap: ImageBitmap?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 96.dp)
            .clip(ShizukuTokens.ShapePrint)
            .background(ShizukuColors.Ice)
            .clickable(role = Role.Button, onClick = onClick),
    ) {
        RisingPicture(
            model = upload.localUri,
            previewBitmap = previewBitmap,
            level = upload.uploadLevel,
            contentScale = ContentScale.FillWidth,
            modifier = Modifier.fillMaxWidth(),
        )
        PrintEdge()
        WallNotch {
            Text(
                text = upload.shortStatus,
                style = MaterialTheme.typography.labelMedium,
                color = if (upload.status == UploadQueueStatus.FAILED) ShizukuColors.Danger else ShizukuColors.Accent,
                modifier = Modifier.padding(start = 4.dp, top = 4.dp, end = 10.dp),
            )
        }
    }
}

/** A hairline so that a white picture still has an edge on the white wall. */
@Composable
private fun BoxScope.PrintEdge() {
    Box(
        modifier = Modifier
            .matchParentSize()
            .border(1.dp, ShizukuColors.PrintEdge, ShizukuTokens.ShapePrint),
    )
}

/** The picture gives up its bottom-left corner to the wall, and the label stands on the wall. */
@Composable
internal fun BoxScope.WallNotch(content: @Composable BoxScope.() -> Unit) {
    Box(
        modifier = Modifier
            .align(Alignment.BottomStart)
            .drawBehind {
                val r = NotchRadius.toPx()
                val (w, h) = size
                drawPath(
                    path = Path().apply {
                        moveTo(0f, -r)
                        arcTo(Rect(0f, -2 * r, 2 * r, 0f), 180f, -90f, false)
                        lineTo(w - r, 0f)
                        arcTo(Rect(w - 2 * r, 0f, w, 2 * r), 270f, 90f, false)
                        lineTo(w, h - r)
                        arcTo(Rect(w, h - 2 * r, w + 2 * r, h), 180f, -90f, false)
                        lineTo(0f, h)
                        close()
                    },
                    color = ShizukuColors.Wall,
                )
            },
        content = content,
    )
}

private val NotchRadius = 7.dp

internal fun sharedMediaElementKey(mediaId: String): String = "shizuku_media_$mediaId"

/** Room for the last row to scroll clear of the tallest dock (batch actions) and the navigation bar. */
@Composable
private fun dockClearance(): Dp =
    124.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
