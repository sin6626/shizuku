package app.shizuku.gallery.ui.gallery

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import app.shizuku.gallery.R
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens

internal val WallBarHeight = 56.dp

/** First item of the wall: room under the bar, and the name of the collection on show. */
@Composable
internal fun WallOpening(state: GalleryUiState) {
    Column {
        Spacer(modifier = Modifier.height(WallBarHeight))
        if (state.selectedCollection != null && state.searchQuery.isBlank()) {
            CollectionOpening(state.selectedCollection)
        }
    }
}

/** Always as tall, whatever it says, so the wall below never jumps. */
@Composable
internal fun WallBar(
    state: GalleryUiState,
    onOpenSettings: () -> Unit,
    onOpenQueueSheet: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ShizukuTheme.colors
    val darkBrandFilter = remember {
        ColorFilter.colorMatrix(ColorMatrix().apply { setToScale(0.86f, 0.86f, 0.86f, 1f) })
    }
    Row(
        modifier = modifier
            .fillMaxWidth()
            .height(WallBarHeight)
            .background(colors.wall)
            // Same edges as the pictures, and the words start with the collection names.
            .padding(start = ShizukuTokens.Space12, end = ShizukuTokens.WallGap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val searching = state.searchQuery.isNotBlank()
        if (!searching) {
            Image(
                painter = painterResource(id = R.drawable.ic_shizuku_brand_light),
                contentDescription = null,
                colorFilter = if (colors.isDark) darkBrandFilter else null,
                modifier = Modifier.size(28.dp),
            )
        }
        Text(
            text = when {
                searching -> state.searchSummary
                state.selectedCollection != null -> ""
                else -> "Shizuku"
            },
            style = MaterialTheme.typography.titleLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier
                .weight(1f)
                .padding(start = ShizukuTokens.Space8),
        )
        when {
            state.failedUploadCount > 0 -> TextAction(
                label = "${state.failedUploadCount} 张上传失败",
                color = colors.danger,
                onClick = onOpenQueueSheet,
            )

            state.activeUploadCount > 0 -> TextAction(
                label = "${state.activeUploadCount} 张待同步",
                onClick = onOpenQueueSheet,
            )
        }
        IconAction(icon = ShizukuIcons.Settings, label = "设置", onClick = onOpenSettings)
    }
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
