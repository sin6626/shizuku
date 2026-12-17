package app.shizuku.gallery.ui.gallery

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.snapping.SnapPosition
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.components.NewCollectionChip
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.floatShadow

private enum class DockMode { COLLECTIONS, SEARCH, SELECTION }

private val DockRowHeight = 56.dp

/** The only fixed control on the wall: collection names, search, pasting and adding pictures, all in thumb reach. */
@Composable
internal fun GalleryDock(
    state: GalleryUiState,
    reducedMotion: Boolean,
    onOpenSearch: () -> Unit,
    onCloseSearch: () -> Unit,
    onSearchQueryChange: (String) -> Unit,
    onShowAll: () -> Unit,
    onOpenCollection: (AdminCollectionDto) -> Unit,
    onRetryCollections: () -> Unit,
    onQuickAddClick: () -> Unit,
    onToggleSelectAll: () -> Unit,
    onClearSelection: () -> Unit,
    onBatchCollect: () -> Unit,
    onBatchSetVisibility: (MediaVisibility) -> Unit,
    onBatchTrash: () -> Unit,
    onCreateCollection: (String) -> Unit,
    pasteBannerVisible: Boolean,
    onPasteFromBanner: () -> Unit,
    onDismissPasteBanner: () -> Unit,
    onPasteManually: () -> Unit,
    updateVersion: String?,
    onDownloadUpdate: () -> Unit,
    onDismissUpdate: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ShizukuTheme.colors
    val mode = when {
        state.isSelectionMode -> DockMode.SELECTION
        state.searchActive -> DockMode.SEARCH
        else -> DockMode.COLLECTIONS
    }
    val motion = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)
    // However search ends (the cross, "清空搜索", back), the keyboard leaves while the field is still there:
    // a focused field taken away under an open keyboard makes it jump up once more on the way out.
    val searching = mode == DockMode.SEARCH
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    var wasSearching by remember { mutableStateOf(searching) }
    LaunchedEffect(searching) {
        if (wasSearching && !searching) {
            keyboard?.hide()
            focusManager.clearFocus(force = true)
        }
        wasSearching = searching
    }

    AnimatedContent(
        targetState = mode,
        modifier = modifier
            .widthIn(max = 480.dp)
            .fillMaxWidth()
            .floatShadow(16.dp)
            .clip(ShizukuTokens.ShapeDock)
            .background(colors.surface)
            .border(1.dp, colors.separator, ShizukuTokens.ShapeDock),
        transitionSpec = {
            fadeIn(tween(motion, easing = ShizukuTokens.ContinuityEasing)) togetherWith
                fadeOut(tween(motion / 2, easing = ShizukuTokens.ContinuityEasing)) using
                SizeTransform { _, _ -> tween(motion, easing = ShizukuTokens.ContinuityEasing) }
        },
        contentAlignment = Alignment.BottomCenter,
        label = "dock",
    ) { shown ->
        when (shown) {
            DockMode.COLLECTIONS -> Column {
                ClipboardPasteBanner(
                    visible = pasteBannerVisible,
                    reducedMotion = reducedMotion,
                    onPaste = onPasteFromBanner,
                    onDismiss = onDismissPasteBanner,
                )
                // A copied picture is the thing at hand: the release waits until its row is gone.
                UpdateBanner(
                    version = updateVersion,
                    visible = !pasteBannerVisible,
                    reducedMotion = reducedMotion,
                    onDownload = onDownloadUpdate,
                    onDismiss = onDismissUpdate,
                )
                Row(
                    modifier = Modifier.height(DockRowHeight),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    CollectionNames(
                        state = state,
                        onShowAll = onShowAll,
                        onOpenCollection = onOpenCollection,
                        onRetryCollections = onRetryCollections,
                        onCreateCollection = onCreateCollection,
                    )
                    IconAction(
                        icon = ShizukuIcons.Search,
                        label = "搜索",
                        tint = colors.ink,
                        onClick = onOpenSearch,
                    )
                    // Both ways in sit side by side, one tap each: what was just copied, and the photo picker.
                    IconAction(
                        icon = ShizukuIcons.ClipboardPaste,
                        label = "粘贴图片",
                        tint = colors.ink,
                        onClick = onPasteManually,
                    )
                    Box(
                        modifier = Modifier
                            .padding(ShizukuTokens.Space4)
                            .size(ShizukuTokens.TouchTarget)
                            .clip(ShizukuTokens.ShapeMenu)
                            .background(colors.accent)
                            .clickable(role = Role.Button, onClick = onQuickAddClick),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = ShizukuIcons.Plus,
                            contentDescription = "收图",
                            tint = colors.onAccent,
                        )
                    }
                }
            }

            DockMode.SEARCH -> SearchRow(
                query = state.searchQuery,
                onQueryChange = onSearchQueryChange,
                onClose = onCloseSearch,
            )

            DockMode.SELECTION -> Column(modifier = Modifier.padding(ShizukuTokens.Space4)) {
                Row(
                    modifier = Modifier.padding(start = ShizukuTokens.Space12),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "已选 ${state.selectedMediaIds.size} 张",
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    TextAction(
                        label = if (state.allSelected) "取消全选" else "全选",
                        color = colors.inkSecondary,
                        onClick = onToggleSelectAll,
                    )
                    TextAction(label = "完成", onClick = onClearSelection)
                }
                Row {
                    val enabled = !state.isMutating && state.selectedMediaIds.isNotEmpty()
                    BatchAction("归集", ShizukuIcons.FolderPlus, enabled, onBatchCollect)
                    BatchAction("公开", ShizukuIcons.Eye, enabled, { onBatchSetVisibility(MediaVisibility.PUBLIC) })
                    BatchAction("仅自己可见", ShizukuIcons.Lock, enabled, { onBatchSetVisibility(MediaVisibility.PRIVATE) })
                    BatchAction("删除", ShizukuIcons.Trash, enabled, onBatchTrash, colors.danger)
                }
            }
        }
    }
}

