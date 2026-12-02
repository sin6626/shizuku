package app.shizuku.gallery.ui.share

import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.R
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.media.AndroidHeicTranscoder
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.roundToInt

sealed interface ShareOcrBadgeState {
    data object Scanning : ShareOcrBadgeState
    data class Recognized(val charCount: Int) : ShareOcrBadgeState
    data object PendingFallback : ShareOcrBadgeState
}

data class ShareImagePreviewItem(
    val id: String,
    val previewUri: String,
    val mimeType: String,
    val width: Int = 0,
    val height: Int = 0,
    val sizeBytes: Long = 0L,
    val previewBitmap: ImageBitmap? = null,
)

data class ShareCollectionOption(
    val id: String,
    val name: String,
)

data class ShareIngestUiState(
    val images: List<ShareImagePreviewItem> = emptyList(),
    val ocrBadge: ShareOcrBadgeState = ShareOcrBadgeState.Scanning,
    val visibility: MediaVisibility = MediaVisibility.PRIVATE,
    val collections: List<ShareCollectionOption> = emptyList(),
    val selectedCollectionIds: Set<String> = emptySet(),
    val tagsDraft: String = "",
    val sourceUrlDraft: String = "",
    val noteDraft: String = "",
    val stagingInProgress: Boolean = false,
    val submitting: Boolean = false,
    val errorMessage: String? = null,
)

/**
 * Light-only solid #FFFFFF 28dp rounded half-sheet for instant Android Share Intent capture.
 * Rises from the bottom edge on the continuity curve and retraces the same path on dismiss;
 * with system animations off (Animator duration scale 0) it falls back to a plain fade.
 */
