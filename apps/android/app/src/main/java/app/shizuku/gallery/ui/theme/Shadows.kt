package app.shizuku.gallery.ui.theme

import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Under floating layers, like the web `--shadow-float`. */
fun Modifier.floatShadow(corner: Dp): Modifier =
    softShadow(corner = corner, dropped = 12.dp, blur = 36.dp, inset = 8.dp, opacity = { 0.24f })

/** Under the picture being looked at, like the web `--shadow-print`. */
fun Modifier.printShadow(strength: () -> Float): Modifier =
    softShadow(corner = ShizukuTokens.RadiusPrint, dropped = 24.dp, blur = 52.dp, inset = 24.dp) { 0.34f * strength() }

/** Drawn by hand because platform elevation is tinted by the device and leaves seams on wide shapes. */
private fun Modifier.softShadow(corner: Dp, dropped: Dp, blur: Dp, inset: Dp, opacity: () -> Float): Modifier =
    drawBehind {
        val paint = Paint().apply { color = ShizukuColors.Wall }
        paint.asFrameworkPaint().setShadowLayer(
            blur.toPx(),
            0f,
            dropped.toPx(),
            ShizukuColors.Shadow.copy(alpha = opacity().coerceIn(0f, 1f)).toArgb(),
        )
        val edge = inset.toPx()
        if (opacity() > 0f && size.minDimension > edge * 2) {
            drawIntoCanvas {
                it.drawRoundRect(edge, edge, size.width - edge, size.height - edge, corner.toPx(), corner.toPx(), paint)
            }
        }
    }