/** "全部" stays put; the collections scroll beside it, and the current one is always whole and in view. */
@Composable
private fun RowScope.CollectionNames(
    state: GalleryUiState,
    onShowAll: () -> Unit,
    onOpenCollection: (AdminCollectionDto) -> Unit,
    onRetryCollections: () -> Unit,
    onCreateCollection: (String) -> Unit,
) {
    val current = state.selectedCollection
    val position = state.collections.indexOfFirst { it.id == current?.id }
    val listState = rememberLazyListState()
    val fadePx = with(LocalDensity.current) { EdgeFade.toPx() }
    LaunchedEffect(position) {
        if (position >= 0 && !listState.showsWhole(position, fadePx)) {
            listState.animateScrollToItem(position)
        }
    }

    CollectionName(
        name = "全部",
        selected = current == null,
        onClick = onShowAll,
        modifier = Modifier.padding(start = ShizukuTokens.Space8),
    )
    BoxWithConstraints(modifier = Modifier.weight(1f)) {
        // Leaves room for the count and both faded edges, so one long name never fills the whole row.
        val nameWidth = (maxWidth - 64.dp).coerceIn(48.dp, 144.dp)
        LazyRow(
            state = listState,
            modifier = Modifier.fadedEdges(listState),
            flingBehavior = rememberSnapFlingBehavior(listState, SnapPosition.Start),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            items(state.collections, key = { it.id }) { collection ->
                CollectionName(
                    name = collection.name,
                    count = collection.mediaCount,
                    selected = collection.id == current?.id,
                    maxNameWidth = nameWidth,
                    onClick = { onOpenCollection(collection) },
                )
            }
            if (state.collections.isEmpty() && state.collectionsError != null) {
                item(key = "__retry__") {
                    TextAction(label = "合集没加载出来，重试", onClick = onRetryCollections)
                }
            } else if (state.collections.isNotEmpty() || !state.collectionsLoading) {
                // With names on the shelf a plus is enough; the words are only there to explain an empty one.
                item(key = "__new__") {
                    val compact = state.collections.isNotEmpty()
                    NewCollectionChip(
                        onCreate = onCreateCollection,
                        compact = compact,
                        writingWidth = if (compact) maxWidth else 168.dp,
                    )
                }
            }
        }
    }
}

private val EdgeFade = 32.dp

private val LazyListState.cutsFirstName: Boolean
    get() = firstVisibleItemScrollOffset > 0

/** In view and clear of both faded edges; the 8dp padding inside a name may lie under them. */
private fun LazyListState.showsWhole(index: Int, fadePx: Float): Boolean {
    val item = layoutInfo.visibleItemsInfo.firstOrNull { it.index == index } ?: return false
    val start = if (cutsFirstName) fadePx * 0.75f else 0f
    val end = layoutInfo.viewportEndOffset - if (canScrollForward) fadePx * 0.75f else 0f
    return item.offset >= start && item.offset + item.size <= end
}

