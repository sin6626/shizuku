package app.shizuku.gallery.ui.theme

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.unit.dp

/**
 * 4dp spacing grid, 8dp-28dp radii ladder, icon frame sizing, and Continuity easing.
 */
object ShizukuTokens {
    val Space4 = 4.dp
    val Space8 = 8.dp
    val Space12 = 12.dp
    val Space16 = 16.dp
    val Space20 = 20.dp
    val Space24 = 24.dp
    val Space32 = 32.dp
    val Space48 = 48.dp

    val GalleryGap = 12.dp
    val ScreenHorizontalPadding = 16.dp

    val RadiusControl = 8.dp
    val RadiusTile = 12.dp
    val RadiusPanel = 16.dp
    val RadiusDialog = 24.dp
    val RadiusSheet = 28.dp

    val ShapeControl = RoundedCornerShape(RadiusControl)
    val ShapeTile = RoundedCornerShape(RadiusTile)
    val ShapePanel = RoundedCornerShape(RadiusPanel)
    val ShapeDialog = RoundedCornerShape(RadiusDialog)
    val ShapeSheetTop = RoundedCornerShape(topStart = RadiusSheet, topEnd = RadiusSheet)
    val ShapePill = CircleShape

    val IconBoxSize = 24.dp
    val IconGlyphSize = 18.dp
    const val ICON_STROKE_WIDTH = 1.5f

    val ContinuityEasing = CubicBezierEasing(0.32f, 0.72f, 0f, 1f)
    const val MOTION_FULLSCREEN_MS = 480
    const val MOTION_MENU_MS = 380
    const val MOTION_PILL_MS = 420
    const val MOTION_REDUCED_MS = 150
}