@Composable
fun ShareIngestSheet(
    state: ShareIngestUiState,
    onDismiss: () -> Unit,
    onToggleVisibility: () -> Unit,
    onToggleCollection: (String) -> Unit,
    onSelectUnorganized: () -> Unit,
    onTagsChange: (String) -> Unit,
    onSourceUrlChange: (String) -> Unit,
    onNoteChange: (String) -> Unit,
    onSubmit: () -> Unit,
) {
    val backdropInteraction = remember { MutableInteractionSource() }
    val sheetInteraction = remember { MutableInteractionSource() }
    val reducedMotion = rememberSystemReducedMotion()
    val visibleState = remember { MutableTransitionState(false).apply { targetState = true } }
    val scrollState = rememberScrollState()
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val dismissThresholdPx = remember(density) {
        with(density) { SHARE_SHEET_DISMISS_THRESHOLD_DP.dp.toPx() }
    }
    val dismissVelocityThresholdPx = remember(density) {
        with(density) { SHARE_SHEET_DISMISS_VELOCITY_DP_PER_SEC.dp.toPx() }
    }
    val dragOffsetY = remember { Animatable(0f) }
    var sheetHeightPx by remember { mutableFloatStateOf(0f) }
    var dragDismissing by remember { mutableStateOf(false) }

    val requestDismiss = {
        if (!dragDismissing) {
            visibleState.targetState = false
        }
    }

    // Only finish (and clean staged files) once the exit animation has fully settled.
    LaunchedEffect(visibleState.isIdle, visibleState.currentState) {
        if (!dragDismissing && visibleState.isIdle && !visibleState.currentState && !visibleState.targetState) {
            onDismiss()
        }
    }
    BackHandler(enabled = visibleState.targetState && !dragDismissing) { requestDismiss() }

    val sheetDurationMs = ShizukuTokens.MOTION_MENU_MS
    val settleDurationMs = if (reducedMotion) ShizukuTokens.MOTION_REDUCED_MS else sheetDurationMs
    val fadeSpec = tween<Float>(
        durationMillis = settleDurationMs,
        easing = ShizukuTokens.ContinuityEasing,
    )

    suspend fun settleSheetDrag(velocityPxPerSec: Float) {
        if (dragDismissing) {
            return
        }
        val shouldDismiss = shouldDismissShareSheetOnRelease(
            dragOffsetPx = dragOffsetY.value,
            velocityPxPerSec = velocityPxPerSec,
            dismissThresholdPx = dismissThresholdPx,
            velocityThresholdPxPerSec = dismissVelocityThresholdPx,
        )
        if (shouldDismiss) {
            dragDismissing = true
            val exitTargetPx = maxOf(sheetHeightPx, dismissThresholdPx * 3f)
            dragOffsetY.animateTo(
                targetValue = exitTargetPx,
                animationSpec = tween(
                    durationMillis = settleDurationMs,
                    easing = ShizukuTokens.ContinuityEasing,
                ),
            )
            onDismiss()
        } else {
            dragOffsetY.animateTo(
                targetValue = 0f,
                animationSpec = tween(
                    durationMillis = settleDurationMs,
                    easing = ShizukuTokens.ContinuityEasing,
                ),
            )
        }
    }

    val draggableState = rememberDraggableState { delta ->
        if (!dragDismissing) {
            scope.launch {
                val next = clampSheetDragOffset(dragOffsetY.value, delta)
                dragOffsetY.snapTo(next)
            }
        }
    }

    val nestedScrollConnection = remember(scrollState, dismissThresholdPx, dismissVelocityThresholdPx) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (available.y < 0f && dragOffsetY.value > 0f && !dragDismissing) {
                    val previous = dragOffsetY.value
                    val next = clampSheetDragOffset(previous, available.y)
                    val consumedY = next - previous
                    scope.launch {
                        dragOffsetY.snapTo(clampSheetDragOffset(dragOffsetY.value, available.y))
                    }
                    return Offset(0f, consumedY)
                }
                return Offset.Zero
            }

            override fun onPostScroll(
                consumed: Offset,
                available: Offset,
                source: NestedScrollSource,
            ): Offset {
                if (available.y > 0f && scrollState.value == 0 && !dragDismissing) {
                    val previous = dragOffsetY.value
                    val next = clampSheetDragOffset(previous, available.y)
                    val consumedY = next - previous
                    scope.launch {
                        dragOffsetY.snapTo(clampSheetDragOffset(dragOffsetY.value, available.y))
                    }
                    return Offset(0f, consumedY)
                }
                return Offset.Zero
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (dragOffsetY.value > 0f && !dragDismissing) {
                    settleSheetDrag(available.y)
                    return available
                }
                return Velocity.Zero
            }
        }
    }

    val dragProgress = if (sheetHeightPx > 0f) {
        (dragOffsetY.value / sheetHeightPx).coerceIn(0f, 1f)
    } else {
        0f
    }
    val scrimColor = Color(0x33181818).copy(alpha = 0.2f * (1f - dragProgress))

    Box(
        modifier = Modifier.fillMaxSize(),
        contentAlignment = Alignment.BottomCenter,
    ) {
        AnimatedVisibility(
            visibleState = visibleState,
            enter = fadeIn(fadeSpec),
            exit = fadeOut(fadeSpec),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(scrimColor)
                    .clickable(
                        interactionSource = backdropInteraction,
                        indication = null,
                        onClick = requestDismiss,
                    ),
            )
        }

        AnimatedVisibility(
            visibleState = visibleState,
            enter = if (reducedMotion) {
                fadeIn(fadeSpec)
            } else {
                slideInVertically(
                    animationSpec = tween(sheetDurationMs, easing = ShizukuTokens.ContinuityEasing),
                    initialOffsetY = { it },
                )
            },
            exit = if (reducedMotion) {
                fadeOut(fadeSpec)
            } else {
                slideOutVertically(
                    animationSpec = tween(sheetDurationMs, easing = ShizukuTokens.ContinuityEasing),
                    targetOffsetY = { it },
                )
            },
        ) {
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .onSizeChanged { sheetHeightPx = it.height.toFloat() }
                    .offset { IntOffset(0, dragOffsetY.value.roundToInt()) }
                    .clickable(
                        interactionSource = sheetInteraction,
                        indication = null,
                        onClick = {},
                    ),
                shape = ShizukuTokens.ShapeSheetTop,
                color = ShizukuColors.SurfacePanel,
            ) {
                // Insets live inside the white surface so it stays continuous behind the keyboard;
                // the scroll viewport shrinks above the IME and focused fields bring themselves into view.
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .imePadding()
                        .navigationBarsPadding()
                        .nestedScroll(nestedScrollConnection),
                ) {
                    // Dedicated 1:1 vertical drag area for handle pill and sheet header
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .draggable(
                                orientation = Orientation.Vertical,
                                state = draggableState,
                                onDragStopped = { velocity ->
                                    scope.launch { settleSheetDrag(velocity) }
                                },
                            )
                            .padding(horizontal = ShizukuTokens.Space24),
                    ) {
                        // Drag handle pill
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 12.dp, bottom = 16.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(width = 36.dp, height = 4.dp)
                                    .clip(ShizukuTokens.ShapePill)
                                    .background(Color(0x24181818)),
                            )
                        }

                        // Header: Plan M light vector mark + count title + default-private toggle pill
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
                            ) {
                                Image(
                                    painter = painterResource(id = R.drawable.ic_shizuku_brand_light),
                                    contentDescription = "Shizuku",
                                    modifier = Modifier.size(32.dp),
                                )
                                Text(
                                    text = "收到 ${state.images.size.coerceAtLeast(1)} 张图片",
                                    style = MaterialTheme.typography.titleLarge,
                                    color = ShizukuColors.TextPrimary,
                                )
                            }

                            VisibilityTogglePill(
                                visibility = state.visibility,
                                onClick = onToggleVisibility,
                            )
                        }
                    }

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f, fill = false)
                            .verticalScroll(scrollState)
                            .padding(horizontal = ShizukuTokens.Space24),
                    ) {
                        Spacer(modifier = Modifier.height(ShizukuTokens.Space24))

                    // Image thumbnail + dimensions + on-device OCR badge
                    if (state.images.size <= 1) {
                        SingleImageSummaryRow(
                            image = state.images.firstOrNull(),
                            ocrBadge = state.ocrBadge,
                        )
                    } else {
                        MultiImagePreviewStrip(
                            images = state.images,
                            ocrBadge = state.ocrBadge,
                        )
                    }

                    Spacer(modifier = Modifier.height(ShizukuTokens.Space24))

                    // Collection pill selector
                    Text(
                        text = "合集",
                        style = MaterialTheme.typography.labelMedium,
                        color = ShizukuColors.TextSecondary,
                    )
                    Spacer(modifier = Modifier.height(ShizukuTokens.Space8))
                    LazyRow(
                        modifier = Modifier
                            .fillMaxWidth()
                            .bleedHorizontally(ShizukuTokens.Space24),
                        contentPadding = PaddingValues(horizontal = ShizukuTokens.Space24),
                        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                    ) {
                        item(key = "__unorganized__") {
                            CollectionChip(
                                label = "未整理",
                                selected = state.selectedCollectionIds.isEmpty(),
                                onClick = onSelectUnorganized,
                            )
                        }
                        items(state.collections, key = { it.id }) { col ->
                            CollectionChip(
                                label = col.name,
                                selected = col.id in state.selectedCollectionIds,
                                onClick = { onToggleCollection(col.id) },
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(ShizukuTokens.Space24))

                    // Compact inputs (solid #F5F5F7, zero nested boxes)
                    Column(verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12)) {
                        ShizukuCompactField(
                            value = state.tagsDraft,
                            onValueChange = onTagsChange,
                            placeholder = "标签，空格或逗号分隔",
                            leadingIcon = ShizukuIcons.Tag,
                        )
                        ShizukuCompactField(
                            value = state.sourceUrlDraft,
                            onValueChange = onSourceUrlChange,
                            placeholder = "来源链接",
                            leadingIcon = ShizukuIcons.Link,
                        )
                        ShizukuCompactField(
                            value = state.noteDraft,
                            onValueChange = onNoteChange,
                            placeholder = "私密备注",
                            leadingIcon = ShizukuIcons.Note,
                            singleLine = false,
                            maxLines = 2,
                        )
                    }

                    if (!state.errorMessage.isNullOrBlank()) {
                        Spacer(modifier = Modifier.height(ShizukuTokens.Space12))
                        Text(
                            text = state.errorMessage,
                            style = MaterialTheme.typography.bodyMedium,
                            color = ShizukuColors.Danger,
                        )
                    }

                    Spacer(modifier = Modifier.height(ShizukuTokens.Space24))

                    // Primary full-width Cobalt Blue action button (16dp panel radius)
                    val canSubmit = state.images.isNotEmpty() && !state.submitting
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(52.dp)
                            .clip(ShizukuTokens.ShapePanel)
                            .background(
                                if (canSubmit) ShizukuColors.Primary else ShizukuColors.Primary.copy(alpha = 0.45f),
                            )
                            .clickable(
                                enabled = canSubmit,
                                role = Role.Button,
                                onClick = onSubmit,
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = if (state.submitting) "正在入队…" else "存入 Shizuku",
                            style = MaterialTheme.typography.bodyLarge.copy(
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 16.sp,
                            ),
                            color = ShizukuColors.OnPrimary,
                        )
                    }

                    Spacer(modifier = Modifier.height(ShizukuTokens.Space24))
                    }
                }
            }
        }
    }
}

