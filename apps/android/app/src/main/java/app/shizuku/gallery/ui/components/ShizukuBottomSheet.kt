package app.shizuku.gallery.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.share.SHARE_SHEET_DISMISS_THRESHOLD_DP
import app.shizuku.gallery.ui.share.SHARE_SHEET_DISMISS_VELOCITY_DP_PER_SEC
import app.shizuku.gallery.ui.share.clampSheetDragOffset
import app.shizuku.gallery.ui.share.shouldDismissShareSheetOnRelease
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** The drag handle shared by sheets and the viewer's detail drawer. */
@Composable
fun GrabHandle() {
    val colors = ShizukuTheme.colors
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = ShizukuTokens.Space8, bottom = ShizukuTokens.Space12),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .size(width = 32.dp, height = 4.dp)
                .clip(ShizukuTokens.ShapeRound)
                .background(colors.edge),
        )
    }
}

/**
 * Solid white sheet. It follows the finger 1:1; a scrolling body scrolls first and hands over at its top. [onDismiss] runs only after the exit has settled.
 * Turning [visible] off closes it the same way from outside, when what it was showing is done; turning it back on before
 * the exit has settled brings the sheet back instead, and that exit never reaches [onDismiss].
 */
@Composable
fun ShizukuBottomSheet(
    onDismiss: () -> Unit,
    header: @Composable ColumnScope.() -> Unit,
    body: @Composable ColumnScope.(requestDismiss: () -> Unit) -> Unit,
    visible: Boolean = true,
) {
    val reducedMotion = rememberReducedMotion()
    val currentOnDismiss by rememberUpdatedState(onDismiss)
    val currentVisible by rememberUpdatedState(visible)
    val visibleState = remember { MutableTransitionState(false).apply { targetState = true } }
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val thresholdPx = with(density) { SHARE_SHEET_DISMISS_THRESHOLD_DP.dp.toPx() }
    val velocityThresholdPx = with(density) { SHARE_SHEET_DISMISS_VELOCITY_DP_PER_SEC.dp.toPx() }

    var pulledPx by remember { mutableFloatStateOf(0f) }
    var settling by remember { mutableStateOf<Job?>(null) }
    var sheetHeightPx by remember { mutableFloatStateOf(0f) }
    var dragDismissing by remember { mutableStateOf(false) }
    // Leaving because the host turned [visible] off, not because the person closed it.
    var hiddenByHost by remember { mutableStateOf(false) }

    val durationMs = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)
    val settleSpec = tween<Float>(durationMs, easing = ShizukuTokens.ContinuityEasing)
    val slideSpec = tween<IntOffset>(durationMs, easing = ShizukuTokens.ContinuityEasing)

    val requestDismiss = {
        if (!dragDismissing) {
            visibleState.targetState = false
        }
    }

    fun showAgain() {
        hiddenByHost = false
        settling?.cancel()
        dragDismissing = false
        visibleState.targetState = true
        settling = scope.launch {
            animate(initialValue = pulledPx, targetValue = 0f, animationSpec = settleSpec) { value, _ ->
                pulledPx = value
            }
        }
    }

    /** Off screen at last: closed for good, unless the host asked for it again on the way out. */
    fun leftTheScreen() {
        if (hiddenByHost && currentVisible) {
            showAgain()
        } else {
            currentOnDismiss()
        }
    }

    LaunchedEffect(visibleState.isIdle, visibleState.currentState) {
        if (!dragDismissing && visibleState.isIdle && !visibleState.currentState && !visibleState.targetState) {
            leftTheScreen()
        }
    }
    LaunchedEffect(visible) {
        if (!visible) {
            hiddenByHost = true
            requestDismiss()
        } else if (hiddenByHost) {
            showAgain()
        }
    }
    // Until it is fully off screen back belongs to the sheet; on the way out it is swallowed, never passed underneath.
    BackHandler(enabled = visibleState.currentState || visibleState.targetState) {
        if (visibleState.targetState) {
            requestDismiss()
        }
    }

    /** Moves with the finger, synchronously, and returns how much of [delta] it used. Not while it is leaving. */
    fun drag(delta: Float): Float {
        if (dragDismissing || !visibleState.targetState) {
            return 0f
        }
        settling?.cancel()
        val before = pulledPx
        pulledPx = clampSheetDragOffset(before, delta)
        return pulledPx - before
    }

    fun settle(velocityPxPerSec: Float) {
        if (dragDismissing || !visibleState.targetState) {
            return
        }
        dragDismissing = shouldDismissShareSheetOnRelease(
            dragOffsetPx = pulledPx,
            velocityPxPerSec = velocityPxPerSec,
            dismissThresholdPx = thresholdPx,
            velocityThresholdPxPerSec = velocityThresholdPx,
        )
        val target = if (dragDismissing) maxOf(sheetHeightPx, thresholdPx * 3f) else 0f
        settling = scope.launch {
            animate(initialValue = pulledPx, targetValue = target, animationSpec = settleSpec) { value, _ ->
                pulledPx = value
            }
            if (dragDismissing) {
                leftTheScreen()
            }
        }
    }

    val bodyScroll = remember {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset =
                if (available.y < 0f && pulledPx > 0f) Offset(0f, drag(available.y)) else Offset.Zero

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
                if (available.y > 0f && source == NestedScrollSource.UserInput) {
                    Offset(0f, drag(available.y))
                } else {
                    Offset.Zero
                }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (pulledPx <= 0f || dragDismissing || !visibleState.targetState) {
                    return Velocity.Zero
                }
                settle(available.y)
                return available
            }
        }
    }

    val colors = ShizukuTheme.colors
    val scrimColor = colors.scrim
    val sheetBorder = if (colors.isDark) {
        Modifier.border(1.dp, colors.separator, ShizukuTokens.ShapeSheet)
    } else {
        Modifier
    }

    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        AnimatedVisibility(
            visibleState = visibleState,
            enter = fadeIn(settleSpec),
            exit = fadeOut(settleSpec),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .drawBehind {
                        val pulled = if (sheetHeightPx > 0f) (pulledPx / sheetHeightPx).coerceIn(0f, 1f) else 0f
                        drawRect(scrimColor, alpha = 1f - pulled)
                    }
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = requestDismiss,
                    ),
            )
        }

        AnimatedVisibility(
            visibleState = visibleState,
            enter = if (reducedMotion) fadeIn(settleSpec) else slideInVertically(slideSpec) { it },
            exit = if (reducedMotion) fadeOut(settleSpec) else slideOutVertically(slideSpec) { it },
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .onSizeChanged { sheetHeightPx = it.height.toFloat() }
                    // Outside the offset: the node that reads the finger must not move with the sheet.
                    .draggable(
                        orientation = Orientation.Vertical,
                        state = rememberDraggableState { drag(it) },
                        onDragStopped = { velocity -> settle(velocity) },
                    )
                    .offset { IntOffset(0, pulledPx.roundToInt()) }
                    .clip(ShizukuTokens.ShapeSheet)
                    .background(colors.surface)
                    .then(sheetBorder)
                    // Keeps touches off the scrim without turning the whole sheet into one button.
                    .pointerInput(Unit) {}
                    .bottomSafePadding()
                    .imePadding()
                    .nestedScroll(bodyScroll),
            ) {
                GrabHandle()
                header()
                body(requestDismiss)
            }
        }
    }
}
