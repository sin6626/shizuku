package app.shizuku.gallery.ui.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.theme.ShizukuDataFont
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur

internal val WallBarHeight = 56.dp

/** Below the bar the blur fades out over this much more wall, so the bar has no hard edge. */
private val WallBarFade = 24.dp

/** First item of the wall: room under the status bar and the bar, and the name of the collection on show. */
@Composable
internal fun WallOpening(state: GalleryUiState) {
    Column {
        Spacer(modifier = Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
        Spacer(modifier = Modifier.height(WallBarHeight))
        if (state.selectedCollection != null && state.searchQuery.isBlank()) {
            CollectionOpening(state.selectedCollection)
        }
    }
}

/**
 * The wall runs on under the bar, blurred (Haze) and fading out below it with no hard edge. The bar says the name,
 * or what a search found, and what is on its way; the water line under it fills as the wall is seen. Always as tall,
 * whatever it says, so the wall never jumps.
 */
@Composable
internal fun WallBar(
    state: GalleryUiState,
    haze: HazeState,
    level: () -> Float,
    onToggleSelectAll: () -> Unit,
    onClearSelection: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenQueueSheet: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ShizukuTheme.colors
    val display = MaterialTheme.typography.displayLarge.fontFamily
    val style = remember(colors.wall) {
        HazeBlurStyle {
            blurRadius(18.dp)
            backgroundColor(colors.wall)
            colorEffects(listOf(HazeColorEffect.tint(colors.wall.copy(alpha = 0.58f))))
            fallbackColorEffect(HazeColorEffect.tint(colors.wall.copy(alpha = 0.92f)))
            mask(Brush.verticalGradient(0f to Color.Black, 0.64f to Color.Black, 1f to Color.Transparent))
        }
    }
    Box(
        modifier = modifier
            .fillMaxWidth()
            .hazeBlur(input = HazeInput.Sources(haze), style = style),
    ) {
        Column {
            Spacer(modifier = Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(WallBarHeight)
                    .padding(start = ShizukuTokens.Space16, end = ShizukuTokens.Space8),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                when {
                    // Choosing: the bar says which and how many, and how to take all or be done.
                    state.isSelectionMode -> {
                        Row(
                            modifier = Modifier.weight(1f),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                        ) {
                            Text(
                                text = "№ ${state.chosenDropNumbers()}",
                                fontFamily = ShizukuDataFont,
                                fontSize = 13.sp,
                                color = colors.accentInk,
                                maxLines = 1,
                            )
                            Text(
                                text = "已选 ${state.selectedMediaIds.size} 张",
                                style = MaterialTheme.typography.titleMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        TextAction(
                            label = if (state.allSelected) "取消全选" else "全选",
                            color = colors.inkSecondary,
                            onClick = onToggleSelectAll,
                        )
                        TextAction(label = "完成", onClick = onClearSelection)
                    }

                    state.searchQuery.isNotBlank() -> Text(
                        text = state.searchSummary,
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )

                    else -> Row(modifier = Modifier.weight(1f), verticalAlignment = Alignment.Bottom) {
                        Text(text = "雫", fontFamily = display, fontSize = 23.sp, lineHeight = 28.sp, color = colors.ink)
                        Text(
                            text = "shizuku",
                            fontFamily = display,
                            fontSize = 19.sp,
                            lineHeight = 24.sp,
                            color = colors.inkSecondary,
                            modifier = Modifier.padding(start = 6.dp),
                        )
                    }
                }
                if (!state.isSelectionMode) {
                    when {
                        state.failedUploadCount > 0 -> TextAction(
                            label = "${state.failedUploadCount} 张上传失败",
                            color = colors.danger,
                            onClick = onOpenQueueSheet,
                        )

                        state.activeUploadCount > 0 -> TextAction(
                            label = "↑ ${state.activeUploadCount} 张在路上",
                            color = colors.inkSecondary,
                            onClick = onOpenQueueSheet,
                        )
                    }
                }
                // Settings live in the table of contents; without a server there is no dock to open it from.
                if (!state.config.isConfigured) {
                    IconAction(icon = ShizukuIcons.Settings, label = "设置", onClick = onOpenSettings)
                }
            }
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(2.dp)
                    .offset(y = (-2).dp)
                    .graphicsLayer {
                        scaleX = level().coerceIn(0f, 1f)
                        transformOrigin = TransformOrigin(0f, 0.5f)
                    }
                    .background(colors.accent),
            )
            Spacer(modifier = Modifier.height(WallBarFade))
        }
    }
}

/** The drop numbers of the two latest chosen pictures, counted down from the wall's total. */
private fun GalleryUiState.chosenDropNumbers(): String {
    val total = wallTotal ?: mediaItems.size
    val numbers = mediaItems.withIndex()
        .filter { it.value.id in selectedMediaIds }
        .take(2)
        .map { dropNo(total - it.index) }
    return numbers.joinToString(" · ").ifEmpty { "———" }
}

/** The name grows until it fills the blank beside it. */
@Composable
private fun CollectionOpening(collection: AdminCollectionDto) {
    val colors = ShizukuTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = ShizukuTokens.Space8, end = ShizukuTokens.Space8, top = ShizukuTokens.Space8, bottom = ShizukuTokens.Space20),
    ) {
        BoxWithConstraints {
            // A Chinese character is one em wide, a Latin letter a little over half.
            val ems = collection.name.sumOf { if (it.code > 0x2E80) 1.0 else 0.58 }.toFloat().coerceAtLeast(1f)
            val size = (maxWidth / ems).coerceIn(34.dp, 80.dp)
            Text(
                text = collection.name,
                style = MaterialTheme.typography.displayLarge.copy(
                    fontSize = with(LocalDensity.current) { size.toSp() },
                    lineHeight = 1.15.em,
                    letterSpacing = (-0.03).em,
                ),
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Row(
            modifier = Modifier.padding(top = ShizukuTokens.Space12),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
        ) {
            if (collection.visibility == "public") {
                Icon(imageVector = ShizukuIcons.Drop, contentDescription = "已公开", tint = colors.accentInk)
            }
            Text(
                text = "${collection.mediaCount} 张",
                style = MaterialTheme.typography.labelLarge,
                color = colors.inkTertiary,
            )
            if (collection.description.isNotBlank()) {
                Text(
                    text = collection.description,
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.inkSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}
