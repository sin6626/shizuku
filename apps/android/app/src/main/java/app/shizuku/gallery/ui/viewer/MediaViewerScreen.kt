package app.shizuku.gallery.ui.viewer

import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import app.shizuku.gallery.core.media.ThumbHashDecoder
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.gallery.ratio
import app.shizuku.gallery.ui.gallery.sharedMediaElementKey
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.cyanotype
import app.shizuku.gallery.ui.theme.printShadow
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch
import kotlin.math.abs

internal const val VIEWER_PAGER_TEST_TAG = "shizuku_viewer_pager"

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun MediaViewerScreen(
    items: List<AdminMediaDto>,
    initialMediaId: String,
    collections: List<AdminCollectionDto>,
    serverBaseUrl: String,
    previewBitmaps: Map<String, ImageBitmap>,
    isMutating: Boolean,
    isForwarding: Boolean,
    predictiveBackProgress: Float,
    reducedMotion: Boolean,
    sharedTransitionScope: SharedTransitionScope,
    animatedVisibilityScope: AnimatedVisibilityScope,
    initialDetailsExpanded: Boolean = false,
    onPageChanged: (String) -> Unit,
    onClose: () -> Unit,
    onForwardShare: (AdminMediaDto) -> Unit,
    onCopyPublicLink: (AdminMediaDto) -> Unit,
    onToggleVisibility: (AdminMediaDto) -> Unit,
    onSaveMetadata: (
        mediaId: String,
        title: String,
        tagsDraft: String,
        note: String,
        collectionIds: List<String>,
        onSaved: () -> Unit,
    ) -> Unit,
    onTrash: (AdminMediaDto) -> Unit,
) {
    if (items.isEmpty()) {
        LaunchedEffect(Unit) { onClose() }
        return
    }

    val initialIndex = remember(initialMediaId, items) {
        items.indexOfFirst { it.id == initialMediaId }.coerceAtLeast(0)
    }
    val pagerState = rememberPagerState(initialPage = initialIndex) { items.size }
    val currentMedia = items.getOrElse(pagerState.currentPage) { items.first() }

    LaunchedEffect(pagerState.currentPage, items) {
        items.getOrNull(pagerState.currentPage)?.let { onPageChanged(it.id) }
    }

    var detailsExpanded by rememberSaveable { mutableStateOf(initialDetailsExpanded) }
    val dragY = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val dismissThresholdPx = remember(density) { with(density) { VIEWER_DISMISS_THRESHOLD_DP.dp.toPx() } }

    var zoomed by remember { mutableStateOf(false) }

    // With the details open the picture is narrow, and a strip at the screen edge would belong to nothing.
    val peek by animateDpAsState(
        targetValue = if (detailsExpanded) 0.dp else PrintInset,
        animationSpec = tween(ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)),
        label = "peek",
    )

    val dragProgress = computeViewerDragProgress(dragY.value, dismissThresholdPx)
    val effectiveBackProgress = maxOf(dragProgress, predictiveBackProgress.coerceIn(0f, 1f))
    val stageScale = computeViewerPullScale(effectiveBackProgress)
    val stageBackgroundAlpha = (1f - effectiveBackProgress * 0.65f).coerceIn(0.25f, 1f)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ShizukuColors.Wall.copy(alpha = stageBackgroundAlpha)),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .statusBarsPadding(),
            ) {
                HorizontalPager(
                    state = pagerState,
                    modifier = Modifier
                        .fillMaxSize()
                        .testTag(VIEWER_PAGER_TEST_TAG),
                    pageSpacing = ShizukuTokens.WallGap,
                    beyondViewportPageCount = 1,
                    key = { index -> items[index].id },
                ) { pageIndex ->
                    val pageMedia = items[pageIndex]
                    val isCurrentPage = pageIndex == pagerState.currentPage
                    ZoomableViewerStagePage(
                        media = pageMedia,
                        serverBaseUrl = serverBaseUrl,
                        previewBitmap = previewBitmaps[pageMedia.id],
                        isCurrentPage = isCurrentPage,
                        peek = { peek },
                        distance = {
                            (pageIndex - pagerState.currentPage - pagerState.currentPageOffsetFraction).coerceIn(-1f, 1f)
                        },
                        stageTranslationY = if (isCurrentPage) dragY.value else 0f,
                        stageScale = if (isCurrentPage) stageScale else 1f,
                        reducedMotion = reducedMotion,
                        sharedTransitionScope = sharedTransitionScope,
                        animatedVisibilityScope = animatedVisibilityScope,
                        onZoomedChange = { zoomed = it },
                        onPullDragDelta = { deltaY ->
                            scope.launch {
                                val next = (dragY.value + deltaY).coerceAtLeast(0f)
                                dragY.snapTo(next)
                            }
                        },
                        onPullDragEnd = { velocityY ->
                            scope.launch {
                                val shouldClose = shouldDismissViewerPull(
                                    dragOffsetPx = dragY.value,
                                    velocityPxPerSec = velocityY,
                                    dismissThresholdPx = dismissThresholdPx,
                                )
                                if (shouldClose) {
                                    onClose()
                                } else {
                                    dragY.animateTo(
                                        targetValue = 0f,
                                        animationSpec = tween(
                                            ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion),
                                            easing = ShizukuTokens.ContinuityEasing,
                                        ),
                                    )
                                }
                            }
                        },
                    )
                }

                // Looking closely: the picture takes the whole stage and the words step aside.
                // Qualified: the enclosing Column would otherwise claim this call.
                androidx.compose.animation.AnimatedVisibility(
                    visible = !zoomed,
                    enter = fadeIn(tween(ShizukuTokens.MOTION_REDUCED_MS)),
                    exit = fadeOut(tween(ShizukuTokens.MOTION_REDUCED_MS)),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = ShizukuTokens.Space4, end = ShizukuTokens.Space20),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        IconAction(icon = ShizukuIcons.ArrowLeft, label = "返回", onClick = onClose)
                        Text(
                            text = "${pagerState.currentPage + 1} / ${items.size}",
                            style = MaterialTheme.typography.labelMedium,
                            color = ShizukuColors.InkTertiary,
                        )
                    }
                }
            }

            ViewerDetailPanel(
                media = currentMedia,
                collections = collections,
                expanded = detailsExpanded,
                isMutating = isMutating,
                isForwarding = isForwarding,
                reducedMotion = reducedMotion,
                onSetExpanded = { detailsExpanded = it },
                onForwardShare = { onForwardShare(currentMedia) },
                onCopyPublicLink = { onCopyPublicLink(currentMedia) },
                onToggleVisibility = { onToggleVisibility(currentMedia) },
                onSaveMetadata = { title, tags, note, colIds ->
                    onSaveMetadata(currentMedia.id, title, tags, note, colIds) {
                        detailsExpanded = false
                    }
                },
                onTrash = { onTrash(currentMedia) },
            )
        }
    }
}

