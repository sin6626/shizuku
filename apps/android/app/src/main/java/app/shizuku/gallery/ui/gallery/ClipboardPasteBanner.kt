package app.shizuku.gallery.ui.gallery

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens

/**
 * The row the dock grows when a picture was just copied. The dock's bottom edge and every control in it stay
 * where they are: only its top moves up, uncovering the row in place. The whole row pastes except the cross.
 * No thumbnail: the clipboard has not been read yet, so it shows blank prints.
 */
@Composable
internal fun ClipboardPasteBanner(
    visible: Boolean,
    reducedMotion: Boolean,
    onPaste: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = ShizukuTheme.colors
    val motion = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)
    val ease = ShizukuTokens.ContinuityEasing
    val fade = tween<Float>(motion, easing = ease)
    AnimatedVisibility(
        visible = visible,
        enter = if (reducedMotion) {
            fadeIn(fade)
        } else {
            expandVertically(tween(motion, easing = ease), expandFrom = Alignment.Bottom) + fadeIn(fade)
        },
        // The words leave first, then the dock closes over the empty row.
        exit = if (reducedMotion) {
            fadeOut(fade)
        } else {
            shrinkVertically(tween(motion, easing = ease), shrinkTowards = Alignment.Bottom) +
                fadeOut(tween(motion / 2, easing = ease))
        },
        label = "clipboardPasteBanner",
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(BannerHeight)
                .padding(horizontal = ShizukuTokens.Space4),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .height(ShizukuTokens.TouchTarget)
                    // 4dp inside the dock's 16dp corner, so the pressed shape runs parallel to it.
                    .clip(ShizukuTokens.ShapeMenu)
                    .clickable(role = Role.Button, onClick = onPaste)
                    // The glyph's ink, not its 24dp box, starts on the line where "全部" starts below.
                    .padding(start = ShizukuTokens.Space8, end = ShizukuTokens.Space12),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
            ) {
                Icon(
                    imageVector = ShizukuIcons.BlankPrints,
                    contentDescription = null,
                    tint = colors.inkSecondary,
                )
                Text(
                    text = "刚复制的图片",
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = "粘贴",
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.accentInk,
                    maxLines = 1,
                )
            }
            // Same column as the plus below it.
            IconAction(
                icon = ShizukuIcons.Close,
                label = "关闭粘贴提示",
                tint = colors.inkTertiary,
                onClick = onDismiss,
            )
        }
    }
}

private val BannerHeight = 56.dp
