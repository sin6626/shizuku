package app.shizuku.gallery.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.pressOnSolid

internal const val NEW_COLLECTION_TEST_TAG = "shizuku_new_collection"

/** Same limit as the server's collection name. */
private const val MAX_NAME_LENGTH = 120

/**
 * Stands at the end of a row of [NameChip]s. One tap and it grows into the line to write the name on, and back again:
 * one piece of paper that changes its width and its blue, never one thing swapped for another.
 * [compact] is the quiet form for a row that already has names in it: only the plus, at full touch size.
 * [writingWidth] lets a scrolling row give the name line all of its width, so no scrap of a neighbour stays beside it.
 * [anchor] is the side that stays put while it grows.
 * With [keepsName] the written name stays until whoever holds the chip takes it away, so a failed try can be sent
 * again; [busy] holds a second try back while the first is on its way.
 */
@Composable
fun NewCollectionChip(
    onCreate: (String) -> Unit,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
    writingWidth: Dp = 168.dp,
    anchor: Alignment = Alignment.CenterStart,
    keepsName: Boolean = false,
    busy: Boolean = false,
) {
    val colors = ShizukuTheme.colors
    val reducedMotion = rememberReducedMotion()
    val motion = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)
    val ease = ShizukuTokens.ContinuityEasing
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    var writing by rememberSaveable { mutableStateOf(false) }
    // Outlives the writing, for the line to still read it while it closes.
    var name by rememberSaveable { mutableStateOf("") }

    val start = {
        name = ""
        writing = true
    }
    // The keyboard goes first: a focused line taken away under an open one makes it jump up once more.
    val leave = {
        keyboard?.hide()
        focusManager.clearFocus(force = true)
        writing = false
    }
    val submit = {
        if (name.isBlank()) {
            leave()
        } else if (!busy) {
            if (!keepsName) leave()
            onCreate(name.trim())
        }
    }

    val interaction = remember { MutableInteractionSource() }
    val resting = if (compact) colors.chipSelected.copy(alpha = 0f) else colors.chip
    val paper by animateColorAsState(if (writing) colors.chipSelected else resting, tween(motion, easing = ease), label = "paper")
    val edge by animateColorAsState(
        targetValue = if (writing) colors.chipSelectedBorder else colors.chipSelectedBorder.copy(alpha = 0f),
        animationSpec = tween(motion, easing = ease),
        label = "edge",
    )
    AnimatedContent(
        targetState = writing,
        modifier = modifier
            .testTag(NEW_COLLECTION_TEST_TAG)
            .indication(interaction, pressOnSolid(ShizukuTokens.ShapeControl))
            .height(ShizukuTokens.TouchTarget)
            .clip(ShizukuTokens.ShapeControl)
            .background(paper)
            .border(1.dp, edge, ShizukuTokens.ShapeControl),
        transitionSpec = {
            fadeIn(tween(motion, easing = ease)) togetherWith fadeOut(tween(motion / 2, easing = ease)) using
                SizeTransform(clip = false) { _, _ -> if (reducedMotion) snap() else tween(motion, easing = ease) }
        },
        contentAlignment = anchor,
        label = "newCollection",
    ) { open ->
        // The plus turns into the cross that stands in its place.
        val turn = if (reducedMotion) 0f else turned(leaning = if (open) -QUARTER else QUARTER, durationMs = motion)
        when {
            open -> NameLine(
                name = name,
                live = writing,
                width = writingWidth,
                crossTurn = turn,
                onNameChange = { name = it.take(MAX_NAME_LENGTH) },
                onSubmit = submit,
                onLeave = leave,
            )

            compact -> IconAction(
                icon = ShizukuIcons.Plus,
                label = "新建合集",
                tint = colors.accentInk,
                onClick = start,
                modifier = Modifier.graphicsLayer { rotationZ = turn },
            )

            else -> Row(
                modifier = Modifier
                    .fillMaxHeight()
                    .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = start)
                    .padding(start = ShizukuTokens.Space8, end = ShizukuTokens.Space16),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
            ) {
                Icon(
                    imageVector = ShizukuIcons.Plus,
                    contentDescription = null,
                    tint = colors.accentInk,
                    modifier = Modifier.size(20.dp),
                )
                Text(text = "新建合集", style = MaterialTheme.typography.labelLarge, color = colors.accentInk, maxLines = 1)
            }
        }
    }
}

/** The line itself. No longer [live], it only fades out: it takes no touch, no focus and no back. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun NameLine(
    name: String,
    live: Boolean,
    width: Dp,
    crossTurn: Float,
    onNameChange: (String) -> Unit,
    onSubmit: () -> Unit,
    onLeave: () -> Unit,
) {
    val colors = ShizukuTheme.colors
    val focus = remember { FocusRequester() }
    LaunchedEffect(live) { if (live) focus.requestFocus() }
    // Back leaves the name unwritten, like the cross does.
    BackHandler(enabled = live, onBack = onLeave)
    // Putting the keyboard away before a word was written means "never mind" as well.
    val imeVisible = WindowInsets.isImeVisible
    var imeSeen by remember { mutableStateOf(false) }
    LaunchedEffect(imeVisible) {
        if (imeVisible) {
            imeSeen = true
        } else if (imeSeen && live && name.isBlank()) {
            onLeave()
        }
    }
    BasicTextField(
        value = name,
        onValueChange = onNameChange,
        enabled = live,
        singleLine = true,
        textStyle = MaterialTheme.typography.labelLarge,
        cursorBrush = SolidColor(colors.accentInk),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onSubmit() }),
        modifier = Modifier
            .height(ShizukuTokens.TouchTarget)
            .width(width)
            .focusRequester(focus)
            .semantics { contentDescription = "合集名" },
        decorationBox = { field ->
            Row(
                modifier = Modifier.padding(start = ShizukuTokens.Space16),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(modifier = Modifier.weight(1f)) {
                    if (name.isEmpty()) {
                        Text(
                            text = "合集名",
                            style = MaterialTheme.typography.labelLarge,
                            color = colors.inkTertiary,
                        )
                    }
                    field()
                }
                AnimatedContent(
                    targetState = name.isBlank(),
                    transitionSpec = {
                        val quick = tween<Float>(ShizukuTokens.MOTION_REDUCED_MS)
                        (fadeIn(quick) + scaleIn(quick, initialScale = 0.7f)) togetherWith
                            (fadeOut(quick) + scaleOut(quick, targetScale = 0.7f))
                    },
                    label = "crossOrTick",
                ) { blank ->
                    IconAction(
                        icon = if (blank) ShizukuIcons.Close else ShizukuIcons.Check,
                        label = if (blank) "不建了" else "建好",
                        tint = colors.accentInk,
                        onClick = { if (live) onSubmit() },
                        modifier = Modifier.graphicsLayer { rotationZ = if (blank) crossTurn else 0f },
                    )
                }
            }
        },
    )
}

private const val QUARTER = 45f

/** Upright while it is there, [leaning] while it comes or goes. */
@Composable
private fun AnimatedVisibilityScope.turned(leaning: Float, durationMs: Int): Float {
    val turn by transition.animateFloat(
        transitionSpec = { tween(durationMs, easing = ShizukuTokens.ContinuityEasing) },
        label = "turn",
    ) { if (it == EnterExitState.Visible) 0f else leaning }
    return turn
}