/**
 * Beside the picture: one wall gap, then a strip of the neighbour. Pages keep the full screen width, so
 * one swipe is always one picture; the neighbours are only drawn closer.
 */
private val PrintInset = 18.dp

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
private fun ZoomableViewerStagePage(
    media: AdminMediaDto,
    serverBaseUrl: String,
    previewBitmap: ImageBitmap?,
    isCurrentPage: Boolean,
    distance: () -> Float,
    peek: () -> Dp,
    stageTranslationY: Float,
    stageScale: Float,
    reducedMotion: Boolean,
    sharedTransitionScope: SharedTransitionScope,
    animatedVisibilityScope: AnimatedVisibilityScope,
    onZoomedChange: (Boolean) -> Unit,
    onPullDragDelta: (Float) -> Unit,
    onPullDragEnd: (Float) -> Unit,
) {
    var zoomScale by remember(media.id) { mutableFloatStateOf(1f) }
    var panOffset by remember(media.id) { mutableStateOf(Offset.Zero) }
    var stageSize by remember { mutableStateOf(IntSize.Zero) }

    val thumbHashBitmap = remember(media.thumbhash) {
        ThumbHashDecoder.decodeBase64ToImageBitmap(media.thumbhash)
    }
    val resolvedDisplayUrl = remember(serverBaseUrl, media.displayUrl) {
        ShizukuApiClient.resolveUrl(serverBaseUrl, media.displayUrl)
    }
    val boundsDurationMs = ShizukuTokens.motion(ShizukuTokens.MOTION_FULLSCREEN_MS, reducedMotion)
    val zoomed = zoomScale > 1.01f
    if (isCurrentPage) {
        LaunchedEffect(zoomed) { onZoomedChange(zoomed) }
    }
    // Neighbours stay visible, so a picture left while zoomed has to step back into its place.
    LaunchedEffect(isCurrentPage) {
        if (!isCurrentPage && zoomScale > 1f) {
            val extraScale = zoomScale - 1f
            val pan = panOffset
            animate(
                initialValue = 1f,
                targetValue = 0f,
                animationSpec = tween(ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)),
            ) { left, _ ->
                zoomScale = 1f + extraScale * left
                panOffset = pan * left
            }
        }
    }

    val gestureModifier = Modifier.viewerZoomAndPullGestures(
        mediaId = media.id,
        currentScale = { zoomScale },
        canPanHorizontally = { deltaX ->
            val maxX = (stageSize.width * (zoomScale - 1f)) / 2f
            if (maxX <= 1f) {
                false
            } else if (deltaX > 0f) {
                panOffset.x < maxX - 1f
            } else {
                panOffset.x > -maxX + 1f
            }
        },
        onDoubleTap = {
            if (zoomScale > 1.05f) {
                zoomScale = 1f
                panOffset = Offset.Zero
            } else {
                zoomScale = 2.25f
            }
        },
        onTransform = { zoomChange, panChange ->
            val nextScale = (zoomScale * zoomChange).coerceIn(1f, 4f)
            zoomScale = nextScale
            if (nextScale > 1.02f) {
                val maxX = (stageSize.width * (nextScale - 1f)) / 2f
                val maxY = (stageSize.height * (nextScale - 1f)) / 2f
                panOffset = Offset(
                    x = (panOffset.x + panChange.x).coerceIn(-maxX, maxX),
                    y = (panOffset.y + panChange.y).coerceIn(-maxY, maxY),
                )
            } else {
                panOffset = Offset.Zero
            }
        },
        onPullDragDelta = onPullDragDelta,
        onPullDragEnd = onPullDragEnd,
    )

    Box(
        modifier = Modifier
            .zIndex(if (isCurrentPage) 1f else 0f)
            .fillMaxSize()
            .onSizeChanged { stageSize = it }
            .then(gestureModifier)
            .padding(
                start = PrintInset,
                end = PrintInset,
                top = ShizukuTokens.TouchTarget + ShizukuTokens.Space4,
                bottom = ShizukuTokens.Space12,
            ),
        contentAlignment = Alignment.Center,
    ) {
        val imageModifier = with(sharedTransitionScope) {
            val base = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    val combinedScale = zoomScale * stageScale
                    scaleX = combinedScale
                    scaleY = combinedScale
                    translationX = panOffset.x - distance() * 2f * peek().toPx()
                    translationY = panOffset.y + stageTranslationY
                }
            if (isCurrentPage) {
                base.sharedElement(
                    state = rememberSharedContentState(key = sharedMediaElementKey(media.id)),
                    animatedVisibilityScope = animatedVisibilityScope,
                    boundsTransform = { _, _ ->
                        tween(durationMillis = boundsDurationMs, easing = ShizukuTokens.ContinuityEasing)
                    },
                )
            } else {
                base
            }
        }

        val lift = animateFloatAsState(
            targetValue = if (isCurrentPage && !zoomed) 1f else 0f,
            animationSpec = tween(ShizukuTokens.motion(ShizukuTokens.MOTION_PILL_MS, reducedMotion)),
            label = "printLift",
        )

        Box(modifier = imageModifier, contentAlignment = Alignment.Center) {
            Box(
                modifier = Modifier
                    .aspectRatio(media.ratio)
                    .printShadow { lift.value }
                    .clip(ShizukuTokens.ShapePrint)
                    .background(ShizukuColors.Ice)
                    .cyanotype { 1f - abs(distance()) * 1.5f },
                contentAlignment = Alignment.Center,
            ) {
                if (previewBitmap != null) {
                    Image(
                        bitmap = previewBitmap,
                        contentDescription = media.title ?: "全屏图片",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                    if (thumbHashBitmap != null) {
                        Image(
                            bitmap = thumbHashBitmap,
                            contentDescription = null,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    AsyncImage(
                        model = resolvedDisplayUrl,
                        contentDescription = media.title ?: "全屏图片",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }
        }
    }
}
