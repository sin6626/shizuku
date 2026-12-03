package app.shizuku.gallery.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.share.SHARE_SHEET_DISMISS_THRESHOLD_DP
import app.shizuku.gallery.ui.share.SHARE_SHEET_DISMISS_VELOCITY_DP_PER_SEC
import app.shizuku.gallery.ui.share.clampSheetDragOffset
import app.shizuku.gallery.ui.share.shouldDismissShareSheetOnRelease
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuTokens
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/**
 * Unified light-only solid #FFFFFF 28dp rounded bottom sheet with:
 * - ContinuityEasing slide-in/slide-out (or 150ms fade when reducedMotion is enabled)
 * - 1:1 vertical drag-to-dismiss on the grab handle + header with threshold/velocity settle
 * - Linked backdrop scrim fade and deferred dismiss callback after exit settles
 */
@Composable
fun ShizukuBottomSheet(
    reducedMotion: Boolean,
    onDismiss: () -> Unit,
    headerContent: @Composable ColumnScope.() -> Unit,
    bodyContent: @Composable ColumnScope.(requestDismiss: () -> Unit) -> Unit,
) {
    val backdropInteraction = remember { MutableInteractionSource() }
    val sheetInteraction = remember { MutableInteractionSource() }
    val visibleState = remember { MutableTransitionState(false).apply { targetState = true } }
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val dismissThresholdPx = remember(density) {
        with(density) { SHARE_SHEET_DISMISS_THRESHOLD_DP.dp.toPx() }
    }
    val dismissVelocityThresholdPx = remember(density) {
        with(density) { SHARE_SHEET_DISMISS_VELOCITY_DP_PER_SEC.dp.toPx() }
    }

    val dragOffsetY = remember { Animatable(0f) }
    var sheetHeightPx by remember { mutableFloatStateOf(0f) }
    var dragDismissing by remember { mutableStateOf(false) }

    val requestDismiss = {
        if (!dragDismissing) {
            visibleState.targetState = false
        }
    }

    LaunchedEffect(visibleState.isIdle, visibleState.currentState) {
        if (!dragDismissing && visibleState.isIdle && !visibleState.currentState && !visibleState.targetState) {
            onDismiss()
        }
    }
    BackHandler(enabled = visibleState.targetState && !dragDismissing) { requestDismiss() }

    val durationMs = if (reducedMotion) ShizukuTokens.MOTION_REDUCED_MS else ShizukuTokens.MOTION_MENU_MS
    val fadeSpec = tween<Float>(durationMillis = durationMs, easing = ShizukuTokens.ContinuityEasing)

    suspend fun settleDrag(velocityPxPerSec: Float) {
        if (dragDismissing) {
            return
        }
        val shouldDismiss = shouldDismissShareSheetOnRelease(
            dragOffsetPx = dragOffsetY.value,
            velocityPxPerSec = velocityPxPerSec,
            dismissThresholdPx = dismissThresholdPx,
            velocityThresholdPxPerSec = dismissVelocityThresholdPx,
        )
        if (shouldDismiss) {
            dragDismissing = true
            val exitTargetPx = maxOf(sheetHeightPx, dismissThresholdPx * 3f)
            dragOffsetY.animateTo(
                targetValue = exitTargetPx,
                animationSpec = tween(durationMs, easing = ShizukuTokens.ContinuityEasing),
            )
            onDismiss()
        } else {
            dragOffsetY.animateTo(
                targetValue = 0f,
                animationSpec = tween(durationMs, easing = ShizukuTokens.ContinuityEasing),
            )
        }
    }

    val draggableState = rememberDraggableState { delta ->
        if (!dragDismissing) {
            scope.launch {
                dragOffsetY.snapTo(clampSheetDragOffset(dragOffsetY.value, delta))
            }
        }
    }

    val dragProgress = if (sheetHeightPx > 0f) {
        (dragOffsetY.value / sheetHeightPx).coerceIn(0f, 1f)
    } else {
        0f
    }
    val scrimColor = Color(0x33181818).copy(alpha = 0.2f * (1f - dragProgress))

    Box(
        modifier = Modifier.fillMaxSize(),
        contentAlignment = Alignment.BottomCenter,
    ) {
        AnimatedVisibility(
            visibleState = visibleState,
            enter = fadeIn(fadeSpec),
            exit = fadeOut(fadeSpec),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(scrimColor)
                    .clickable(
                        interactionSource = backdropInteraction,
                        indication = null,
                        onClick = requestDismiss,
                    ),
            )
        }

        AnimatedVisibility(
            visibleState = visibleState,
            enter = if (reducedMotion) {
                fadeIn(fadeSpec)
            } else {
                slideInVertically(
                    animationSpec = tween(durationMs, easing = ShizukuTokens.ContinuityEasing),
                    initialOffsetY = { it },
                )
            },
            exit = if (reducedMotion) {
                fadeOut(fadeSpec)
            } else {
                slideOutVertically(
                    animationSpec = tween(durationMs, easing = ShizukuTokens.ContinuityEasing),
                    targetOffsetY = { it },
                )
            },
        ) {
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .onSizeChanged { sheetHeightPx = it.height.toFloat() }
                    .offset { IntOffset(0, dragOffsetY.value.roundToInt()) }
                    .clickable(
                        interactionSource = sheetInteraction,
                        indication = null,
                        onClick = {},
                    ),
                shape = ShizukuTokens.ShapeSheetTop,
                color = ShizukuColors.SurfacePanel,
                border = BorderStroke(1.dp, ShizukuColors.Separator),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .imePadding()
                        .navigationBarsPadding(),
                ) {
                    // Dedicated 1:1 vertical drag zone (grab handle + sheet header)
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .draggable(
                                orientation = Orientation.Vertical,
                                state = draggableState,
                                onDragStopped = { velocity ->
                                    scope.launch { settleDrag(velocity) }
                                },
                            )
                            .padding(horizontal = ShizukuTokens.Space24),
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = ShizukuTokens.Space12, bottom = ShizukuTokens.Space16),
                            contentAlignment = Alignment.Center,
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(width = 36.dp, height = 4.dp)
                                    .clip(ShizukuTokens.ShapePill)
                                    .background(Color(0x24181818)),
                            )
                        }
                        headerContent()
                    }

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = ShizukuTokens.Space24),
                    ) {
                        bodyContent(requestDismiss)
                    }
                }
            }
        }
    }
}
