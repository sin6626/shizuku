package app.shizuku.gallery.ui.viewer

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.components.ActionButton
import app.shizuku.gallery.ui.components.GrabHandle
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.components.LineField
import app.shizuku.gallery.ui.components.NameChip
import app.shizuku.gallery.ui.components.VisibilityToggle
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens

/**
 * The words under the picture, written straight on the wall. Drag or tap to open the rest.
 * Closed, the one main action is forwarding the picture; open, it is saving what was written.
 */
@Composable
internal fun ViewerDetailPanel(
    media: AdminMediaDto,
    collections: List<AdminCollectionDto>,
    expanded: Boolean,
    isMutating: Boolean,
    isForwarding: Boolean,
    reducedMotion: Boolean,
    onSetExpanded: (Boolean) -> Unit,
    onForwardShare: () -> Unit,
    onCopyPublicLink: () -> Unit,
    onToggleVisibility: () -> Unit,
    onSaveMetadata: (title: String, tagsDraft: String, note: String, collectionIds: List<String>) -> Unit,
    onTrash: () -> Unit,
) {
    var title by rememberSaveable(media.id, media.title) { mutableStateOf(media.title.orEmpty()) }
    var tags by rememberSaveable(media.id, media.tags) { mutableStateOf(media.tags.joinToString(" ")) }
    var note by rememberSaveable(media.id, media.note) { mutableStateOf(media.note.orEmpty()) }
    var collectionIds by rememberSaveable(media.id, media.collectionIds) { mutableStateOf(media.collectionIds) }

    val toggleThresholdPx = with(LocalDensity.current) { 32.dp.toPx() }
    var dragged by remember { mutableFloatStateOf(0f) }
    val motion = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(ShizukuColors.Wall)
            .animateContentSize(animationSpec = tween(motion, easing = ShizukuTokens.ContinuityEasing))
            .imePadding()
            .navigationBarsPadding()
            .padding(horizontal = ShizukuTokens.Space20)
            .padding(bottom = ShizukuTokens.Space12),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(
                    interactionSource = null,
                    indication = null,
                    onClickLabel = if (expanded) "收起详细" else "展开详细",
                    onClick = { onSetExpanded(!expanded) },
                )
                .draggable(
                    orientation = Orientation.Vertical,
                    state = rememberDraggableState { dragged += it },
                    onDragStarted = { dragged = 0f },
                    onDragStopped = { velocity ->
                        onSetExpanded(
                            resolveViewerPanelDragTarget(
                                currentlyExpanded = expanded,
                                accumulatedDragY = dragged,
                                velocityY = velocity,
                                thresholdPx = toggleThresholdPx,
                            ),
                        )
                    },
                ),
        ) {
            GrabHandle()
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    if (expanded) {
                        TitleField(title = title, onTitleChange = { title = it })
                    } else {
                        Text(
                            text = media.title?.takeIf { it.isNotBlank() } ?: "未命名",
                            style = MaterialTheme.typography.titleLarge,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Text(
                        text = formatViewerTechMeta(media),
                        style = MaterialTheme.typography.labelMedium,
                        color = ShizukuColors.InkTertiary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                VisibilityToggle(
                    isPublic = media.visibility == "public",
                    enabled = !isMutating,
                    onToggle = onToggleVisibility,
                )
            }
        }

        if (expanded) {
            ViewerDetails(
                media = media,
                collections = collections,
                tags = tags,
                note = note,
                collectionIds = collectionIds,
                onTagsChange = { tags = it },
                onNoteChange = { note = it },
                onCollectionIdsChange = { collectionIds = it },
            )
        }

        // The last icon's glyph, not its tap area, ends where the text ends.
        val alignGlyph = Modifier.offset(x = ShizukuTokens.Space12)
        Row(
            modifier = Modifier.padding(top = ShizukuTokens.Space16),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
        ) {
            if (expanded) {
                ActionButton(
                    label = if (isMutating) "保存中…" else "保存修改",
                    enabled = !isMutating,
                    onClick = { onSaveMetadata(title, tags, note, collectionIds) },
                    modifier = Modifier.weight(1f),
                )
                IconAction(
                    icon = ShizukuIcons.Trash,
                    label = "移入回收站",
                    tint = ShizukuColors.Danger,
                    onClick = onTrash,
                    modifier = alignGlyph,
                )
            } else {
                ActionButton(
                    label = if (isForwarding) "准备中…" else "转发原图",
                    enabled = !isForwarding,
                    onClick = onForwardShare,
                    modifier = Modifier.weight(1f),
                )
                if (media.visibility == "public") {
                    IconAction(
                        icon = ShizukuIcons.Link,
                        label = "复制公开链接",
                        onClick = onCopyPublicLink,
                        modifier = alignGlyph,
                    )
                }
                IconAction(
                    icon = ShizukuIcons.Info,
                    label = "详细",
                    onClick = { onSetExpanded(true) },
                    modifier = alignGlyph,
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.ViewerDetails(
    media: AdminMediaDto,
    collections: List<AdminCollectionDto>,
    tags: String,
    note: String,
    collectionIds: List<String>,
    onTagsChange: (String) -> Unit,
    onNoteChange: (String) -> Unit,
    onCollectionIdsChange: (List<String>) -> Unit,
) {
    Column(
        modifier = Modifier
            .weight(1f, fill = false)
            .heightIn(max = 400.dp)
            .verticalScroll(rememberScrollState())
            .padding(top = ShizukuTokens.Space8),
    ) {
        LineField(label = "标签", value = tags, onValueChange = onTagsChange, placeholder = "用空格分开")
        LineField(
            label = "备注",
            value = note,
            onValueChange = onNoteChange,
            placeholder = "只有自己看得见",
            singleLine = false,
        )

        if (collections.isNotEmpty()) {
            DetailLabel("合集")
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
            ) {
                collections.forEach { collection ->
                    val selected = collection.id in collectionIds
                    NameChip(
                        name = collection.name,
                        selected = selected,
                        onClick = {
                            onCollectionIdsChange(
                                if (selected) collectionIds - collection.id else collectionIds + collection.id,
                            )
                        },
                    )
                }
            }
        }

        val ocrText = media.ocrText.trim()
        if (ocrText.isNotEmpty() || media.ocrStatus == "pending") {
            DetailLabel("图里的字")
            SelectionContainer {
                Text(
                    text = ocrText.ifEmpty { "还没识别" },
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (ocrText.isEmpty()) ShizukuColors.InkTertiary else ShizukuColors.InkSecondary,
                )
            }
        }
    }
}

/** The title is written where it is read, in the same type. */
@Composable
private fun TitleField(title: String, onTitleChange: (String) -> Unit) {
    BasicTextField(
        value = title,
        onValueChange = onTitleChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.titleLarge,
        cursorBrush = SolidColor(ShizukuColors.Accent),
        modifier = Modifier.fillMaxWidth(),
        decorationBox = { field ->
            Box(modifier = Modifier.height(44.dp), contentAlignment = Alignment.BottomStart) {
                if (title.isEmpty()) {
                    Text(
                        text = "写个标题",
                        style = MaterialTheme.typography.titleLarge,
                        color = ShizukuColors.InkTertiary,
                    )
                }
                field()
            }
        },
    )
}

@Composable
private fun DetailLabel(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.labelLarge,
        color = ShizukuColors.InkTertiary,
        modifier = Modifier.padding(top = ShizukuTokens.Space20, bottom = ShizukuTokens.Space8),
    )
}
