package app.shizuku.gallery.ui.viewer

import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.zIndex
import app.shizuku.gallery.core.media.ThumbHashDecoder
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.gallery.displayRequest
import app.shizuku.gallery.ui.gallery.ratio
import app.shizuku.gallery.ui.gallery.sharedMediaElementKey
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.cyanotype
import app.shizuku.gallery.ui.theme.printShadow
import coil3.compose.AsyncImage
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.pow
import kotlin.math.roundToInt

private const val MOTION_ZOOM_MS = 300

/**
 * One picture of the viewer. [pulled] and [pullScale] are read while laying out, so a pull never recomposes it.
 * The page spans the whole stage; at rest the picture stands above the [panelHeight] of words over its foot,
 * and zoomed in it may cover all of it.
 */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
internal fun ViewerPage(
    media: AdminMediaDto,
    serverBaseUrl: String,
    previewBitmap: ImageBitmap?,
    isCurrentPage: Boolean,
    isPulled: Boolean,
    panelHeight: Float,
    distance: () -> Float,
    pulled: () -> Float,
    pullScale: () -> Float,
    reducedMotion: Boolean,
    sharedTransitionScope: SharedTransitionScope,
    animatedVisibilityScope: AnimatedVisibilityScope,
    onZoomedChange: (Boolean) -> Unit,
    onPullDragDelta: (Float) -> Unit,
    onPullDragEnd: (Float) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    var view by remember(media.id) { mutableStateOf(PrintView()) }
    var room by remember { mutableStateOf(Size.Zero) }
    var moving by remember { mutableStateOf<Job?>(null) }
    // The gesture outlives many recompositions, and letting go has to know about words written meanwhile.
    val endPull by rememberUpdatedState(onPullDragEnd)
    // So does the height of the words below: a double tap has to zoom around today's resting place.
    // Layout reads the parameter itself instead, so the picture moves in the same frame as the words.
    val wordsHeight by rememberUpdatedState(panelHeight)

    fun stage(size: Size = room, under: Float = wordsHeight) = with(density) {
        PrintStage(size, top = PrintTop.toPx(), bottom = TableMargin.toPx() + under, ratio = media.ratio, side = TableMargin.toPx())
    }

    fun moveTo(end: PrintView) {
        val start = view
        moving?.cancel()
        moving = scope.launch {
            animate(
                initialValue = 0f,
                targetValue = 1f,
                animationSpec = tween(
                    ShizukuTokens.motion(MOTION_ZOOM_MS, reducedMotion),
                    easing = ShizukuTokens.ContinuityEasing,
                ),
            ) { step, _ -> view = start.towards(end, step) }
        }
    }

    if (isCurrentPage) {
        LaunchedEffect(view.isZoomed) { onZoomedChange(view.isZoomed) }
    }
    LaunchedEffect(isCurrentPage) {
        if (!isCurrentPage && view.isZoomed) {
            moveTo(PrintView())
        }
    }

    Box(
        modifier = Modifier
            .zIndex(if (isCurrentPage) 1f else 0f)
            .fillMaxSize()
            .onSizeChanged { room = it.toSize() }
            .viewerZoomAndPullGestures(
                mediaId = media.id,
                currentScale = { view.zoom },
                canPanHorizontally = { deltaX ->
                    val moved = stage().look(view, view.zoom, moved = Offset(deltaX, 0f))
                    abs(moved.pan.x - view.pan.x) > 1f
                },
                onDoubleTap = { spot ->
                    moveTo(if (view.isZoomed) PrintView() else stage().let { it.look(view, it.doubleTapZoom(), about = spot) })
                },
                onTransform = { about, zoomChange, panChange ->
                    moving?.cancel()
                    val zoom = (view.zoom * zoomChange).coerceIn(1f, VIEWER_MAX_ZOOM)
                    view = stage().look(view, zoom, about, panChange)
                },
                onPullDragDelta = onPullDragDelta,
                onPullDragEnd = { endPull(it) },
            ),
    ) {
        val lift = animateFloatAsState(
            targetValue = if (isCurrentPage && !view.isZoomed) 1f else 0f,
            animationSpec = tween(ShizukuTokens.motion(ShizukuTokens.MOTION_PILL_MS, reducedMotion)),
            label = "printLift",
        )
        // Cut off by the words below, a shadow would read as an edge: less floor, less shadow.
        val floor = {
            val below = room.height - panelHeight - stage(under = panelHeight).bounds(view).bottom
            (below / with(density) { ShadowLength.toPx() }).coerceIn(0f, 1f).pow(2)
        }
        // A matched shared element is drawn on top of everything for as long as its slot on the wall exists.
        // That is right for a picture on its way or in the hand, and wrong for one standing on the stage.
        val shared = if (isCurrentPage) {
            val onItsWay = with(animatedVisibilityScope.transition) { currentState != targetState }
            with(sharedTransitionScope) {
                Modifier.sharedElement(
                    sharedContentState = rememberSharedContentState(key = sharedMediaElementKey(media.id)),
                    animatedVisibilityScope = animatedVisibilityScope,
                    boundsTransform = { _, _ ->
                        tween(
                            ShizukuTokens.motion(ShizukuTokens.MOTION_FULLSCREEN_MS, reducedMotion),
                            easing = ShizukuTokens.ContinuityEasing,
                        )
                    },
                    renderInOverlayDuringTransition = onItsWay || isPulled,
                )
            }
        } else {
            Modifier
        }

        // Standing on the light table, the print sits inside eight crop marks.
        val marks = ShizukuTheme.colors.inkTertiary
        Spacer(
            modifier = Modifier
                .fillMaxSize()
                .drawBehind {
                    val shown = lift.value
                    if (shown > 0f) {
                        cropMarks(stage(size, panelHeight).bounds(view, pulled(), pullScale()), marks.copy(alpha = shown))
                    }
                },
        )
        Box(
            modifier = Modifier
                .standingAt { size -> stage(size, panelHeight).bounds(view, pulled(), pullScale()) }
                .then(shared)
                .printShadow { lift.value * floor() }
                .clip(ShizukuTokens.ShapePrint)
                .background(ShizukuTheme.colors.ice)
                .cyanotype { 1f - abs(distance()) * 1.5f },
        ) {
            Picture(media, serverBaseUrl, previewBitmap)
        }
    }
}