internal const val SHARE_SHEET_DISMISS_THRESHOLD_DP = 108f
internal const val SHARE_SHEET_DISMISS_VELOCITY_DP_PER_SEC = 900f

internal fun clampSheetDragOffset(currentOffsetPx: Float, deltaPx: Float): Float =
    (currentOffsetPx + deltaPx).coerceAtLeast(0f)

internal fun shouldDismissShareSheetOnRelease(
    dragOffsetPx: Float,
    velocityPxPerSec: Float,
    dismissThresholdPx: Float,
    velocityThresholdPxPerSec: Float,
): Boolean {
    if (dragOffsetPx >= dismissThresholdPx) {
        return true
    }
    return velocityPxPerSec >= velocityThresholdPxPerSec && dragOffsetPx > 0f
}

@Composable
private fun rememberSystemReducedMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        Settings.Global.getFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1f,
        ) == 0f
    }
}

/** Lets a horizontally scrolling row bleed through the sheet's side padding to the screen edges. */
private fun Modifier.bleedHorizontally(bleed: Dp): Modifier = layout { measurable, constraints ->
    val extra = (bleed * 2).roundToPx()
    val placeable = measurable.measure(
        constraints.copy(
            minWidth = constraints.minWidth + extra,
            maxWidth = constraints.maxWidth + extra,
        ),
    )
    layout(constraints.maxWidth, placeable.height) {
        placeable.place(-bleed.roundToPx(), 0)
    }
}

