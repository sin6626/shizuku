package app.shizuku.gallery.ui.viewer

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.center
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.util.lerp

internal const val VIEWER_DOUBLE_TAP_ZOOM = 2.25f
internal const val VIEWER_MAX_ZOOM = 4f

/** How far into a picture, and how far it was moved from its resting place. */
internal data class PrintView(val zoom: Float = 1f, val pan: Offset = Offset.Zero) {
    val isZoomed: Boolean
        get() = zoom > 1.02f

    fun towards(end: PrintView, step: Float) = PrintView(lerp(zoom, end.zoom, step), lerp(pan, end.pan, step))
}

/**
 * The room one picture is looked at in, in pixels. At rest the picture keeps clear of [top], [bottom] and [side]
 * on either hand; zoomed in, it may use the whole room.
 */
internal class PrintStage(private val room: Size, top: Float, bottom: Float, ratio: Float, side: Float = 0f) {
    /** The margins only make the print smaller at rest: a double tap goes as far in as it would without them. */
    private val unmargined = minOf(room.height - top - bottom, room.width / ratio).coerceAtLeast(0f)

    private val resting: Rect = run {
        val height = minOf(room.height - top - bottom, (room.width - side * 2f) / ratio).coerceAtLeast(0f)
        val size = Size(height * ratio, height)
        Rect(Offset(room.width / 2f, (top + room.height - bottom) / 2f) - size.center, size)
    }

    /** How far a double tap zooms in from rest. */
    fun doubleTapZoom(): Float =
        (VIEWER_DOUBLE_TAP_ZOOM * if (resting.height > 0f) unmargined / resting.height else 1f).coerceAtMost(VIEWER_MAX_ZOOM)

    fun bounds(view: PrintView, pulled: Float = 0f, scale: Float = 1f): Rect {
        val size = resting.size * (view.zoom * scale)
        return Rect(resting.center + view.pan + Offset(0f, pulled) - size.center, size)
    }

    /** Zooms around [about], so the spot under the finger stays under it, then moves along by [moved]. */
    fun look(view: PrintView, zoom: Float, about: Offset = Offset.Zero, moved: Offset = Offset.Zero): PrintView {
        val change = zoom / view.zoom
        val pan = (about - resting.center) * (1f - change) + view.pan * change + moved
        return PrintView(
            zoom = zoom,
            pan = Offset(
                x = hold(pan.x, resting.center.x, resting.width * zoom, room.width),
                y = hold(pan.y, resting.center.y, resting.height * zoom, room.height),
            ),
        )
    }

    /** A picture larger than the room always covers it; a smaller one stays inside, as near its place as it can. */
    private fun hold(pan: Float, center: Float, length: Float, room: Float): Float {
        val start = length / 2f - center
        val end = room - center - length / 2f
        return (if (length > room) pan else 0f).coerceIn(minOf(start, end), maxOf(start, end))
    }
}
