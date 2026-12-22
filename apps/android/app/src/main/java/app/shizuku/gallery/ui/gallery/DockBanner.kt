package app.shizuku.gallery.ui.gallery

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.update.UpdateState
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.theme.LocalGlassPress
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.followsFinger
import app.shizuku.gallery.ui.theme.glass
import app.shizuku.gallery.ui.theme.glassFade
import app.shizuku.gallery.ui.theme.rememberGlassPress
import com.kyant.shapes.Capsule
import com.kyant.shapes.RoundedRectangle

/**
 * The row the dock grows when a picture was just copied. The whole row pastes except the cross.
 * No thumbnail: the clipboard has not been read yet, so it shows blank prints.
 */
@Composable
internal fun ClipboardPasteBanner(
    visible: Boolean,
    reducedMotion: Boolean,
    onPaste: () -> Unit,
    onDismiss: () -> Unit,
) = DockBanner(
    visible = visible,
    reducedMotion = reducedMotion,
    icon = ShizukuIcons.BlankPrints,
    text = "刚复制的图片",
    action = "粘贴",
    closeLabel = "关闭粘贴提示",
    onAction = onPaste,
    onDismiss = onDismiss,
)

/**
 * The same row when a newer release is out. The whole row moves the update on (download, then
 * install) except the cross; while it downloads, the word at its end is how far it got.
 */
@Composable
internal fun UpdateBanner(
    update: UpdateState,
    visible: Boolean,
    reducedMotion: Boolean,
    onProceed: () -> Unit,
    onDismiss: () -> Unit,
) {
    DockBanner(
        visible = visible,
        reducedMotion = reducedMotion,
        icon = ShizukuIcons.Info,
        text = "有新版本 ${update.release?.version.orEmpty()}",
        action = update.action,
        closeLabel = "关闭更新提示",
        onAction = onProceed,
        onDismiss = onDismiss,
    )
}

/**
 * A drop of glass that rises over the dock. The dock and every control in it stay where they are; the cross
 * stands over the blue drop.
 */
@Composable
private fun DockBanner(
    visible: Boolean,
    reducedMotion: Boolean,
    icon: ImageVector,
    text: String,
    action: String,
    closeLabel: String,
    onAction: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = ShizukuTheme.colors
    val motion = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)
    val ease = ShizukuTokens.ContinuityEasing
    val fade = tween<Float>(motion, easing = ease)
    AnimatedVisibility(
        visible = visible,
        // Unclipped and faded per stroke (glassFade): a clip or an offscreen fade around the glass turns it milky and
        // cuts its shadow off for the whole change.
        enter = if (reducedMotion) {
            EnterTransition.None
        } else {
            expandVertically(tween(motion, easing = ease), expandFrom = Alignment.Bottom, clip = false)
        },
        // The words leave first, then the dock closes over the empty row.
        exit = if (reducedMotion) {
            ExitTransition.None
        } else {
            shrinkVertically(tween(motion, easing = ease), shrinkTowards = Alignment.Bottom, clip = false)
        },
        label = "dockBanner",
    ) {
        val press = rememberGlassPress()
        CompositionLocalProvider(LocalGlassPress provides press) {
            Row(
                modifier = glassFade(fade, if (reducedMotion) fade else tween(motion / 2, easing = ease))
                    .padding(bottom = ShizukuTokens.Space8)
                    .fillMaxWidth()
                    .height(BannerHeight)
                    .followsFinger(press)
                    .glass(RoundedRectangle(DockCorner), press = press)
                    .padding(start = ShizukuTokens.Space4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .height(ShizukuTokens.TouchTarget)
                        .clip(Capsule())
                        .clickable(role = Role.Button, onClick = onAction)
                        .padding(start = ShizukuTokens.Space12, end = ShizukuTokens.Space12),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                ) {
                    Icon(
                        imageVector = icon,
                        contentDescription = null,
                        tint = colors.inkSecondary,
                    )
                    Text(
                        text = text,
                        style = MaterialTheme.typography.labelLarge,
                        color = colors.ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        text = action,
                        style = MaterialTheme.typography.labelLarge,
                        color = colors.accentInk,
                        maxLines = 1,
                    )
                }
                // Same column as the blue drop below it.
                Box(modifier = Modifier.width(DockRowHeight), contentAlignment = Alignment.Center) {
                    IconAction(
                        icon = ShizukuIcons.Close,
                        label = closeLabel,
                        tint = colors.inkTertiary,
                        onClick = onDismiss,
                    )
                }
            }
        }
    }
}

private val BannerHeight = 56.dp