private val ShadowLength = 64.dp

/** Below the glass drops, with room for the crop marks. */
private val PrintTop = 52.dp + 20.dp

/** Around a print at rest on the light table: room for its crop marks to stand clear. */
private val TableMargin = 32.dp

@Composable
private fun Picture(media: AdminMediaDto, serverBaseUrl: String, previewBitmap: ImageBitmap?) {
    val description = media.title ?: "全屏图片"
    if (previewBitmap != null) {
        Image(
            bitmap = previewBitmap,
            contentDescription = description,
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize(),
        )
        return
    }
    val context = LocalContext.current
    val thumbHash = remember(media.thumbhash) { ThumbHashDecoder.decodeBase64ToImageBitmap(media.thumbhash) }
    if (thumbHash != null) {
        Image(
            bitmap = thumbHash,
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize(),
        )
    }
    AsyncImage(
        model = remember(context, serverBaseUrl, media.id, media.displayUrl) {
            displayRequest(context, serverBaseUrl, media)
        },
        contentDescription = description,
        contentScale = ContentScale.Fit,
        modifier = Modifier.fillMaxSize(),
    )
}

/**
 * Zoom, pan and pull move the picture itself, not a layer around it: shared elements ignore layers, and the way
 * back to the wall starts from where the picture really stands.
 */
private fun Modifier.standingAt(bounds: (room: Size) -> Rect): Modifier = layout { measurable, constraints ->
    val at = bounds(Size(constraints.maxWidth.toFloat(), constraints.maxHeight.toFloat()))
    val print = measurable.measure(Constraints.fixed(at.width.roundToInt(), at.height.roundToInt()))
    layout(constraints.maxWidth, constraints.maxHeight) {
        print.place(at.left.roundToInt(), at.top.roundToInt())
    }
}
