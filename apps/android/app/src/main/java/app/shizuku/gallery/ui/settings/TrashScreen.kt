package app.shizuku.gallery.ui.settings

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.selection.toggleable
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
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.components.ActionButton
import app.shizuku.gallery.ui.components.ChoiceSheet
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.components.bottomSafePadding
import app.shizuku.gallery.ui.gallery.NoticeLayout
import app.shizuku.gallery.ui.gallery.TrashUiState
import app.shizuku.gallery.ui.gallery.thumbRequest
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.cyanotype
import app.shizuku.gallery.ui.theme.pressOnPrint
import coil3.compose.AsyncImage

/** Pictures thrown away have lost their colour; the ones picked to be saved get it back. */
@Composable
fun TrashScreen(
    trash: TrashUiState,
    serverBaseUrl: String,
    previewBitmaps: Map<String, ImageBitmap>,
    isMutating: Boolean,
    onBack: () -> Unit,
    onReload: () -> Unit,
    onRestore: (Set<String>) -> Unit,
    onPurge: (Set<String>) -> Unit,
) {
    val colors = ShizukuTheme.colors
    var pickedIds by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val activeIds = remember(trash.items) { trash.items.mapTo(HashSet()) { it.id } }
    // Drop stale selections once items leave the bin so re-trashed pictures are never pre-selected by accident.
    LaunchedEffect(activeIds) {
        val cleaned = pickedIds.filter { it in activeIds }
        if (cleaned.size != pickedIds.size) {
            pickedIds = cleaned
        }
    }
    val picked = trash.items.map { it.id }.filter { it in pickedIds }.toSet()
    var pendingPurgeIds by remember { mutableStateOf<Set<String>?>(null) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.wall),
    ) {
        Column(
            modifier = Modifier
                .statusBarsPadding()
                .bottomSafePadding(),
        ) {
            Row(
                modifier = Modifier.padding(ShizukuTokens.Space4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconAction(icon = ShizukuIcons.ArrowLeft, label = "返回", onClick = onBack)
                Text(
                    text = "回收站",
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.weight(1f),
                )
                if (trash.items.isNotEmpty()) {
                    val all = picked.size == trash.items.size
                    TextAction(
                        label = if (all) "取消全选" else "全选",
                        onClick = { pickedIds = if (all) emptyList() else trash.items.map { it.id } },
                    )
                }
            }

            if (trash.items.isEmpty()) {
                Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.Center) {
                    when {
                        trash.error != null -> NoticeLayout(
                            icon = ShizukuIcons.Retry,
                            title = trash.error,
                            action = "重试",
                            onAction = onReload,
                        )

                        !trash.loading -> NoticeLayout(
                            icon = ShizukuIcons.Trash,
                            title = "回收站是空的",
                            action = "返回",
                            onAction = onBack,
                        )
                    }
                }
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(3),
                    modifier = Modifier.weight(1f),
                    contentPadding = PaddingValues(ShizukuTokens.WallGap),
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.WallGap),
                    verticalArrangement = Arrangement.spacedBy(ShizukuTokens.WallGap),
                ) {
                    items(trash.items, key = { it.id }) { media ->
                        ThrownPrint(
                            media = media,
                            serverBaseUrl = serverBaseUrl,
                            previewBitmap = previewBitmaps[media.id],
                            picked = media.id in picked,
                            onPick = { pickedIds = if (media.id in picked) pickedIds - media.id else pickedIds + media.id },
                            modifier = Modifier.animateItem(),
                        )
                    }
                }
                Row(
                    modifier = Modifier.padding(horizontal = ShizukuTokens.Space20, vertical = ShizukuTokens.Space12),
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                ) {
                    val enabled = picked.isNotEmpty() && !isMutating
                    ActionButton(
                        label = "彻底删除",
                        primary = false,
                        danger = true,
                        enabled = enabled,
                        onClick = { pendingPurgeIds = picked },
                        modifier = Modifier.weight(1f),
                    )
                    ActionButton(
                        label = if (picked.isEmpty()) "恢复" else "恢复 ${picked.size} 张",
                        enabled = enabled,
                        onClick = {
                            val targets = picked
                            pickedIds = emptyList()
                            onRestore(targets)
                        },
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }

        pendingPurgeIds?.let { targets ->
            ChoiceSheet(
                title = "彻底删除 ${targets.size} 张图片？删了找不回来",
                primary = "彻底删除",
                danger = true,
                onPrimary = {
                    pickedIds = pickedIds.filterNot { it in targets }
                    onPurge(targets)
                },
                onClosed = { pendingPurgeIds = null },
            )
        }
    }
}

@Composable
private fun ThrownPrint(
    media: AdminMediaDto,
    serverBaseUrl: String,
    previewBitmap: ImageBitmap?,
    picked: Boolean,
    onPick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ShizukuTheme.colors
    val context = LocalContext.current
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = modifier
            .fillMaxWidth()
            .aspectRatio(1f)
            .indication(interaction, pressOnPrint())
            .clip(ShizukuTokens.ShapePrint)
            .background(colors.ice)
            .toggleable(
                value = picked,
                interactionSource = interaction,
                indication = null,
                role = Role.Checkbox,
                onValueChange = { onPick() },
            )
            .semantics { contentDescription = media.title ?: "图片" },
    ) {
        val look = Modifier
            .fillMaxSize()
            .cyanotype { if (picked) 1f else 0f }
        if (previewBitmap != null) {
            Image(bitmap = previewBitmap, contentDescription = null, contentScale = ContentScale.Crop, modifier = look)
        } else {
            AsyncImage(
                model = remember(context, serverBaseUrl, media.id, media.thumbUrl) {
                    thumbRequest(context, serverBaseUrl, media)
                },
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = look,
            )
        }
        Box(
            modifier = Modifier
                .matchParentSize()
                .border(1.dp, colors.printEdge, ShizukuTokens.ShapePrint),
        )
        if (picked) {
            Box(
                modifier = Modifier
                    .matchParentSize()
                    .border(3.dp, colors.accentInk, ShizukuTokens.ShapePrint)
                    .padding(3.dp)
                    .border(2.dp, colors.wall, RectangleShape),
            )
        }
    }
}