@Composable
private fun VisibilityTogglePill(
    visibility: MediaVisibility,
    onClick: () -> Unit,
) {
    val isPublic = visibility == MediaVisibility.PUBLIC
    Row(
        modifier = Modifier
            .height(40.dp)
            .clip(ShizukuTokens.ShapePill)
            .background(if (isPublic) ShizukuColors.PrimarySoft else ShizukuColors.SurfaceSubtle)
            .clickable(role = Role.Switch, onClick = onClick)
            .padding(start = ShizukuTokens.Space12, end = ShizukuTokens.Space16),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
    ) {
        Icon(
            imageVector = if (isPublic) ShizukuIcons.Globe else ShizukuIcons.Lock,
            contentDescription = null,
            tint = if (isPublic) ShizukuColors.Primary else ShizukuColors.TextSecondary,
            modifier = Modifier.size(ShizukuTokens.IconBoxSize),
        )
        Text(
            text = if (isPublic) "公开展出" else "默认私密",
            style = MaterialTheme.typography.labelLarge,
            color = if (isPublic) ShizukuColors.Primary else ShizukuColors.TextPrimary,
        )
    }
}

@Composable
private fun SingleImageSummaryRow(
    image: ShareImagePreviewItem?,
    ocrBadge: ShareOcrBadgeState,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space16),
    ) {
        ShareThumbnailBox(
            item = image,
            modifier = Modifier.size(80.dp),
        )

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
        ) {
            Text(
                text = formatImageTechSummary(image),
                style = MaterialTheme.typography.labelLarge.copy(
                    fontWeight = FontWeight.Normal,
                    color = ShizukuColors.TextSecondary,
                ),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            OcrStatusBadge(state = ocrBadge)
        }
    }
}

