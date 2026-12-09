package app.shizuku.gallery.ui.theme

import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.platform.InspectorInfo

/*
 * The Shizuku mark: a picture is blue and white until it is in hand, then it develops into colour.
 * Same recipe as the web `.sz-cyan` + `.sz-mono`: grayscale, a little contrast, screened over one blue.
 * At night (`dark = true`), brightness is held down to 0.56 over deep ink blue so prints never glare.
 */

private const val LIGHT_MONO_GAIN = 1.14f * 1.12f
private const val LIGHT_MONO_LIFT = 1.14f * (0.5f - 0.56f)

private const val DARK_MONO_GAIN = 0.56f * 1.06f
private const val DARK_MONO_LIFT = 0.56f * (0.5f - 0.53f)

/** [colour] 0 is the cyanotype print, 1 is the picture itself. */
internal fun developMatrix(
    colour: Float,
    cyan: Color = ShizukuLightColors.cyan,
    dark: Boolean = false,
): ColorMatrix {
    val mono = 1f - colour.coerceIn(0f, 1f)
    val gain = if (dark) DARK_MONO_GAIN else LIGHT_MONO_GAIN
    val lift = if (dark) DARK_MONO_LIFT else LIGHT_MONO_LIFT
    val blue = floatArrayOf(cyan.red, cyan.green, cyan.blue)
    val luma = floatArrayOf(0.2126f, 0.7152f, 0.0722f)
    val matrix = ColorMatrix()
    for (row in 0..2) {
        val paper = 1f - blue[row]
        for (column in 0..2) {
            val kept = if (row == column) 1f - mono else 0f
            matrix[row, column] = kept + mono * paper * gain * luma[column]
        }
        matrix[row, 4] = mono * 255f * (blue[row] + paper * lift)
    }
    return matrix
}

/** Reads [colour] while drawing, so developing a picture never recomposes it. */
fun Modifier.cyanotype(colour: () -> Float): Modifier =
    this then CyanotypeElement(amount = colour, waterMode = false)

/** Colour rises from the bottom like water: [level] 0 is empty, 1 is full. */
fun Modifier.waterLevel(level: () -> Float): Modifier =
    this then CyanotypeElement(amount = level, waterMode = true)

private class CyanotypeElement(
    private val amount: () -> Float,
    private val waterMode: Boolean,
) : ModifierNodeElement<CyanotypeNode>() {
    override fun create(): CyanotypeNode = CyanotypeNode(amount = amount, waterMode = waterMode)

    override fun update(node: CyanotypeNode) {
        node.amount = amount
        node.waterMode = waterMode
    }

    override fun InspectorInfo.inspectableProperties() {
        name = if (waterMode) "waterLevel" else "cyanotype"
        properties["waterMode"] = waterMode
    }

    override fun equals(other: Any?): Boolean =
        this === other || (other is CyanotypeElement && waterMode == other.waterMode && amount === other.amount)

    override fun hashCode(): Int = 31 * waterMode.hashCode() + amount.hashCode()
}

private class CyanotypeNode(
    var amount: () -> Float,
    var waterMode: Boolean,
) : Modifier.Node(), DrawModifierNode, CompositionLocalConsumerModifierNode {
    override fun ContentDrawScope.draw() {
        val palette = currentValueOf(LocalShizukuColors)
        val value = amount()
        if (waterMode) {
            drawMono(colour = 0f, palette = palette)
            clipRect(top = size.height * (1f - value.coerceIn(0f, 1f))) {
                this@draw.drawContent()
            }
        } else if (value >= 1f) {
            drawContent()
        } else {
            drawMono(colour = value, palette = palette)
        }
    }

    private fun ContentDrawScope.drawMono(colour: Float, palette: ShizukuPalette) {
        val paint = Paint().apply {
            colorFilter = ColorFilter.colorMatrix(
                developMatrix(colour = colour, cyan = palette.cyan, dark = palette.isDark),
            )
        }
        drawIntoCanvas { canvas ->
            canvas.saveLayer(Rect(0f, 0f, size.width, size.height), paint)
            drawContent()
            canvas.restore()
        }
    }
}
