package app.shizuku.gallery.ui.viewer

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.gallery.isGif
import app.shizuku.gallery.ui.share.formatByteSize
import java.time.Instant
import java.time.ZoneId
import kotlin.math.abs

/**
 * Custom pager-friendly gesture modifier for the full-screen viewer stage:
 * - Double-tap toggles 1x / 2.25x zoom around the tapped spot
 * - Multi-touch (>= 2 pointers) always handles pinch zoom + pan
 * - Single-finger at 1x NEVER consumes horizontal swipes (yields cleanly to HorizontalPager),
 *   and locks onto 1:1 vertical pull-to-dismiss only on clear downward drag past touchSlop
 * - Single-finger while zoomed (> 1.02x) pans inside bounds and yields horizontal edge overscroll
 *   back to HorizontalPager
 */
internal fun Modifier.viewerZoomAndPullGestures(
    mediaId: String,
    currentScale: () -> Float,
    canPanHorizontally: (deltaX: Float) -> Boolean,
    onDoubleTap: (spot: Offset) -> Unit,
    onTransform: (about: Offset, zoomChange: Float, panChange: Offset) -> Unit,
    onPullDragDelta: (deltaY: Float) -> Unit,
    onPullDragEnd: (velocityY: Float) -> Unit,
): Modifier = this
    .pointerInput(mediaId) {
        detectTapGestures(onDoubleTap = onDoubleTap)
    }
    .pointerInput(mediaId) {
        val touchSlop = viewConfiguration.touchSlop
        awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false)
            var hadMultiTouch = false
            var panLocked = false
            var pullLocked = false
            var yieldedToPager = false
            var totalDx = 0f
            var totalDy = 0f
            var lastPullDelta = 0f

            do {
                val event = awaitPointerEvent()
                val pressedChanges = event.changes.filter { it.pressed }
                val pressedCount = pressedChanges.size
                if (pressedCount == 0) {
                    break
                }

                if (pressedCount >= 2) {
                    if (pullLocked) {
                        pullLocked = false
                        onPullDragEnd(0f)
                    }
                    hadMultiTouch = true
                    yieldedToPager = false
                    val zoomChange = event.calculateZoom()
                    val panChange = event.calculatePan()
                    if (zoomChange != 1f || panChange != Offset.Zero) {
                        onTransform(event.calculateCentroid(useCurrent = false), zoomChange, panChange)
                        event.changes.forEach { change ->
                            if (change.positionChanged()) {
                                change.consume()
                            }
                        }
                    }
                    continue
                }

                // Single pointer remaining after a pinch: ignore until fingers lift
                if (hadMultiTouch) {
                    continue
                }

                val panChange = event.calculatePan()
                if (panChange == Offset.Zero) {
                    continue
                }

                val scale = currentScale()
                if (scale > 1.02f) {
                    if (yieldedToPager) {
                        continue
                    }
                    if (!panLocked) {
                        totalDx += panChange.x
                        totalDy += panChange.y
                        val distSq = totalDx * totalDx + totalDy * totalDy
                        if (distSq > touchSlop * touchSlop) {
                            val horizontalDominant = abs(totalDx) > abs(totalDy)
                            if (horizontalDominant && !canPanHorizontally(totalDx)) {
                                yieldedToPager = true
                                continue
                            }
                            panLocked = true
                            onTransform(Offset.Zero, 1f, Offset(totalDx, totalDy))
                            event.changes.forEach { if (it.positionChanged()) it.consume() }
                        }
                    } else {
                        val horizontalDominant = abs(panChange.x) > abs(panChange.y)
                        if (horizontalDominant && !canPanHorizontally(panChange.x)) {
                            // Reached zoomed image edge: yield remaining horizontal swipe to pager
                            yieldedToPager = true
                            panLocked = false
                            continue
                        }
                        onTransform(Offset.Zero, 1f, panChange)
                        event.changes.forEach { if (it.positionChanged()) it.consume() }
                    }
                } else {
                    // 1x resting state: never consume horizontal swipes so HorizontalPager pages freely
                    if (yieldedToPager) {
                        continue
                    }
                    if (!pullLocked) {
                        totalDx += panChange.x
                        totalDy += panChange.y
                        when {
                            abs(totalDx) > touchSlop && abs(totalDx) >= abs(totalDy) -> {
                                yieldedToPager = true
                            }

                            totalDy < -touchSlop -> {
                                yieldedToPager = true
                            }

                            totalDy > touchSlop && totalDy > abs(totalDx) * 1.15f -> {
                                pullLocked = true
                                lastPullDelta = totalDy
                                onPullDragDelta(totalDy)
                                event.changes.forEach { if (it.positionChanged()) it.consume() }
                            }
                        }
                    } else {
                        lastPullDelta = panChange.y
                        onPullDragDelta(panChange.y)
                        event.changes.forEach { if (it.positionChanged()) it.consume() }
                    }
                }
            } while (event.changes.any { it.pressed })

            if (pullLocked) {
                onPullDragEnd(lastPullDelta * 45f)
            }
        }
    }

internal const val VIEWER_DISMISS_THRESHOLD_DP = 108f
internal const val VIEWER_MIN_PULL_SCALE = 0.82f

internal fun computeViewerDragProgress(dragOffsetPx: Float, dismissThresholdPx: Float): Float {
    if (dismissThresholdPx <= 0f || dragOffsetPx <= 0f) {
        return 0f
    }
    return (dragOffsetPx / (dismissThresholdPx * 2f)).coerceIn(0f, 1f)
}

internal fun computeViewerPullScale(progress: Float): Float {
    val clamped = progress.coerceIn(0f, 1f)
    return 1f - clamped * (1f - VIEWER_MIN_PULL_SCALE)
}

/** The viewer's own words are gone before the wall behind them shows, so two top bars never overlap. */
internal fun computeViewerChromeAlpha(progress: Float): Float = (1f - progress * 3f).coerceIn(0f, 1f)

internal fun computeViewerBackdropAlpha(progress: Float): Float = (1.4f - progress * 1.2f).coerceIn(0f, 1f)

internal fun shouldDismissViewerPull(
    dragOffsetPx: Float,
    velocityPxPerSec: Float,
    dismissThresholdPx: Float,
): Boolean = dragOffsetPx >= dismissThresholdPx || (velocityPxPerSec >= 900f && dragOffsetPx > 24f)

internal fun resolveViewerPanelDragTarget(
    currentlyExpanded: Boolean,
    accumulatedDragY: Float,
    velocityY: Float,
    thresholdPx: Float,
): Boolean = when {
    accumulatedDragY <= -thresholdPx || velocityY <= -600f -> true
    accumulatedDragY >= thresholdPx || velocityY >= 600f -> false
    else -> currentlyExpanded
}

/** The day it was taken in, then its size, format and weight: the wall itself shows no dates. */
internal fun formatViewerTechMeta(media: AdminMediaDto, zone: ZoneId = ZoneId.systemDefault()): String {
    val parts = mutableListOf(Instant.ofEpochMilli(media.createdAt).atZone(zone).toLocalDate().toString())
    if (media.width > 0 && media.height > 0) {
        parts.add("${media.width} × ${media.height}")
    }
    val fmt = when {
        media.isGif -> "GIF"
        media.mimeType.equals("image/png", ignoreCase = true) -> "PNG"
        media.mimeType.equals("image/webp", ignoreCase = true) -> "WebP"
        else -> "JPEG"
    }
    parts.add(fmt)
    if (media.sizeBytes > 0L) {
        parts.add(formatByteSize(media.sizeBytes))
    }
    return parts.joinToString(" · ")
}
