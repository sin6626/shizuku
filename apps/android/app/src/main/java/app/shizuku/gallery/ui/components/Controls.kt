package app.shizuku.gallery.ui.components

import android.provider.Settings
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.config.ThemeMode
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import kotlin.math.ceil

/** True when system animations are off: motion falls back to a 150ms fade. */
@Composable
fun rememberReducedMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
}

@Composable
fun IconAction(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = ShizukuTheme.colors.inkSecondary,
    enabled: Boolean = true,
) {
    Box(
        modifier = modifier
            .size(ShizukuTokens.TouchTarget)
            .clip(ShizukuTokens.ShapeControl)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .alpha(if (enabled) 1f else 0.45f),
        contentAlignment = Alignment.Center,
    ) {
        Icon(imageVector = icon, contentDescription = label, tint = tint)
    }
}

/** Plain words that act. */
@Composable
fun TextAction(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    color: Color = ShizukuTheme.colors.accentInk,
    enabled: Boolean = true,
) {
    Box(
        modifier = modifier
            .widthIn(min = ShizukuTokens.TouchTarget)
            .height(ShizukuTokens.TouchTarget)
            .clip(ShizukuTokens.ShapeControl)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .alpha(if (enabled) 1f else 0.45f)
            .padding(horizontal = ShizukuTokens.Space12),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelLarge,
            color = color,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
fun ActionButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    primary: Boolean = true,
    enabled: Boolean = true,
    danger: Boolean = false,
    highlighted: Boolean = false,
    leadingIcon: ImageVector? = null,
) {
    val colors = ShizukuTheme.colors
    val fillTone = if (danger) colors.dangerFill else colors.accent
    val inkTone = if (danger) colors.danger else colors.ink
    val containerColor = when {
        primary -> fillTone
        highlighted -> colors.chipSelected
        else -> colors.fill
    }
    val labelColor = when {
        primary -> colors.onAccent
        highlighted -> colors.accentInk
        else -> inkTone
    }
    // At night a faded fill melts into the wall: a resting secondary button keeps its face and a hairline,
    // and only its words step back.
    val quietAtNight = colors.isDark && !primary && !enabled
    val borderColor = when {
        highlighted && !primary && colors.chipSelectedBorder != Color.Transparent -> colors.chipSelectedBorder
        quietAtNight -> colors.separator
        else -> Color.Transparent
    }
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed) 0.98f else 1f,
        animationSpec = tween(durationMillis = 120, easing = ShizukuTokens.ContinuityEasing),
        label = "press",
    )
    Box(
        modifier = modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .alpha(if (enabled || quietAtNight) 1f else 0.45f)
            .height(52.dp)
            .clip(ShizukuTokens.ShapeControl)
            .background(containerColor)
            .then(
                if (borderColor != Color.Transparent) {
                    Modifier.border(1.dp, borderColor, ShizukuTokens.ShapeControl)
                } else {
                    Modifier
                },
            )
            .clickable(
                interactionSource = interaction,
                indication = LocalIndication.current,
                enabled = enabled,
                role = Role.Button,
                onClick = onClick,
            )
            .padding(horizontal = ShizukuTokens.Space12),
        contentAlignment = Alignment.Center,
    ) {
        val contentModifier = if (quietAtNight) Modifier.alpha(0.45f) else Modifier
        if (leadingIcon != null) {
            Row(
                modifier = contentModifier,
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
            ) {
                Icon(
                    imageVector = leadingIcon,
                    contentDescription = null,
                    tint = labelColor,
                    modifier = Modifier.size(18.dp),
                )
                Text(
                    text = label,
                    style = MaterialTheme.typography.titleMedium,
                    color = labelColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        } else {
            Text(
                text = label,
                style = MaterialTheme.typography.titleMedium,
                color = labelColor,
                maxLines = 1,
                modifier = contentModifier,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** The switch always answers "on public display?". Off says who can see it instead, never a second name for the switch. */
@Composable
fun VisibilityToggle(
    isPublic: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val colors = ShizukuTheme.colors
    val motion = ShizukuTokens.motion(ShizukuTokens.MOTION_PILL_MS / 2, rememberReducedMotion())
    val track by animateColorAsState(
        targetValue = if (isPublic) colors.accent else colors.edge,
        animationSpec = tween(motion, easing = ShizukuTokens.ContinuityEasing),
        label = "track",
    )
    val thumb by animateDpAsState(
        targetValue = if (isPublic) 20.dp else 2.dp,
        animationSpec = tween(motion, easing = ShizukuTokens.ContinuityEasing),
        label = "thumb",
    )
    Row(
        modifier = modifier
            .height(ShizukuTokens.TouchTarget)
            .clip(ShizukuTokens.ShapeControl)
            .toggleable(value = isPublic, enabled = enabled, role = Role.Switch, onValueChange = { onToggle() })
            .padding(start = ShizukuTokens.Space8),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
    ) {
        if (isPublic) {
            Icon(imageVector = ShizukuIcons.Drop, contentDescription = null, tint = colors.accentInk)
        }
        Column(horizontalAlignment = Alignment.End) {
            Text(text = "公开", style = MaterialTheme.typography.labelLarge)
            if (!isPublic) {
                Text(
                    text = "仅自己可见",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.inkTertiary,
                )
            }
        }
        Box(
            modifier = Modifier
                .size(width = 42.dp, height = 24.dp)
                .clip(ShizukuTokens.ShapeRound)
                .background(track),
            contentAlignment = Alignment.CenterStart,
        ) {
            Box(
                modifier = Modifier
                    .offset { IntOffset(thumb.roundToPx(), 0) }
                    .size(20.dp)
                    .clip(ShizukuTokens.ShapeRound)
                    .background(colors.switchThumb),
            )
        }
    }
}

/** A line to write on: no box, one hairline that turns blue while writing. */
@Composable
fun LineField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    singleLine: Boolean = true,
    secret: Boolean = false,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    trailing: (@Composable RowScope.() -> Unit)? = null,
) {
    val colors = ShizukuTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val line = if (focused) colors.accentInk else colors.separator
    // Only words that really run past the field fade out; a short one keeps its last letter.
    var textWidth by remember { mutableIntStateOf(0) }
    var roomWidth by remember { mutableIntStateOf(0) }
    val overflows = textWidth > roomWidth
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = singleLine,
        maxLines = if (singleLine) 1 else 3,
        keyboardOptions = keyboardOptions,
        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        interactionSource = interaction,
        textStyle = MaterialTheme.typography.bodyLarge,
        cursorBrush = SolidColor(colors.accentInk),
        onTextLayout = { layout -> textWidth = ceil(layout.getLineRight(0)).toInt() },
        modifier = modifier
            .fillMaxWidth()
            .drawBehind {
                val y = size.height - 0.5.dp.toPx()
                drawLine(line, Offset(0f, y), Offset(size.width, y), strokeWidth = 1.dp.toPx())
            },
        decorationBox = { field ->
            Row(
                modifier = Modifier.heightIn(min = 52.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = label,
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.inkTertiary,
                    modifier = Modifier.width(52.dp),
                )
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .onSizeChanged { roomWidth = it.width }
                        .then(if (singleLine && !focused && overflows) Modifier.softEnd() else Modifier)
                        .padding(vertical = ShizukuTokens.Space12),
                ) {
                    if (value.isEmpty()) {
                        Text(
                            text = placeholder,
                            style = MaterialTheme.typography.bodyLarge,
                            color = colors.inkTertiary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    field()
                }
                trailing?.invoke(this)
            }
        },
    )
}

/** A line longer than its field runs out softly instead of cutting a letter in half. */
private fun Modifier.softEnd(): Modifier = this
    .graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
    .drawWithContent {
        drawContent()
        drawRect(
            brush = Brush.horizontalGradient(
                0f to Color.Black,
                1f to Color.Transparent,
                startX = size.width - ShizukuTokens.Space16.toPx(),
                endX = size.width,
            ),
            blendMode = BlendMode.DstIn,
        )
    }

/** A collection name that can be picked; picked ones read in blue with a tick. */
@Composable
fun NameChip(
    name: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ShizukuTheme.colors
    val borderMod = if (selected && colors.chipSelectedBorder != Color.Transparent) {
        Modifier.border(1.dp, colors.chipSelectedBorder, ShizukuTokens.ShapeControl)
    } else {
        Modifier
    }
    Row(
        modifier = modifier
            .heightIn(min = ShizukuTokens.TouchTarget)
            .clip(ShizukuTokens.ShapeControl)
            .background(if (selected) colors.chipSelected else colors.chip)
            .then(borderMod)
            .toggleable(value = selected, role = Role.Checkbox, onValueChange = { onClick() })
            .padding(start = if (selected) ShizukuTokens.Space8 else ShizukuTokens.Space16, end = ShizukuTokens.Space16),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
    ) {
        if (selected) {
            Icon(
                imageVector = ShizukuIcons.Check,
                contentDescription = null,
                tint = colors.accentInk,
                modifier = Modifier.size(20.dp),
            )
        }
        Text(
            text = name,
            style = MaterialTheme.typography.labelLarge,
            color = if (selected) colors.accentInk else colors.inkSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * Three-state restrained segmented control for Follow System / Light / Dark appearance.
 * One plain track, one thumb that slides between the three places (no frame around a frame).
 */
@Composable
fun ThemeModeSegmentedControl(
    selected: ThemeMode,
    onSelect: (ThemeMode) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ShizukuTheme.colors
    val reducedMotion = rememberReducedMotion()
    val segmentShape = RoundedCornerShape(6.dp)
    val modes = ThemeMode.entries
    val slot by animateFloatAsState(
        targetValue = modes.indexOf(selected).toFloat(),
        animationSpec = tween(
            durationMillis = ShizukuTokens.motion(ShizukuTokens.MOTION_PILL_MS, reducedMotion),
            easing = ShizukuTokens.ContinuityEasing,
        ),
        label = "themeModeThumb",
    )
    BoxWithConstraints(
        modifier = modifier
            .fillMaxWidth()
            .height(52.dp)
            .clip(ShizukuTokens.ShapeControl)
            .background(colors.fill)
            .padding(2.dp),
    ) {
        val segmentWidth = maxWidth / modes.size
        // Dark lifts the thumb the same way a picked collection chip is lifted; light keeps a white sheet.
        Box(
            modifier = Modifier
                .offset { IntOffset((segmentWidth * slot).roundToPx(), 0) }
                .width(segmentWidth)
                .fillMaxHeight()
                .background(if (colors.isDark) colors.chipSelected else colors.wall, segmentShape)
                .border(1.dp, if (colors.isDark) colors.chipSelectedBorder else colors.separator, segmentShape),
        )
        Row(modifier = Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
            modes.forEach { mode ->
                val picked = mode == selected
                // Only a move within one theme fades; across light and dark the words change with the track,
                // or for a moment they would be pale on white or dim on black.
                val textColor = key(colors.isDark) {
                    animateColorAsState(
                        targetValue = if (picked) colors.ink else colors.inkSecondary,
                        animationSpec = tween(ShizukuTokens.motion(ShizukuTokens.MOTION_PILL_MS, reducedMotion)),
                        label = "themeModeLabel",
                    ).value
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clip(segmentShape)
                        .selectable(
                            selected = picked,
                            role = Role.Tab,
                            onClick = { onSelect(mode) },
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = mode.label,
                        style = MaterialTheme.typography.labelLarge,
                        color = textColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}
