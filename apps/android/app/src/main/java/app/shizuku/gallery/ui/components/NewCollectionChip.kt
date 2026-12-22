package app.shizuku.gallery.ui.components

import androidx.activity.compose.BackHandler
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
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

/** Same limit as the server's collection name. */
private const val MAX_NAME_LENGTH = 120

/**
 * Stands at the end of a row of [NameChip]s. One tap turns it into the line to write the name on.
 * [compact] is the quiet form for a row that already has names in it: only the plus, at full touch size.
 * [writingWidth] lets a scrolling row give the name line all of its width, so no scrap of a neighbour stays beside it.
 * With [keepsName] the written name stays until whoever holds the chip takes it away, so a failed try can be sent
 * again; [busy] holds a second try back while the first is on its way.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NewCollectionChip(
    onCreate: (String) -> Unit,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
    writingWidth: Dp = 168.dp,
    keepsName: Boolean = false,
    busy: Boolean = false,
) {
    val colors = ShizukuTheme.colors
    var name by rememberSaveable { mutableStateOf<String?>(null) }
    val writing = name
    val interaction = remember { MutableInteractionSource() }
    val shape = modifier
        .indication(interaction, pressOnSolid(ShizukuTokens.ShapeControl))
        .height(ShizukuTokens.TouchTarget)
        .clip(ShizukuTokens.ShapeControl)

    if (writing == null && compact) {
        IconAction(
            icon = ShizukuIcons.Plus,
            label = "新建合集",
            tint = colors.accentInk,
            onClick = { name = "" },
            modifier = modifier,
        )
        return
    }
    if (writing == null) {
        Row(
            modifier = shape
                .background(colors.chip)
                .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = { name = "" })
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
        return
    }

    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    // Back leaves the name unwritten, like the cross does.
    BackHandler { name = null }
    // Putting the keyboard away before a word was written means "never mind" as well.
    val imeVisible = WindowInsets.isImeVisible
    var imeSeen by remember { mutableStateOf(false) }
    LaunchedEffect(imeVisible) {
        if (imeVisible) {
            imeSeen = true
        } else if (imeSeen && name.isNullOrBlank()) {
            name = null
        }
    }
    val submit = {
        if (writing.isBlank()) {
            name = null
        } else if (!busy) {
            if (!keepsName) name = null
            onCreate(writing.trim())
        }
    }
    val borderMod = if (colors.chipSelectedBorder != Color.Transparent) {
        Modifier.border(1.dp, colors.chipSelectedBorder, ShizukuTokens.ShapeControl)
    } else {
        Modifier
    }
    BasicTextField(
        value = writing,
        onValueChange = { name = it.take(MAX_NAME_LENGTH) },
        singleLine = true,
        textStyle = MaterialTheme.typography.labelLarge,
        cursorBrush = SolidColor(colors.accentInk),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { submit() }),
        modifier = shape
            .width(writingWidth)
            .background(colors.chipSelected)
            .then(borderMod)
            .focusRequester(focus)
            .semantics { contentDescription = "合集名" },
        decorationBox = { field ->
            Row(
                modifier = Modifier.padding(start = ShizukuTokens.Space16),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(modifier = Modifier.weight(1f)) {
                    if (writing.isEmpty()) {
                        Text(
                            text = "合集名",
                            style = MaterialTheme.typography.labelLarge,
                            color = colors.inkTertiary,
                        )
                    }
                    field()
                }
                IconAction(
                    icon = if (writing.isBlank()) ShizukuIcons.Close else ShizukuIcons.Check,
                    label = if (writing.isBlank()) "不建了" else "建好",
                    tint = colors.accentInk,
                    onClick = submit,
                )
            }
        },
    )
}