@Composable
private fun MultiImagePreviewStrip(
    images: List<ShareImagePreviewItem>,
    ocrBadge: ShareOcrBadgeState,
) {
    Column(verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12)) {
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
            contentPadding = PaddingValues(end = ShizukuTokens.Space4),
        ) {
            items(images, key = { it.id }) { item ->
                ShareThumbnailBox(
                    item = item,
                    modifier = Modifier.size(72.dp),
                )
            }
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
        ) {
            val totalBytes = images.sumOf { it.sizeBytes }
            if (totalBytes > 0L) {
                Text(
                    text = "共 ${images.size} 张 · ${formatByteSize(totalBytes)}",
                    style = MaterialTheme.typography.labelMedium,
                    color = ShizukuColors.TextSecondary,
                )
            }
            OcrStatusBadge(state = ocrBadge)
        }
    }
}

@Composable
private fun ShareThumbnailBox(
    item: ShareImagePreviewItem?,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .clip(ShizukuTokens.ShapeTile)
            .background(ShizukuColors.SurfaceSubtle)
            .border(1.dp, ShizukuColors.Separator, ShizukuTokens.ShapeTile),
        contentAlignment = Alignment.Center,
    ) {
        when {
            item?.previewBitmap != null -> {
                Image(
                    bitmap = item.previewBitmap,
                    contentDescription = "已选图片缩略图",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }

            item != null -> {
                AsyncImage(
                    model = item.previewUri,
                    contentDescription = "已选图片缩略图",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }

            else -> {
                Icon(
                    imageVector = ShizukuIcons.Gallery,
                    contentDescription = null,
                    tint = ShizukuColors.TextSecondary,
                    modifier = Modifier.size(ShizukuTokens.IconBoxSize),
                )
            }
        }
    }
}

@Composable
private fun OcrStatusBadge(state: ShareOcrBadgeState) {
    val (bgColor, dotColor, textColor, label) = when (state) {
        is ShareOcrBadgeState.Recognized -> {
            if (state.charCount > 0) {
                BadgeVisual(
                    bg = ShizukuColors.PrimarySoft,
                    dot = ShizukuColors.Primary,
                    text = ShizukuColors.Primary,
                    label = "端侧 OCR 已识别 ${state.charCount} 字",
                )
            } else {
                BadgeVisual(
                    bg = ShizukuColors.SurfaceSubtle,
                    dot = ShizukuColors.TextSecondary,
                    text = ShizukuColors.TextSecondary,
                    label = "端侧 OCR 无文字",
                )
            }
        }

        ShareOcrBadgeState.Scanning -> BadgeVisual(
            bg = ShizukuColors.SurfaceSubtle,
            dot = ShizukuColors.Primary,
            text = ShizukuColors.TextSecondary,
            label = "端侧 OCR 识别中…",
        )

        ShareOcrBadgeState.PendingFallback -> BadgeVisual(
            bg = ShizukuColors.SurfaceSubtle,
            dot = ShizukuColors.TextSecondary,
            text = ShizukuColors.TextSecondary,
            label = "后台补齐 OCR",
        )
    }

    Row(
        modifier = Modifier
            .clip(ShizukuTokens.ShapePill)
            .background(bgColor)
            .padding(horizontal = ShizukuTokens.Space12, vertical = ShizukuTokens.Space4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
    ) {
        Box(
            modifier = Modifier
                .size(ShizukuTokens.Space8)
                .clip(CircleShape)
                .background(dotColor),
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = textColor,
        )
    }
}

private data class BadgeVisual(
    val bg: Color,
    val dot: Color,
    val text: Color,
    val label: String,
)

@Composable
private fun CollectionChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .height(40.dp)
            .clip(ShizukuTokens.ShapePill)
            .background(if (selected) ShizukuColors.Primary else ShizukuColors.SurfaceSubtle)
            .clickable(role = Role.Checkbox, onClick = onClick)
            .padding(horizontal = ShizukuTokens.Space16),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelLarge.copy(
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
            ),
            color = if (selected) ShizukuColors.OnPrimary else ShizukuColors.TextPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun ShizukuCompactField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    leadingIcon: ImageVector,
    singleLine: Boolean = true,
    maxLines: Int = 1,
) {
    var focused by remember { mutableStateOf(false) }
    val shape = ShizukuTokens.ShapeTile
    val bgColor = if (focused) ShizukuColors.Background else ShizukuColors.SurfaceSubtle
    val borderColor = if (focused) ShizukuColors.Primary.copy(alpha = 0.48f) else Color.Transparent

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(bgColor)
            .border(width = 1.dp, color = borderColor, shape = shape)
            .padding(horizontal = ShizukuTokens.Space12, vertical = ShizukuTokens.Space12)
            .semantics { contentDescription = placeholder },
        // Multi-line note keeps its icon pinned to the first line instead of drifting to the middle.
        verticalAlignment = if (singleLine) Alignment.CenterVertically else Alignment.Top,
    ) {
        Icon(
            imageVector = leadingIcon,
            contentDescription = null,
            tint = if (focused) ShizukuColors.Primary else ShizukuColors.TextSecondary,
            modifier = Modifier.size(ShizukuTokens.IconBoxSize),
        )
        Spacer(modifier = Modifier.width(ShizukuTokens.Space8))
        Box(
            modifier = Modifier
                .weight(1f)
                .heightIn(min = ShizukuTokens.IconBoxSize),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (value.isEmpty()) {
                Text(
                    text = placeholder,
                    style = MaterialTheme.typography.bodyMedium,
                    color = ShizukuColors.TextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = singleLine,
                maxLines = maxLines,
                textStyle = MaterialTheme.typography.bodyMedium.copy(
                    color = ShizukuColors.TextPrimary,
                ),
                cursorBrush = SolidColor(ShizukuColors.Primary),
                modifier = Modifier
                    .fillMaxWidth()
                    .onFocusChanged { focused = it.isFocused },
            )
        }
    }
}

internal fun formatImageTechSummary(image: ShareImagePreviewItem?): String {
    if (image == null) {
        return "准备中…"
    }
    val parts = mutableListOf<String>()
    if (image.width > 0 && image.height > 0) {
        parts.add("${image.width} × ${image.height}")
    }
    val formatLabel = when {
        AndroidHeicTranscoder.isHeicOrHeif(image.mimeType) -> "HEIC 转 WebP"
        image.mimeType.equals("image/png", ignoreCase = true) -> "PNG"
        image.mimeType.equals("image/webp", ignoreCase = true) -> "WebP"
        image.mimeType.equals("image/gif", ignoreCase = true) -> "GIF"
        else -> "JPEG"
    }
    parts.add(formatLabel)
    if (image.sizeBytes > 0L) {
        parts.add(formatByteSize(image.sizeBytes))
    }
    return parts.joinToString(separator = " · ")
}

internal fun formatByteSize(bytes: Long): String {
    if (bytes < 1024L) {
        return "$bytes B"
    }
    val kb = bytes / 1024.0
    if (kb < 1024.0) {
        return String.format(Locale.US, "%.1f KB", kb)
    }
    val mb = kb / 1024.0
    return String.format(Locale.US, "%.1f MB", mb)
}
