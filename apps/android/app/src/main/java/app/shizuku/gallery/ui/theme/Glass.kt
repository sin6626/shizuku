package app.shizuku.gallery.ui.theme

import android.os.Build
import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.animateFloat
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.GraphicsLayerScope
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.backdrops.emptyBackdrop
import com.kyant.backdrop.drawBackdrop
import com.kyant.backdrop.effects.blur
import com.kyant.backdrop.effects.lens
import com.kyant.backdrop.effects.vibrancy
import com.kyant.backdrop.highlight.Highlight
import com.kyant.backdrop.highlight.HighlightStyle
import com.kyant.backdrop.shadow.Shadow

/** What lies under the controls floating over the pictures, for their glass to bend and blur. */
val LocalPrintsBackdrop = staticCompositionLocalOf<Backdrop?> { null }

enum class GlassTint { Clear, Blue }

/** How far the light reaches from the finger. */
private val PressGlow = 72.dp

/**
 * Robolectric's Skia is older than Android 13's and cannot compile Backdrop's AGSL (the lens, the angled rim), so
 * screenshot tests draw the glass with its blur and a plain rim, without the bend.
 */
private val SHADERS = Build.FINGERPRINT != "robolectric"

/**
 * A drop of liquid glass lying on the prints (Backdrop): what is under its rim bends in towards the middle, with a
 * touch of blur, more colour and a bright edge. Only for the few controls that float over pictures; anything that
 * carries reading stays solid paper. Android 12 has the blur without the bend, and Android 11 and below a surface
 * that is nearly solid, so the words on it still read. With a [press] it swells and lights up under the finger.
 */
@Composable
fun Modifier.glass(shape: Shape, tint: GlassTint = GlassTint.Clear, press: GlassPress? = null): Modifier {
    val colors = ShizukuTheme.colors
    val backdrop = LocalPrintsBackdrop.current ?: emptyBackdrop()
    val blurs = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    val surface = when (tint) {
        GlassTint.Clear -> if (colors.isDark) Color(0xFF121820) else Color.White
        GlassTint.Blue -> colors.accent
    }.copy(
        alpha = when {
            !blurs -> 0.94f
            tint == GlassTint.Blue -> if (colors.isDark) 0.82f else 0.78f
            else -> if (colors.isDark) 0.55f else 0.5f
        },
    )
    val glow = if (tint == GlassTint.Clear && !colors.isDark) 0.5f else 0.28f
    val shadow = Shadow(
        radius = 22.dp,
        offset = DpOffset(0.dp, 8.dp),
        color = colors.shadow.copy(alpha = if (colors.isDark) 0.5f else 0.22f),
    )
    val swell: (GraphicsLayerScope.() -> Unit)? = if (press == null) {
        null
    } else {
        {
            scaleX = press.scale
            scaleY = press.scale
        }
    }
    return drawBackdrop(
        backdrop = backdrop,
        shape = { shape },
        effects = {
            vibrancy()
            blur(6.dp.toPx())
            if (SHADERS) lens(16.dp.toPx(), 26.dp.toPx())
        },
        highlight = { if (SHADERS) Highlight.Default else Highlight.Default.copy(style = HighlightStyle.Plain()) },
        shadow = { shadow },
        // The library's own scale, not a layer around the glass: it keeps what shows through where it really is.
        layerBlock = swell,
        onDrawSurface = {
            drawRect(surface)
            val lit = press?.amount?.coerceIn(0f, 1f) ?: 0f
            // Laid over, not added: bare wall is see-through to the backdrop, and light added there only thickens the
            // glass until white wall behind it and white light cancel out.
            if (press != null && lit > 0f) {
                drawRect(
                    brush = Brush.radialGradient(
                        colors = listOf(Color.White.copy(alpha = glow * lit), Color.Transparent),
                        center = press.at,
                        radius = PressGlow.toPx(),
                    ),
                )
            }
        },
    )
}

/**
 * Fades glass that comes and goes, without the offscreen buffer a plain fade composites through: that buffer is cut to
 * the glass's bounds and takes its shadow away, square, until the fade is over.
 */
@Composable
fun AnimatedVisibilityScope.glassFade(enter: FiniteAnimationSpec<Float>, exit: FiniteAnimationSpec<Float>): Modifier {
    val alpha by transition.animateFloat(
        transitionSpec = { if (targetState == EnterExitState.Visible) enter else exit },
        label = "glassFade",
    ) { if (it == EnterExitState.Visible) 1f else 0f }
    return Modifier.graphicsLayer {
        this.alpha = alpha
        compositingStrategy = CompositingStrategy.ModulateAlpha
    }
}
