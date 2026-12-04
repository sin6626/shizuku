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
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.BaselineShift
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.floatShadow

private enum class DockMode { COLLECTIONS, SEARCH, SELECTION }

private val DockRowHeight = 56.dp

/** The only fixed control on the wall: collection names, search and adding pictures, all in thumb reach. */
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
    onSelectAll: () -> Unit,
    onClearSelection: () -> Unit,
    onBatchCollect: () -> Unit,
    onBatchSetVisibility: (MediaVisibility) -> Unit,
    onBatchTrash: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val mode = when {
        state.isSelectionMode -> DockMode.SELECTION
        state.searchActive -> DockMode.SEARCH
        else -> DockMode.COLLECTIONS
    }
    val motion = ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion)

    AnimatedContent(
        targetState = mode,
        modifier = modifier
            .widthIn(max = 480.dp)
            .fillMaxWidth()
            .floatShadow(16.dp)
            .clip(ShizukuTokens.ShapeDock)
            .background(ShizukuColors.Wall)
            .border(1.dp, ShizukuColors.Separator, ShizukuTokens.ShapeDock),
        transitionSpec = {
            fadeIn(tween(motion, easing = ShizukuTokens.ContinuityEasing)) togetherWith
                fadeOut(tween(motion / 2, easing = ShizukuTokens.ContinuityEasing)) using
                SizeTransform { _, _ -> tween(motion, easing = ShizukuTokens.ContinuityEasing) }
        },
        contentAlignment = Alignment.BottomCenter,
        label = "dock",
    ) { shown ->
        when (shown) {
            DockMode.COLLECTIONS -> Row(
                modifier = Modifier.height(DockRowHeight),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CollectionNames(
                    state = state,
                    onShowAll = onShowAll,
                    onOpenCollection = onOpenCollection,
                    onRetryCollections = onRetryCollections,
                )
                IconAction(
                    icon = ShizukuIcons.Search,
                    label = "搜索",
                    tint = ShizukuColors.Ink,
                    onClick = onOpenSearch,
                )
                Box(
                    modifier = Modifier
                        .padding(ShizukuTokens.Space4)
                        .size(ShizukuTokens.TouchTarget)
                        .clip(ShizukuTokens.ShapeMenu)
                        .background(ShizukuColors.Accent)
                        .clickable(role = Role.Button, onClick = onQuickAddClick),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = ShizukuIcons.Plus,
                        contentDescription = "收图",
                        tint = ShizukuColors.OnAccent,
                    )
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
                        modifier = Modifier.weight(1f),
                    )
                    TextAction(label = "全选", color = ShizukuColors.InkSecondary, onClick = onSelectAll)
                    TextAction(label = "完成", onClick = onClearSelection)
                }
                Row {
                    val enabled = !state.isMutating
                    BatchAction("归集", ShizukuIcons.FolderPlus, enabled, onBatchCollect)
                    BatchAction("公开", ShizukuIcons.Eye, enabled, { onBatchSetVisibility(MediaVisibility.PUBLIC) })
                    BatchAction("私密", ShizukuIcons.Lock, enabled, { onBatchSetVisibility(MediaVisibility.PRIVATE) })
                    BatchAction("删除", ShizukuIcons.Trash, enabled, onBatchTrash, ShizukuColors.Danger)
                }
            }
        }
    }
}

@Composable
private fun RowScope.CollectionNames(
    state: GalleryUiState,
    onShowAll: () -> Unit,
    onOpenCollection: (AdminCollectionDto) -> Unit,
    onRetryCollections: () -> Unit,
) {
    val current = state.selectedCollection
    // The name before the current one stays in view, so the way back to "全部" is never hidden.
    val anchor = state.collections.indexOfFirst { it.id == current?.id }.coerceAtLeast(0)
    val listState = rememberLazyListState(initialFirstVisibleItemIndex = anchor)
    LaunchedEffect(anchor) { listState.animateScrollToItem(anchor) }

    LazyRow(
        state = listState,
        modifier = Modifier
            .weight(1f)
            .padding(start = ShizukuTokens.Space8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        item(key = "__all__") {
            CollectionName(
                name = "全部",
                count = null,
                selected = current == null,
                onClick = onShowAll,
                modifier = Modifier.fadeWhenCut(listState, "__all__"),
            )
        }
        items(state.collections, key = { it.id }) { collection ->
            CollectionName(
                name = collection.name,
                count = collection.mediaCount,
                selected = collection.id == current?.id,
                onClick = { onOpenCollection(collection) },
                modifier = Modifier.fadeWhenCut(listState, collection.id),
            )
        }
        if (state.collectionsError != null && state.collections.isEmpty()) {
            item(key = "__retry__") {
                TextAction(label = "合集没加载出来，重试", onClick = onRetryCollections)
            }
        }
    }
}

/** A name that runs off the row grows faint instead of stopping mid-character. */
private fun Modifier.fadeWhenCut(list: LazyListState, key: Any): Modifier = graphicsLayer {
    val row = list.layoutInfo
    val item = row.visibleItemsInfo.firstOrNull { it.key == key }
    if (item != null && item.size > 0) {
        val start = maxOf(item.offset, row.viewportStartOffset)
        val end = minOf(item.offset + item.size, row.viewportEndOffset)
        val shown = (end - start).toFloat() / item.size
        alpha = (shown * shown).coerceIn(0f, 1f)
    }
}

@Composable
private fun CollectionName(
    name: String,
    count: Int?,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .height(ShizukuTokens.TouchTarget)
            .clip(ShizukuTokens.ShapeControl)
            .selectable(selected = selected, role = Role.Tab, onClick = onClick)
            .widthIn(min = ShizukuTokens.TouchTarget)
            .padding(horizontal = ShizukuTokens.Space8),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = buildAnnotatedString {
                append(name)
                if (count != null) {
                    withStyle(
                        SpanStyle(
                            color = if (selected) ShizukuColors.Accent else ShizukuColors.InkTertiary,
                            fontSize = 11.sp,
                            baselineShift = BaselineShift(0.5f),
                        ),
                    ) { append(" $count") }
                }
            },
            style = MaterialTheme.typography.titleMedium,
            color = if (selected) ShizukuColors.Ink else ShizukuColors.InkTertiary,
            maxLines = 1,
        )
    }
}

@Composable
private fun SearchRow(query: String, onQueryChange: (String) -> Unit, onClose: () -> Unit) {
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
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
            cursorBrush = SolidColor(ShizukuColors.Accent),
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
                        tint = ShizukuColors.InkTertiary,
                    )
                    Box(modifier = Modifier.weight(1f)) {
                        if (query.isEmpty()) {
                            Text(
                                text = "标题、标签、备注、图里的字",
                                style = MaterialTheme.typography.titleMedium,
                                color = ShizukuColors.InkTertiary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        field()
                    }
                }
            },
        )
        IconAction(icon = ShizukuIcons.Close, label = "关闭搜索", onClick = onClose)
    }
}

@Composable
private fun RowScope.BatchAction(
    label: String,
    icon: ImageVector,
    enabled: Boolean,
    onClick: () -> Unit,
    color: Color = ShizukuColors.Ink,
) {
    Row(
        modifier = Modifier
            .weight(1f)
            .height(ShizukuTokens.TouchTarget)
            .clip(ShizukuTokens.ShapeMenu)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .alpha(if (enabled) 1f else 0.45f),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4, Alignment.CenterHorizontally),
    ) {
        Icon(imageVector = icon, contentDescription = null, tint = color)
        Text(text = label, style = MaterialTheme.typography.labelLarge, color = color)
    }
}
