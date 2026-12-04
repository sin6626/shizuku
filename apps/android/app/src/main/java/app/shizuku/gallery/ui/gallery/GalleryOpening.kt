package app.shizuku.gallery.ui.gallery

import androidx.compose.foundation.Image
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import app.shizuku.gallery.R
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.ui.components.ActionButton
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens

/** First item of the wall: the house name, or the name of the collection on show. */
@Composable
internal fun WallOpening(
    state: GalleryUiState,
    onOpenSettings: () -> Unit,
    onOpenQueueSheet: () -> Unit,
) {
    when {
        state.searchQuery.isNotBlank() -> Spacer(modifier = Modifier.height(0.dp))
        state.selectedCollection != null -> CollectionOpening(state.selectedCollection)
        else -> Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp)
                .padding(start = ShizukuTokens.Space8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Image(
                painter = painterResource(id = R.drawable.ic_shizuku_brand_light),
                contentDescription = null,
                modifier = Modifier.size(28.dp),
            )
            Text(
                text = "Shizuku",
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier
                    .weight(1f)
                    .padding(start = ShizukuTokens.Space8),
            )
            when {
                state.failedUploadCount > 0 -> TextAction(
                    label = "${state.failedUploadCount} 张上传失败",
                    color = ShizukuColors.Danger,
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
}

/** The name grows until it fills the blank beside it. */
@Composable
private fun CollectionOpening(collection: AdminCollectionDto) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = ShizukuTokens.Space8, end = ShizukuTokens.Space8, top = 40.dp, bottom = 20.dp),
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
            )
        }
        Row(
            modifier = Modifier.padding(top = ShizukuTokens.Space12),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
        ) {
            if (collection.visibility == "public") {
                Icon(imageVector = ShizukuIcons.Drop, contentDescription = "已公开", tint = ShizukuColors.Accent)
            }
            Text(
                text = "${collection.mediaCount} 张",
                style = MaterialTheme.typography.labelLarge,
                color = ShizukuColors.InkTertiary,
            )
            if (collection.description.isNotBlank()) {
                Text(
                    text = collection.description,
                    style = MaterialTheme.typography.bodyMedium,
                    color = ShizukuColors.InkSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
internal fun WallNoticeText(
    notice: WallNotice,
    onOpenSettings: () -> Unit,
    onRetry: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = ShizukuTokens.Space8, end = ShizukuTokens.Space32, top = 96.dp),
        verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space24),
    ) {
        Text(
            text = notice.text,
            style = MaterialTheme.typography.headlineSmall,
            color = if (notice is WallNotice.Unconnected) ShizukuColors.Ink else ShizukuColors.InkTertiary,
        )
        when (notice) {
            is WallNotice.Empty -> Unit
            is WallNotice.Failed -> ActionButton(label = "重试", primary = false, onClick = onRetry)
            WallNotice.Unconnected -> ActionButton(label = "填写服务端", onClick = onOpenSettings)
        }
    }
}
