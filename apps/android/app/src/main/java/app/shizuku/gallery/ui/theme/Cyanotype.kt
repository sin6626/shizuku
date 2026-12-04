package app.shizuku.gallery.ui.theme

import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas

/*
 * The Shizuku mark: a picture is blue and white until it is in hand, then it develops into colour.
 * Same recipe as the web `.sz-cyan` + `.sz-mono`: grayscale, a little contrast, screened over one blue.
 * Screen over a constant is linear, so the whole thing is a single colour matrix.
 */

private const val MONO_GAIN = 1.14f * 1.12f
private const val MONO_LIFT = 1.14f * (0.5f - 0.56f)

/** [colour] 0 is the blue-and-white print, 1 is the picture itself. */
internal fun developMatrix(colour: Float): ColorMatrix {
    val mono = 1f - colour.coerceIn(0f, 1f)
    val blue = floatArrayOf(ShizukuColors.Cyan.red, ShizukuColors.Cyan.green, ShizukuColors.Cyan.blue)
    val luma = floatArrayOf(0.2126f, 0.7152f, 0.0722f)
    val matrix = ColorMatrix()
    for (row in 0..2) {
        val paper = 1f - blue[row]
        for (column in 0..2) {
            val kept = if (row == column) 1f - mono else 0f
            matrix[row, column] = kept + mono * paper * MONO_GAIN * luma[column]
        }
        matrix[row, 4] = mono * 255f * (blue[row] + paper * MONO_LIFT)
    }
    return matrix
}

/** Reads [colour] while drawing, so developing a picture never recomposes it. */
fun Modifier.cyanotype(colour: () -> Float): Modifier = drawWithContent {
    val amount = colour()
    if (amount >= 1f) drawContent() else drawMono(amount)
}

/** Colour rises from the bottom like water: [level] 0 is empty, 1 is full. */
fun Modifier.waterLevel(level: () -> Float): Modifier = drawWithContent {
    drawMono(colour = 0f)
    clipRect(top = size.height * (1f - level().coerceIn(0f, 1f))) {
        this@drawWithContent.drawContent()
    }
}

private fun ContentDrawScope.drawMono(colour: Float) {
    val paint = Paint().apply { colorFilter = ColorFilter.colorMatrix(developMatrix(colour)) }
    drawIntoCanvas { canvas ->
        canvas.saveLayer(Rect(0f, 0f, size.width, size.height), paint)
        drawContent()
        canvas.restore()
    }
}
