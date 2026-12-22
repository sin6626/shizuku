package app.shizuku.gallery.ui.gallery

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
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
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.update.UpdateState
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.theme.GlassTint
import app.shizuku.gallery.ui.theme.LocalGlassPress
import app.shizuku.gallery.ui.theme.ShizukuDataFont
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.followsFinger
import app.shizuku.gallery.ui.theme.glass
import app.shizuku.gallery.ui.theme.glassFade
import app.shizuku.gallery.ui.theme.rememberGlassPress
import com.kyant.shapes.Capsule
import com.kyant.shapes.RoundedRectangle

private enum class DockMode { PLACE, SEARCH, SELECTION }

internal val DockRowHeight = 56.dp
internal val DockCorner = 28.dp
private val BatchBarHeight = 64.dp

/** Between the capsule and the blue drop beside it. */
internal val DockDropGap = 12.dp

/**
 * The only fixed control on the wall, two drops of glass lying on the prints: a capsule with the place on show
 * (tap it for the table of contents), search and paste, and the blue drop beside it that takes pictures in.
 * Searching and choosing take the whole capsule and the drop gives way.
 */
@Composable
internal fun GalleryDock(
    state: GalleryUiState,
    reducedMotion: Boolean,
    onOpenContents: () -> Unit,
    onOpenSearch: () -> Unit,
    onCloseSearch: () -> Unit,
    onSearchQueryChange: (String) -> Unit,
    onQuickAddClick: () -> Unit,
    onBatchCollect: () -> Unit,
    onBatchSetVisibility: (MediaVisibility) -> Unit,
    onBatchTrash: () -> Unit,
    pasteBannerVisible: Boolean,
    onPasteFromBanner: () -> Unit,
    onDismissPasteBanner: () -> Unit,
    onPasteManually: () -> Unit,
    update: UpdateState,
    onProceedUpdate: () -> Unit,
    onDismissUpdate: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val mode = when {
        state.isSelectionMode -> DockMode.SELECTION
        state.searchActive -> DockMode.SEARCH
        else -> DockMode.PLACE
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

    Column(modifier = modifier.widthIn(max = 480.dp).fillMaxWidth()) {
        if (mode == DockMode.PLACE) {
            ClipboardPasteBanner(
                visible = pasteBannerVisible,
                reducedMotion = reducedMotion,
                onPaste = onPasteFromBanner,
                onDismiss = onDismissPasteBanner,
            )
            // A copied picture is the thing at hand: the release waits until its row is gone.
            UpdateBanner(
                update = update,
                visible = update.showsRow && !pasteBannerVisible,
                reducedMotion = reducedMotion,
                onProceed = onProceedUpdate,
                onDismiss = onDismissUpdate,
            )
        }
        Row(verticalAlignment = Alignment.Bottom) {
            val press = rememberGlassPress()
            CompositionLocalProvider(LocalGlassPress provides press) {
                Box(modifier = Modifier.weight(1f).followsFinger(press)) {
                    // The glass is a plate under the words, not a modifier of the content that changes: the crossfade's
                    // layers and the clip AnimatedContent adds while it changes size would otherwise wrap the glass, and
                    // for that whole change it lost its bend and turned milky white.
                    Box(modifier = Modifier.matchParentSize().glass(RoundedRectangle(DockCorner), press = press))
                    AnimatedContent(
                        targetState = mode,
                        // Swells with its plate, so the words stay where they lie on the glass.
                        modifier = Modifier.fillMaxWidth().graphicsLayer {
                            scaleX = press.scale
                            scaleY = press.scale
                        },
                        transitionSpec = {
                            fadeIn(tween(motion, easing = ShizukuTokens.ContinuityEasing)) togetherWith
                                fadeOut(tween(motion / 2, easing = ShizukuTokens.ContinuityEasing)) using
                                SizeTransform { _, _ -> tween(motion, easing = ShizukuTokens.ContinuityEasing) }
                        },
                        contentAlignment = Alignment.BottomCenter,
                        label = "dock",
                    ) { shown ->
                        when (shown) {
                            DockMode.PLACE -> Row(
                                modifier = Modifier.height(DockRowHeight).padding(start = 4.dp, end = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Box(modifier = Modifier.weight(1f)) {
                                    Place(state = state, onClick = onOpenContents)
                                }
                                IconAction(icon = ShizukuIcons.Search, label = "搜索", tint = ShizukuTheme.colors.ink, onClick = onOpenSearch)
                                // Both ways in, one tap each: what was just copied here, and the photo picker in the drop.
                                IconAction(
                                    icon = ShizukuIcons.ClipboardPaste,
                                    label = "粘贴图片",
                                    tint = ShizukuTheme.colors.ink,
                                    onClick = onPasteManually,
                                )
                            }

                            DockMode.SEARCH -> SearchRow(
                                query = state.searchQuery,
                                onQueryChange = onSearchQueryChange,
                                onClose = onCloseSearch,
                            )

                            // Choosing: the capsule stretches over the blue drop into the batch bar.
                            DockMode.SELECTION -> Row(
                                modifier = Modifier.height(BatchBarHeight).padding(horizontal = ShizukuTokens.Space4),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                val enabled = !state.isMutating && state.selectedMediaIds.isNotEmpty()
                                BatchAction("归集", ShizukuIcons.FolderPlus, enabled, onBatchCollect)
                                BatchAction("公开", ShizukuIcons.Eye, enabled, { onBatchSetVisibility(MediaVisibility.PUBLIC) })
                                BatchAction("仅自己可见", ShizukuIcons.Lock, enabled, { onBatchSetVisibility(MediaVisibility.PRIVATE) })
                                BatchAction("删除", ShizukuIcons.Trash, enabled, onBatchTrash, ShizukuTheme.colors.danger)
                            }
                        }
                    }
                }
            }
            AnimatedVisibility(
                visible = mode == DockMode.PLACE,
                // Unclipped, like its fade: a clip or an offscreen fade would cut its glass and shadow square.
                enter = expandHorizontally(tween(motion, easing = ShizukuTokens.ContinuityEasing), Alignment.Start, clip = false) +
                    scaleIn(ShizukuTokens.bounce(), initialScale = 0.5f),
                exit = shrinkHorizontally(tween(motion, easing = ShizukuTokens.ContinuityEasing), Alignment.Start, clip = false) +
                    scaleOut(tween(motion / 2), targetScale = 0.5f),
                label = "dockDrop",
            ) {
                Row(modifier = glassFade(tween(motion / 2), tween(motion / 2))) {
                    Spacer(modifier = Modifier.size(DockDropGap))
                    val dropPress = rememberGlassPress()
                    CompositionLocalProvider(LocalGlassPress provides dropPress) {
                        Box(
                            modifier = Modifier
                                .size(DockRowHeight)
                                .followsFinger(dropPress)
                                .glass(Capsule(), GlassTint.Blue, dropPress)
                                .clip(Capsule())
                                .clickable(role = Role.Button, onClick = onQuickAddClick),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(imageVector = ShizukuIcons.Plus, contentDescription = "收图", tint = ShizukuTheme.colors.onAccent)
                        }
                    }
                }
            }
        }
    }
}

/** Where the wall is: "全部" or a collection's name and how many it holds, and a chevron for the rest. */
@Composable
private fun Place(state: GalleryUiState, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = ShizukuTheme.colors
    val collection = state.selectedCollection
    Row(
        modifier = modifier
            .height(ShizukuTokens.TouchTarget)
            .clip(Capsule())
            .clickable(onClickLabel = "目录", role = Role.Button, onClick = onClick)
            .padding(start = ShizukuTokens.Space12, end = ShizukuTokens.Space8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = collection?.name ?: "全部",
            style = if (collection != null) {
                MaterialTheme.typography.displayLarge.copy(fontSize = 18.sp, letterSpacing = 0.04.em)
            } else {
                MaterialTheme.typography.titleMedium
            },
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        if (collection != null) {
            Text(
                text = collection.mediaCount.toString().padStart(3, '0'),
                fontFamily = ShizukuDataFont,
                fontSize = 12.sp,
                color = colors.inkSecondary,
                maxLines = 1,
                modifier = Modifier.padding(start = 6.dp),
            )
        }
        Icon(
            imageVector = ShizukuIcons.ChevronUp,
            contentDescription = null,
            tint = colors.inkSecondary,
            modifier = Modifier.padding(start = 4.dp).size(16.dp),
        )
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
