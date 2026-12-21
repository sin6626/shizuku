package app.shizuku.gallery.ui.viewer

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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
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
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.components.ActionButton
import app.shizuku.gallery.ui.components.GrabHandle
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.components.LineField
import app.shizuku.gallery.ui.components.NameChip
import app.shizuku.gallery.ui.components.NewCollectionChip
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.components.bottomSafePadding
import app.shizuku.gallery.ui.theme.ShizukuDataFont
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import java.io.Serializable
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.collectLatest
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.mutableIntStateOf
import kotlinx.coroutines.launch
import kotlin.math.roundToInt
import androidx.compose.ui.layout.layout
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.Animatable

/** What the user is writing about one picture. Serializable so that it survives a rotation. */
internal data class MediaDraft(
    val title: String,
    val tags: String,
    val note: String,
    val collectionIds: List<String>,
) : Serializable {
    constructor(media: AdminMediaDto) : this(
        title = media.title.orEmpty(),
        tags = media.tags.joinToString(" "),
        note = media.note.orEmpty(),
        collectionIds = media.collectionIds,
    )
}

/**
 * The words under the picture, written straight on the wall. Drag or tap to open the rest.
 * Closed, the one main action is forwarding the picture; open, it is saving what was written.
 */
@Composable
internal fun ViewerDetailPanel(
    media: AdminMediaDto,
    draft: MediaDraft,
    isDirty: Boolean,
    collections: List<AdminCollectionDto>,
    expanded: Boolean,
    isMutating: Boolean,
    isForwarding: Boolean,
    isSavingToAlbum: Boolean = false,
    isCopyingImage: Boolean = false,
    isImageCopied: Boolean = false,
    isRecognizing: Boolean,
    reducedMotion: Boolean,
    onDraftChange: (MediaDraft) -> Unit,
    onSetExpanded: (Boolean) -> Unit,
    onForwardShare: () -> Unit,
    onCopyImage: () -> Unit = {},
    onSaveToAlbum: () -> Unit = {},
    onCopyPublicLink: () -> Unit,
    onRecognizeText: () -> Unit,
    onCreateCollection: (name: String, onCreated: (AdminCollectionDto) -> Unit) -> Unit,
    onSave: () -> Unit,
    onTrash: () -> Unit,
    modifier: Modifier = Modifier,
    strip: @Composable () -> Unit = {},
) {
    val colors = ShizukuTheme.colors
    val density = LocalDensity.current
    val toggleThresholdPx = with(density) { 32.dp.toPx() }
    val reachPx = with(density) { PanelReach.toPx() }
    var dragged by remember { mutableFloatStateOf(0f) }
    // The panel follows the thumb: taller while it is pulled up, shorter while it is pushed down. Let go, this
    // eases back to nothing over the same time the panel takes to change, so the two together never jump.
    var follow by remember { mutableFloatStateOf(0f) }
    val scope = rememberCoroutineScope()
    val motion = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)
    val drag by rememberUpdatedState { delta: Float ->
        dragged += delta
        follow = if (expanded) (-dragged).coerceIn(-reachPx, 0f) else (-dragged).coerceIn(0f, reachPx)
    }
    val settle by rememberUpdatedState { velocityY: Float ->
        onSetExpanded(
            resolveViewerPanelDragTarget(
                currentlyExpanded = expanded,
                accumulatedDragY = dragged,
                velocityY = velocityY,
                thresholdPx = toggleThresholdPx,
            ),
        )
        dragged = 0f
        scope.launch {
            animate(follow, 0f, animationSpec = tween(motion, easing = ShizukuTokens.ContinuityEasing)) { value, _ ->
                follow = value
            }
        }
    }
    // The panel's own height, animated here rather than with animateContentSize: that one is lookahead-aware and
    // reports the height it is heading for to the lookahead pass, and the picture above (a shared element, sized
    // by lookahead) would leap to its final size at once. This way both passes see the same height every frame.
    var natural by remember { mutableIntStateOf(-1) }
    val height = remember { Animatable(0f) }
    var measured by remember { mutableStateOf(false) }
    LaunchedEffect(motion) {
        snapshotFlow { natural }.filter { it >= 0 }.collectLatest { target ->
            if (!measured) {
                height.snapTo(target.toFloat())
                measured = true
            } else {
                height.animateTo(target.toFloat(), tween(motion, easing = ShizukuTokens.ContinuityEasing))
            }
        }
    }
    // What changes inside the panel comes in over its change of height instead of in one frame.
    val reveal = remember { Animatable(1f) }
    var shownExpanded by remember { mutableStateOf(expanded) }
    LaunchedEffect(expanded) {
        if (shownExpanded != expanded) {
            shownExpanded = expanded
            reveal.snapTo(0f)
            reveal.animateTo(1f, tween(motion, easing = ShizukuTokens.ContinuityEasing))
        }
    }
    // The details scroll first; what they cannot take (pulling down at the top) moves the panel itself.
    val handOver = remember {
        object : NestedScrollConnection {
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available.y != 0f) {
                    drag(available.y)
                }
                return Offset.Zero
            }

            override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
                if (dragged != 0f) {
                    settle(available.y)
                }
                return Velocity.Zero
            }
        }
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(colors.wall)
            // Anywhere on the panel, not only its top line: the whole of it is one thing to pull.
            .nestedScroll(handOver)
            .draggable(
                orientation = Orientation.Vertical,
                state = rememberDraggableState { drag(it) },
                onDragStarted = { dragged = 0f },
                onDragStopped = { velocity -> settle(velocity) },
            )
            .clipToBounds()
            .layout { measurable, constraints ->
                val words = measurable.measure(constraints.copy(minHeight = 0))
                natural = words.height
                val shown = if (measured) height.value else words.height.toFloat()
                val tall = (shown + follow).roundToInt().coerceIn(constraints.minHeight, constraints.maxHeight)
                layout(words.width, tall) { words.place(0, 0) }
            },
    ) {
        strip()
        Column(
            modifier = Modifier
                .graphicsLayer { alpha = if (shownExpanded != expanded) 0f else reveal.value }
                .bottomSafePadding()
                .imePadding()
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
                    ),
            ) {
                GrabHandle()
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        if (expanded) {
                            TitleField(title = draft.title, onTitleChange = { onDraftChange(draft.copy(title = it)) })
                        } else {
                            val titled = !media.title.isNullOrBlank()
                            Text(
                                text = media.title?.takeIf { it.isNotBlank() } ?: "无题",
                                style = MaterialTheme.typography.displayLarge.copy(
                                    fontSize = 24.sp,
                                    lineHeight = 32.sp,
                                    letterSpacing = 0.04.em,
                                    color = if (titled) colors.ink else colors.inkTertiary,
                                ),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Text(
                            text = formatViewerTechMeta(media),
                            fontFamily = ShizukuDataFont,
                            fontSize = 12.sp,
                            letterSpacing = 0.02.em,
                            color = colors.inkTertiary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }

            if (expanded) {
                ViewerDetails(
                    media = media,
                    draft = draft,
                    collections = collections,
                    isRecognizing = isRecognizing,
                    onDraftChange = onDraftChange,
                    onRecognizeText = onRecognizeText,
                    onCreateCollection = onCreateCollection,
                )
            }

            // The last icon's glyph, not its tap area, ends where the text ends.
            val alignGlyph = Modifier.offset(x = ShizukuTokens.Space12)
            Row(
                modifier = Modifier.padding(top = ShizukuTokens.Space16),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
            ) {
                if (expanded) {
                    ActionButton(
                        label = if (isMutating) "保存中…" else "保存修改",
                        primary = isDirty,
                        enabled = isDirty && !isMutating,
                        onClick = onSave,
                        modifier = Modifier.weight(1f),
                    )
                    Row(modifier = alignGlyph, verticalAlignment = Alignment.CenterVertically) {
                        if (media.visibility == "public") {
                            IconAction(icon = ShizukuIcons.Link, label = "复制公开链接", onClick = onCopyPublicLink)
                        }
                        IconAction(
                            icon = ShizukuIcons.Trash,
                            label = "移入回收站",
                            tint = colors.danger,
                            enabled = !isMutating,
                            onClick = onTrash,
                        )
                    }
                } else {
                    ActionButton(
                        label = if (isForwarding) "准备中…" else "转发图片",
                        enabled = !isForwarding,
                        onClick = onForwardShare,
                        modifier = Modifier.weight(1f),
                    )
                    ActionButton(
                        label = when {
                            isCopyingImage -> "复制中…"
                            isImageCopied -> "已复制"
                            else -> "复制图片"
                        },
                        primary = false,
                        highlighted = isImageCopied && !isCopyingImage,
                        leadingIcon = if (isImageCopied && !isCopyingImage) ShizukuIcons.Check else null,
                        enabled = !isCopyingImage,
                        onClick = onCopyImage,
                        modifier = Modifier.weight(1f),
                    )
                    Row(
                        modifier = alignGlyph,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        IconAction(
                            icon = ShizukuIcons.Download,
                            label = if (isSavingToAlbum) "正在存原图" else "原图存到相册",
                            enabled = !isSavingToAlbum,
                            onClick = onSaveToAlbum,
                        )
                        // The public link waits in the details: at 360dp the row holds two words and two icons.
                        IconAction(
                            icon = ShizukuIcons.Info,
                            label = "详细",
                            onClick = { onSetExpanded(true) },
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.ViewerDetails(
    media: AdminMediaDto,
    draft: MediaDraft,
    collections: List<AdminCollectionDto>,
    isRecognizing: Boolean,
    onDraftChange: (MediaDraft) -> Unit,
    onRecognizeText: () -> Unit,
    onCreateCollection: (name: String, onCreated: (AdminCollectionDto) -> Unit) -> Unit,
) {
    val latestDraft by rememberUpdatedState(draft)
    Column(
        modifier = Modifier
            .weight(1f, fill = false)
            .heightIn(max = 400.dp)
            .verticalScroll(rememberScrollState())
            .padding(top = ShizukuTokens.Space8),
    ) {
        LineField(
            label = "标签",
            value = draft.tags,
            onValueChange = { onDraftChange(draft.copy(tags = it)) },
            placeholder = "用空格分开",
        )
        LineField(
            label = "备注",
            value = draft.note,
            onValueChange = { onDraftChange(draft.copy(note = it)) },
            placeholder = "只有自己看得见",
            singleLine = false,
        )

        DetailLabel("合集")
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
            verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
        ) {
            collections.forEach { collection ->
                val selected = collection.id in draft.collectionIds
                NameChip(
                    name = collection.name,
                    selected = selected,
                    onClick = {
                        val picked = if (selected) draft.collectionIds - collection.id else draft.collectionIds + collection.id
                        onDraftChange(draft.copy(collectionIds = picked))
                    },
                )
            }
            NewCollectionChip(
                onCreate = { name ->
                    onCreateCollection(name) { created ->
                        val picked = (latestDraft.collectionIds + created.id).distinct()
                        onDraftChange(latestDraft.copy(collectionIds = picked))
                    }
                },
            )
        }

        val colors = ShizukuTheme.colors
        val ocrText = media.ocrText.trim()
        if (ocrText.isNotEmpty() || media.ocrStatus != "done") {
            DetailLabel("图里的字")
            Row(verticalAlignment = Alignment.CenterVertically) {
                SelectionContainer(modifier = Modifier.weight(1f, fill = false)) {
                    Text(
                        text = ocrText.ifEmpty { "还没识别" },
                        style = MaterialTheme.typography.bodyMedium,
                        color = if (ocrText.isEmpty()) colors.inkTertiary else colors.inkSecondary,
                    )
                }
                if (media.ocrStatus != "done") {
                    TextAction(
                        label = if (isRecognizing) "识别中…" else "识别",
                        enabled = !isRecognizing,
                        onClick = onRecognizeText,
                    )
                }
            }
        }
    }
}

/** The title is written where it is read, in the same type. */
@Composable
private fun TitleField(title: String, onTitleChange: (String) -> Unit) {
    val colors = ShizukuTheme.colors
    BasicTextField(
        value = title,
        onValueChange = onTitleChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.titleLarge,
        cursorBrush = SolidColor(colors.accentInk),
        modifier = Modifier.fillMaxWidth(),
        decorationBox = { field ->
            Box(
                modifier = Modifier.heightIn(min = ShizukuTokens.TouchTarget),
                contentAlignment = Alignment.BottomStart,
            ) {
                if (title.isEmpty()) {
                    Text(
                        text = "写个标题",
                        style = MaterialTheme.typography.titleLarge,
                        color = colors.inkTertiary,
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
        color = ShizukuTheme.colors.inkTertiary,
        modifier = Modifier.padding(top = ShizukuTokens.Space20, bottom = ShizukuTokens.Space8),
    )
}

/** As far as the panel follows a thumb before it is let go. */
private val PanelReach = 480.dp