/**
 * Names dissolve at an edge that cuts one. The outer half is fully clear, so the leftover of a neighbour
 * (its count, say) never reads as part of the name beside it. A mask on the text, not a colour on the wall.
 */
private fun Modifier.fadedEdges(list: LazyListState): Modifier = this
    .graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
    .drawWithContent {
        drawContent()
        val edge = Size(EdgeFade.toPx(), size.height)
        if (list.cutsFirstName) {
            drawRect(
                brush = Brush.horizontalGradient(
                    0.5f to Color.Transparent,
                    1f to Color.Black,
                    startX = 0f,
                    endX = edge.width,
                ),
                size = edge,
                blendMode = BlendMode.DstIn,
            )
        }
        if (list.canScrollForward) {
            val start = size.width - edge.width
            drawRect(
                brush = Brush.horizontalGradient(
                    0f to Color.Black,
                    0.75f to Color.Transparent,
                    startX = start,
                    endX = size.width,
                ),
                topLeft = Offset(start, 0f),
                size = edge,
                blendMode = BlendMode.DstIn,
            )
        }
    }

@Composable
private fun CollectionName(
    name: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    count: Int? = null,
    maxNameWidth: Dp = Dp.Unspecified,
) {
    val colors = ShizukuTheme.colors
    Row(
        modifier = modifier
            .height(ShizukuTokens.TouchTarget)
            .clip(ShizukuTokens.ShapeControl)
            .selectable(selected = selected, role = Role.Tab, onClick = onClick)
            .widthIn(min = ShizukuTokens.TouchTarget)
            .padding(horizontal = ShizukuTokens.Space8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = name,
            style = MaterialTheme.typography.titleMedium,
            color = if (selected) colors.ink else colors.inkTertiary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = maxNameWidth),
        )
        if (count != null) {
            Text(
                text = count.toString(),
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Medium),
                color = if (selected) colors.accentInk else colors.inkTertiary,
                maxLines = 1,
                modifier = Modifier
                    .padding(start = 3.dp)
                    .offset(y = (-5).dp),
            )
        }
    }
}

@Composable
private fun SearchRow(query: String, onQueryChange: (String) -> Unit, onClose: () -> Unit) {
    val colors = ShizukuTheme.colors
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) {
        // Coming back from a selection keeps the keyboard down: the results are what matters then.
        if (query.isEmpty()) {
            focus.requestFocus()
        }
    }
    Row(
        modifier = Modifier
            .height(DockRowHeight)
            .padding(end = ShizukuTokens.Space4),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BasicTextField(
            value = query,
            onValueChange = onQueryChange,
            singleLine = true,
            textStyle = MaterialTheme.typography.titleMedium,
            cursorBrush = SolidColor(colors.accentInk),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { focusManager.clearFocus() }),
            modifier = Modifier
                .weight(1f)
                .focusRequester(focus),
            decorationBox = { field ->
                Row(
                    modifier = Modifier
                        .height(DockRowHeight)
                        .padding(start = ShizukuTokens.Space16),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                ) {
                    Icon(
                        imageVector = ShizukuIcons.Search,
                        contentDescription = null,
                        tint = colors.inkTertiary,
                    )
                    Box(modifier = Modifier.weight(1f)) {
                        if (query.isEmpty()) {
                            Text(
                                text = "标题、标签、备注、图里的字",
                                style = MaterialTheme.typography.titleMedium,
                                color = colors.inkTertiary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        field()
                    }
                }
            },
        )
        IconAction(
            icon = ShizukuIcons.Close,
            label = "关闭搜索",
            onClick = {
                keyboard?.hide()
                focusManager.clearFocus(force = true)
                onClose()
            },
        )
    }
}

@Composable
private fun RowScope.BatchAction(
    label: String,
    icon: ImageVector,
    enabled: Boolean,
    onClick: () -> Unit,
    color: Color = ShizukuTheme.colors.ink,
) {
    Column(
        modifier = Modifier
            .weight(1f)
            .heightIn(min = ShizukuTokens.TouchTarget)
            .clip(ShizukuTokens.ShapeMenu)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .alpha(if (enabled) 1f else 0.45f)
            .padding(vertical = ShizukuTokens.Space4, horizontal = 2.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(imageVector = icon, contentDescription = null, tint = color)
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = color,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
