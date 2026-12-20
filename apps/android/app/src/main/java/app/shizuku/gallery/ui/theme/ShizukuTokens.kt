package app.shizuku.gallery.ui.theme

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.spring
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.unit.dp

object ShizukuTokens {
    val Space4 = 4.dp
    val Space8 = 8.dp
    val Space12 = 12.dp
    val Space16 = 16.dp
    val Space20 = 20.dp
    val Space24 = 24.dp
    val Space32 = 32.dp

    /** Between pictures, and between the wall and the screen edge. */
    val WallGap = 6.dp

    /** Smallest side of anything that can be tapped. */
    val TouchTarget = 48.dp

    /** A picture is photo paper, not a card. */
    val RadiusPrint = 3.dp

    val ShapePrint = RoundedCornerShape(RadiusPrint)
    val ShapeControl = RoundedCornerShape(8.dp)
    val ShapeMenu = RoundedCornerShape(12.dp)
    val ShapeDock = RoundedCornerShape(16.dp)
    val ShapeSheet = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp)
    val ShapeRound = CircleShape

    val IconBoxSize = 24.dp
    const val ICON_STROKE_WIDTH = 1.5f

    val ContinuityEasing = CubicBezierEasing(0.32f, 0.72f, 0f, 1f)
    const val MOTION_FULLSCREEN_MS = 480
    const val MOTION_MENU_MS = 380
    const val MOTION_PILL_MS = 420
    const val MOTION_DEVELOP_MS = 400
    const val MOTION_REDUCED_MS = 150

    /** The three springs of the Android design (artboard `shizuku-android`, 甲): settle, ease in, grow with a give. */
    fun <T> snap() = spring<T>(dampingRatio = 0.83f, stiffness = 420f)
    fun <T> soft() = spring<T>(dampingRatio = 0.81f, stiffness = 260f)
    fun <T> bounce() = spring<T>(dampingRatio = 0.62f, stiffness = 320f)

    fun motion(durationMs: Int, reducedMotion: Boolean): Int =
        if (reducedMotion) MOTION_REDUCED_MS else durationMs
}
