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
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.media.ThumbHashDecoder
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.queue.PendingUploadEntity
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.ui.components.RisingPicture
import app.shizuku.gallery.ui.components.bottomSafeInsets
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.cyanotype
import app.shizuku.gallery.ui.theme.pressOnPrint
import coil3.compose.AsyncImage
import coil3.decode.DataSource
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** Fine columns: they are what lets the pictures of a row share it by their own proportions. */
private const val GRID_COLUMNS = 360

internal const val WALL_TEST_TAG = "shizuku_wall"

/** Rows as a photo book lays them, a day at a time, whole pictures and no crops. Two fingers make the rows taller. */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
internal fun GalleryWall(
    state: GalleryUiState,
    gridState: LazyGridState,
    sharedTransitionScope: SharedTransitionScope,
    isViewerOpen: Boolean,
    reducedMotion: Boolean,
    onOpenQueueSheet: () -> Unit,
    notice: @Composable () -> Unit,
    onLoadMore: () -> Unit,
    onMediaClick: (AdminMediaDto) -> Unit,
    onMediaLongPress: (AdminMediaDto) -> Unit,
    modifier: Modifier = Modifier,
) {
    val shouldLoadMore by remember(state.mediaItems.size, state.nextCursor) {
        derivedStateOf {
            val layout = gridState.layoutInfo
            val lastVisible = layout.visibleItemsInfo.lastOrNull()?.index ?: 0
            state.nextCursor != null && lastVisible >= layout.totalItemsCount - 6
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

    var rowHeight by rememberSaveable { mutableFloatStateOf(ROW_HEIGHT) }
    val scope = rememberCoroutineScope()

    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        val gap = ShizukuTokens.WallGap
        val wall = (maxWidth - gap * 2).value
        val uploads = state.wallUploads
        // Pictures on their way in are shown square: their proportions are only known once they have arrived.
        val uploadPlaces = remember(uploads.size, wall, rowHeight) {
            val ratios = List(uploads.size) { 1f }
            placesOf(justifyRows(ratios, wall, rowHeight, gap.value), ratios, wall, gap.value, GRID_COLUMNS)
        }
        val printPlaces = remember(state.mediaItems, wall, rowHeight) {
            val ratios = state.mediaItems.map { it.ratio }
            placesOf(justifyRows(ratios, wall, rowHeight, gap.value), ratios, wall, gap.value, GRID_COLUMNS)
        }
        val markedVisibility = remember(state.mediaItems) { state.markedVisibility }
        val hung: (WallPlace) -> Modifier = { place ->
            Modifier
                .padding(start = if (place.first) 0.dp else gap / 2, end = if (place.last) 0.dp else gap / 2)
                .height(place.height.dp)
        }

        LazyVerticalGrid(
            state = gridState,
            columns = GridCells.Fixed(GRID_COLUMNS),
            modifier = Modifier
                .fillMaxSize()
                .testTag(WALL_TEST_TAG)
                .pinchRows { zoom -> rowHeight = (rowHeight * zoom).coerceIn(ROW_HEIGHT_MIN, ROW_HEIGHT_MAX) },
            contentPadding = PaddingValues(start = gap, end = gap, bottom = dockClearance()),
            verticalArrangement = Arrangement.spacedBy(gap),
        ) {
            // Always exactly one item, so GalleryUiState.wallIndexOf can count on it.
            item(key = "__opening__", span = { GridItemSpan(maxLineSpan) }) { WallOpening(state) }

            itemsIndexed(
                items = uploads,
                key = { _, upload -> "upload_${upload.id}" },
                span = { index, _ -> GridItemSpan(uploadPlaces[index].span) },
            ) { index, upload ->
                UploadPrint(
                    upload = upload,
                    previewBitmap = state.previewBitmaps[upload.id],
                    onClick = onOpenQueueSheet,
                    modifier = Modifier
                        .animateItem(placementSpec = placementSpec)
                        .then(hung(uploadPlaces[index])),
                )
            }

            items(
                count = state.mediaItems.size,
                key = { index -> state.mediaItems[index].id },
                span = { index -> GridItemSpan(printPlaces[index].span) },
            ) { index ->
                val media = state.mediaItems[index]
                WallPrint(
                    media = media,
                    serverBaseUrl = state.config.serverBaseUrl,
                    previewBitmap = state.previewBitmaps[media.id],
                    marked = media.visibility == markedVisibility,
                    selectionMode = state.isSelectionMode,
                    selected = media.id in state.selectedMediaIds,
                    sharedTransitionScope = sharedTransitionScope,
                    isViewerOpen = isViewerOpen,
                    reducedMotion = reducedMotion,
                    onClick = { onMediaClick(media) },
                    onLongClick = { onMediaLongPress(media) },
                    modifier = Modifier
                        .animateItem(placementSpec = placementSpec)
                        .then(hung(printPlaces[index])),
                )
            }

            if (state.isLoadingMore) {
                item(key = "__loading_more__", span = { GridItemSpan(maxLineSpan) }) {
                    Text(
                        text = "加载中…",
                        style = MaterialTheme.typography.labelMedium,
                        color = ShizukuTheme.colors.inkTertiary,
                        modifier = Modifier.padding(ShizukuTokens.Space12),
                    )
                }
            }

            // Only reached with uploads on the wall: a load that failed still has to say so.
            if (state.wallNotice != null) {
                item(key = "__notice__", span = { GridItemSpan(maxLineSpan) }) { notice() }
            }

            // The wall ends where its last picture is: a colophon, never while more is still to come.
            if (state.nextCursor == null && state.mediaItems.isNotEmpty() && state.searchQuery.isBlank()) {
                item(key = "__colophon__", span = { GridItemSpan(maxLineSpan) }) {
                    Colophon(
                        state = state,
                        onBackToTop = {
                            scope.launch { if (reducedMotion) gridState.scrollToItem(0) else gridState.glideToTop() }
                        },
                    )
                }
            }
        }
    }
}

/**
 * Back to the top in one glide, however long the wall; for the foot of it, where its last item is on screen. Not `animateScrollToItem`: that guesses the way left from the
 * number of columns, and with [GRID_COLUMNS] of them every wall looks one row away, so it stops and starts at each row.
 * A long wall is cut short to its first screens before the glide; nothing is drawn in between.
 */
internal suspend fun LazyGridState.glideToTop() {
    val info = layoutInfo
    val last = info.visibleItemsInfo.lastOrNull() ?: return
    val belowTheScreen = last.offset.y + last.size.height + info.afterContentPadding - info.viewportEndOffset
    scrollToItem(0)
    var distance = scrollBy(info.viewportSize.height * GLIDE_SCREENS)
    // A short wall has no more than that: start from where it stood, not from its very end.
    if (!canScrollForward) distance += scrollBy(-belowTheScreen.coerceAtLeast(0).toFloat())
    animateScrollBy(-distance, tween(GLIDE_MS, easing = ShizukuTokens.ContinuityEasing))
    // Rounding on the way can leave a pixel.
    scrollToItem(0)
}

private const val GLIDE_SCREENS = 2f
private const val GLIDE_MS = 600

/** Where a picture hangs in the grid: how many fine columns it spans, how tall its row is, and its row's ends. */
internal data class WallPlace(val span: Int, val height: Float, val first: Boolean, val last: Boolean)

/** Turns rows into column spans. A boundary sits in the middle of each gap, so every picture is whole. */
internal fun placesOf(rows: List<WallRow>, ratios: List<Float>, wall: Float, gap: Float, columns: Int): List<WallPlace> =
    rows.flatMap { row ->
        val widths = (0 until row.count).map { ratios[row.start + it] * row.height }
        val used = widths.sum() + gap * (row.count - 1)
        var x = 0f
        var edge = 0
        widths.mapIndexed { k, width ->
            val last = k == row.count - 1
            x += width + if (last) 0f else gap / 2
            val next = if (last && used >= wall - 0.5f) columns else (x / wall * columns).roundToInt().coerceIn(edge + 1, columns)
            val place = WallPlace(span = next - edge, height = row.height, first = k == 0, last = last)
            edge = next
            x += if (last) 0f else gap / 2
            place
        }
    }

/** Two fingers resize the rows; one finger is left alone to scroll, tap and hold. */
private fun Modifier.pinchRows(onZoom: (Float) -> Unit): Modifier = pointerInput(Unit) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        do {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            if (event.changes.count { it.pressed } >= 2) {
                val zoom = event.calculateZoom()
                if (zoom != 1f) onZoom(zoom)
                event.changes.forEach { it.consume() }
            }
        } while (event.changes.any { it.pressed })
    }
}

