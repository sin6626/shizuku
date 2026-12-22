package app.shizuku.gallery.ui.theme

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.IndicationNodeFactory
import androidx.compose.foundation.interaction.FocusInteraction
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.toRect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DelegatableNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.components.rememberReducedMotion
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * How a control answers a finger. Never Material's ripple: that fills the bounds of whatever holds the click, and
 * inside a glass capsule those are a square nobody drew. The thing itself gives way instead, by [shrink] over its
 * longer side, so a small icon and a wide button move as far under the finger.
 */
data class PressFeedback(
    val shrink: Dp = 0.dp,
    /** What is left of its strength while pressed. */
    val dim: Float = 1f,
    /** Laid over it while pressed or focused from a keyboard, cut to [shape] grown by [bleed] on either side. */
    val tint: Color = Color.Transparent,
    val shape: Shape = RectangleShape,
    val bleed: Dp = 0.dp,
) : IndicationNodeFactory {
    override fun create(interactionSource: InteractionSource): DelegatableNode = PressNode(interactionSource, this)
}

/** Icons and words with no face of their own. The app's default, so a new control cannot bring the ripple back. */
@Composable
fun pressOnWords(): PressFeedback = PressFeedback(shrink = give(), dim = 0.6f)

/** A face with a colour: goes outside its clip and background, so all of it gives way. */
@Composable
fun pressOnSolid(shape: Shape): PressFeedback =
    PressFeedback(shrink = give(), tint = ShizukuTheme.colors.ink.copy(alpha = 0.1f), shape = shape)

/** A picture: outside its clip as well, and nothing is laid over it. */
@Composable
fun pressOnPrint(): PressFeedback = PressFeedback(shrink = give(), dim = if (rememberReducedMotion()) 0.75f else 1f)

/** A line of a list stays where it is and turns faintly blue. */
@Composable
fun pressOnRow(shape: Shape = RectangleShape, bleed: Dp = 0.dp): PressFeedback =
    PressFeedback(tint = ShizukuTheme.colors.accent.copy(alpha = 0.08f), shape = shape, bleed = bleed)

@Composable
private fun give(): Dp = if (rememberReducedMotion()) 0.dp else 5.dp

private class PressNode(
    private val interactions: InteractionSource,
    private val look: PressFeedback,
) : Modifier.Node(), DrawModifierNode, CompositionLocalConsumerModifierNode {
    private lateinit var motion: PressMotion
    private var focused by mutableStateOf(false)

    /** The glass this control lies on, while it is being held down through it. */
    private var held: GlassPress? = null

    override fun onAttach() {
        motion = PressMotion(coroutineScope)
        coroutineScope.launch {
            interactions.interactions.collect { interaction ->
                when (interaction) {
                    is PressInteraction.Press -> {
                        motion.press()
                        held = currentValueOf(LocalGlassPress)?.also { it.press() }
                    }
                    is PressInteraction.Release, is PressInteraction.Cancel -> {
                        motion.release()
                        letGo()
                    }
                    is FocusInteraction.Focus -> focused = true
                    is FocusInteraction.Unfocus -> focused = false
                }
            }
        }
    }

    /** A control can be taken away under the finger (search takes the dock over): the glass must not stay down. */
    override fun onDetach() = letGo()

    private fun letGo() {
        held?.release()
        held = null
    }

    override fun ContentDrawScope.draw() {
        val amount = motion.amount
        if (amount == 0f && !focused) {
            drawContent()
            return
        }
        val pressed = amount.coerceIn(0f, 1f)
        scale(1f - amount * (look.shrink.toPx() / size.maxDimension.coerceAtLeast(1f))) {
            if (look.dim < 1f && pressed > 0f) {
                val canvas = drawContext.canvas
                canvas.saveLayer(size.toRect(), Paint().apply { alpha = 1f - (1f - look.dim) * pressed })
                this@draw.drawContent()
                canvas.restore()
            } else {
                this@draw.drawContent()
            }
            // Focus needs to be seen even where a press lays nothing over the content.
            val tint = if (focused && look.tint == Color.Transparent) Color.Gray.copy(alpha = 0.2f) else look.tint
            val strength = if (focused) 1f else pressed
            if (tint != Color.Transparent && strength > 0f) {
                val bleed = look.bleed.toPx()
                val outline = look.shape.createOutline(Size(size.width + bleed * 2, size.height), layoutDirection, this)
                translate(left = -bleed) { drawOutline(outline, tint, alpha = strength) }
            }
        }
    }
}

/** In quickly, back with one small overshoot. A tap too short to see is still played to the bottom before it lets go. */
internal class PressMotion(private val scope: CoroutineScope) {
    private val value = Animatable(0f)
    private var pressing: Job? = null
    private var releasing: Job? = null

    val amount: Float get() = value.value

    fun press() {
        releasing?.cancel()
        pressing = scope.launch { value.animateTo(1f, tween(PRESS_MS, easing = ShizukuTokens.ContinuityEasing)) }
    }

    fun release() {
        val pressed = pressing
        releasing = scope.launch {
            pressed?.join()
            value.animateTo(0f, ShizukuTokens.bounce())
        }
    }

    private companion object {
        const val PRESS_MS = 120
    }
}

/**
 * A finger on a drop of glass: the whole drop swells a little and lights up under it, whichever of its controls was
 * touched. The controls tell it through [LocalGlassPress], since only they know a real press: Compose lets a control
 * that is off swallow the touch like any other. [Modifier.followsFinger] on what holds them says where the finger is.
 */
@Stable
class GlassPress internal constructor(scope: CoroutineScope, private val still: Boolean) {
    private val motion = PressMotion(scope)

    /** 0 at rest, 1 held down; dips just below 0 on the way back. */
    val amount: Float get() = motion.amount

    /** The finger, in the glass's own pixels. */
    var at: Offset by mutableStateOf(Offset.Zero)
        private set

    val scale: Float get() = if (still) 1f else 1f + SWELL * motion.amount

    internal fun moveTo(position: Offset) {
        at = position
    }

    internal fun press() = motion.press()

    internal fun release() = motion.release()

    private companion object {
        const val SWELL = 0.03f
    }
}

/** Provided around the controls that lie on one piece of glass. */
val LocalGlassPress = staticCompositionLocalOf<GlassPress?> { null }

@Composable
fun rememberGlassPress(): GlassPress {
    val scope = rememberCoroutineScope()
    val still = rememberReducedMotion()
    return remember(scope, still) { GlassPress(scope, still) }
}

/** Watches without taking anything from the controls inside. */
fun Modifier.followsFinger(press: GlassPress): Modifier = pointerInput(press) {
    awaitPointerEventScope {
        while (true) {
            awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.pressed }?.let { press.moveTo(it.position) }
        }
    }
}
