package app.shizuku.gallery.ui.theme

import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Under floating layers, like the web `--shadow-float`. Plain dark in dark mode, never coloured glow. */
fun Modifier.floatShadow(corner: Dp): Modifier =
    softShadow(
        corner = corner,
        dropped = 12.dp,
        blur = 36.dp,
        inset = 8.dp,
        useSurface = true,
        opacity = { dark -> if (dark) 0.50f else 0.24f },
    )

/** Under the picture being looked at, like the web `--shadow-print`. Zero halo/backlight in dark mode. */
fun Modifier.printShadow(strength: () -> Float): Modifier =
    softShadow(
        corner = ShizukuTokens.RadiusPrint,
        dropped = 24.dp,
        blur = 52.dp,
        inset = 24.dp,
        useSurface = false,
        opacity = { dark -> (if (dark) 0.56f else 0.34f) * strength() },
    )

/** Drawn by hand because platform elevation is tinted by the device and leaves seams on wide shapes. */
private fun Modifier.softShadow(
    corner: Dp,
    dropped: Dp,
    blur: Dp,
    inset: Dp,
    useSurface: Boolean,
    opacity: (isDark: Boolean) -> Float,
): Modifier = this then SoftShadowElement(
    corner = corner,
    dropped = dropped,
    blur = blur,
    inset = inset,
    useSurface = useSurface,
    opacity = opacity,
)

private class SoftShadowElement(
    private val corner: Dp,
    private val dropped: Dp,
    private val blur: Dp,
    private val inset: Dp,
    private val useSurface: Boolean,
    private val opacity: (isDark: Boolean) -> Float,
) : ModifierNodeElement<SoftShadowNode>() {
    override fun create(): SoftShadowNode = SoftShadowNode(corner, dropped, blur, inset, useSurface, opacity)

    override fun update(node: SoftShadowNode) {
        node.corner = corner
        node.dropped = dropped
        node.blur = blur
        node.inset = inset
        node.useSurface = useSurface
        node.opacity = opacity
    }

    override fun InspectorInfo.inspectableProperties() {
        name = "softShadow"
        properties["corner"] = corner
        properties["useSurface"] = useSurface
    }

    override fun equals(other: Any?): Boolean =
        this === other || (
            other is SoftShadowElement &&
                corner == other.corner &&
                dropped == other.dropped &&
                blur == other.blur &&
                inset == other.inset &&
                useSurface == other.useSurface &&
                opacity === other.opacity
            )

    override fun hashCode(): Int {
        var result = corner.hashCode()
        result = 31 * result + dropped.hashCode()
        result = 31 * result + blur.hashCode()
        result = 31 * result + inset.hashCode()
        result = 31 * result + useSurface.hashCode()
        result = 31 * result + opacity.hashCode()
        return result
    }
}

private class SoftShadowNode(
    var corner: Dp,
    var dropped: Dp,
    var blur: Dp,
    var inset: Dp,
    var useSurface: Boolean,
    var opacity: (isDark: Boolean) -> Float,
) : Modifier.Node(), DrawModifierNode, CompositionLocalConsumerModifierNode {
    override fun ContentDrawScope.draw() {
        val palette = currentValueOf(LocalShizukuColors)
        val alpha = opacity(palette.isDark).coerceIn(0f, 1f)
        val edge = inset.toPx()
        if (alpha > 0f && size.minDimension > edge * 2) {
            val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
                color = (if (useSurface) palette.surface else palette.wall).toArgb()
                setShadowLayer(
                    blur.toPx(),
                    0f,
                    dropped.toPx(),
                    palette.shadow.copy(alpha = alpha).toArgb(),
                )
            }
            drawIntoCanvas {
                it.nativeCanvas.drawRoundRect(
                    edge,
                    edge,
                    size.width - edge,
                    size.height - edge,
                    corner.toPx(),
                    corner.toPx(),
                    paint,
                )
            }
        }
        drawContent()
    }
}