/** A row's height before any pinch, and how far a pinch may take it. */
private const val ROW_HEIGHT = 132f
private const val ROW_HEIGHT_MIN = 84f
private const val ROW_HEIGHT_MAX = 260f

@OptIn(ExperimentalSharedTransitionApi::class, ExperimentalFoundationApi::class)
@Composable
private fun WallPrint(
    media: AdminMediaDto,
    serverBaseUrl: String,
    previewBitmap: ImageBitmap?,
    marked: Boolean,
    selectionMode: Boolean,
    selected: Boolean,
    sharedTransitionScope: SharedTransitionScope,
    isViewerOpen: Boolean,
    reducedMotion: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ShizukuTheme.colors
    val thumbHash = remember(media.thumbhash) { ThumbHashDecoder.decodeBase64ToImageBitmap(media.thumbhash) }
    val context = LocalContext.current
    val cacheKey = remember(serverBaseUrl, media.id) { thumbCacheKey(media.id, serverBaseUrl) }
    val thumb = remember(context, serverBaseUrl, media.id, media.thumbUrl) { thumbRequest(context, serverBaseUrl, media) }
    val cachedInMemory = remember(context, cacheKey) { previewBitmap != null || isPrintInMemoryCache(context, cacheKey) }
    // Saved with the grid item and seeded from Coil memory cache so switching collections never flashes blue.
    var inHand by rememberSaveable(media.id) { mutableStateOf(cachedInMemory) }
    var fromCache by remember(media.id) { mutableStateOf(cachedInMemory) }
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

    val notched = marked && !(selectionMode && selected)

    val interaction = remember { MutableInteractionSource() }
    with(sharedTransitionScope) {
        val shared = rememberSharedContentState(key = sharedMediaElementKey(media.id))
        Box(
            modifier = modifier
                .sharedElementWithCallerManagedVisibility(
                    sharedContentState = shared,
                    visible = !isViewerOpen,
                    boundsTransform = { _, _ ->
                        tween(
                            durationMillis = ShizukuTokens.motion(ShizukuTokens.MOTION_FULLSCREEN_MS, reducedMotion),
                            easing = ShizukuTokens.ContinuityEasing,
                        )
                    },
                )
                // Off the wall while it stands in the viewer. Otherwise this copy would be drawn on top of it.
                .drawWithContent {
                    if (!isViewerOpen || isTransitionActive || !shared.isMatchFound) {
                        drawContent()
                    }
                }
                .fillMaxSize()
                .indication(interaction, pressOnPrint())
                .clip(if (notched) ShapeNotchedPrint else ShizukuTokens.ShapePrint)
                .background(colors.ice)
                .combinedClickable(
                    interactionSource = interaction,
                    indication = null,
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
                            alpha = THUMB_HASH_ALPHA,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    AsyncImage(
                        model = thumb,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        onSuccess = { success ->
                            fromCache = success.result.dataSource != DataSource.NETWORK
                            inHand = true
                        },
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }

            PrintEdge()
            if (notched) {
                val isPublic = media.visibility == "public"
                WallNotch {
                    Icon(
                        imageVector = if (isPublic) ShizukuIcons.Drop else ShizukuIcons.Lock,
                        contentDescription = if (isPublic) "已公开" else "仅自己可见",
                        tint = colors.accentInk,
                        modifier = Modifier
                            .padding(start = 3.dp, top = 5.dp, end = 5.dp, bottom = 2.dp)
                            .then(if (isPublic) Modifier else Modifier.size(16.dp)),
                    )
                }
            }
            if (media.isGif) {
                Text(
                    text = "GIF",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.ink,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(6.dp)
                        .background(colors.badgeSurface, RoundedCornerShape(5.dp))
                        .padding(horizontal = 6.dp, vertical = 1.dp),
                )
            }
            if (selectionMode && selected) {
                Box(
                    modifier = Modifier
                        .matchParentSize()
                        .border(3.dp, colors.accentInk, ShizukuTokens.ShapePrint)
                        .padding(3.dp)
                        .border(2.dp, colors.wall, RectangleShape),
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
    val colors = ShizukuTheme.colors
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = modifier
            .fillMaxSize()
            .indication(interaction, pressOnPrint())
            .clip(ShapeNotchedPrint)
            .background(colors.ice)
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick),
    ) {
        RisingPicture(
            model = upload.localUri,
            previewBitmap = previewBitmap,
            level = upload.uploadLevel,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(),
        )
        PrintEdge()
        WallNotch {
            Text(
                text = upload.shortStatus,
                style = MaterialTheme.typography.labelMedium,
                color = if (upload.status == UploadQueueStatus.FAILED) colors.danger else colors.accentInk,
                modifier = Modifier.padding(start = 4.dp, top = 4.dp, end = 10.dp),
            )
        }
    }
}

/** A hairline so that a picture still has an edge on a matching wall. */
@Composable
private fun BoxScope.PrintEdge() {
    Box(
        modifier = Modifier
            .matchParentSize()
            .border(1.dp, ShizukuTheme.colors.printEdge, ShizukuTokens.ShapePrint),
    )
}

/** The picture gives up its bottom-left corner to the wall, and the label stands on the wall. */
@Composable
internal fun BoxScope.WallNotch(content: @Composable BoxScope.() -> Unit) {
    val wallColor = ShizukuTheme.colors.wall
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
                    color = wallColor,
                )
            },
        content = content,
    )
}

private val NotchRadius = 7.dp

/**
 * The notch covers the picture's bottom-left corner, so that corner stays square. Rounding it as
 * well would leave a faint arc of picture and hairline in the anti-aliased edge under the notch.
 */
private val ShapeNotchedPrint = RoundedCornerShape(
    topStart = ShizukuTokens.RadiusPrint,
    topEnd = ShizukuTokens.RadiusPrint,
    bottomEnd = ShizukuTokens.RadiusPrint,
    bottomStart = 0.dp,
)

/** Dark pictures would otherwise start as solid blue bricks on the white wall. */
private const val THUMB_HASH_ALPHA = 0.45f

internal fun sharedMediaElementKey(mediaId: String): String = "shizuku_media_$mediaId"

/** Room for the last row to scroll clear of the tallest dock (batch actions) and the gesture bar. */
@Composable
private fun dockClearance(): Dp =
    124.dp + bottomSafeInsets.asPaddingValues().calculateBottomPadding()
