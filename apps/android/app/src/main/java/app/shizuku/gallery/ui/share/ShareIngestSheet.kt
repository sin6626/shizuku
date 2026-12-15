package app.shizuku.gallery.ui.share

import androidx.compose.foundation.background
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.media.AndroidHeicTranscoder
import app.shizuku.gallery.ui.components.ActionButton
import app.shizuku.gallery.ui.components.LineField
import app.shizuku.gallery.ui.components.NameChip
import app.shizuku.gallery.ui.components.NewCollectionChip
import app.shizuku.gallery.ui.components.RisingPicture
import app.shizuku.gallery.ui.components.ShizukuBottomSheet
import app.shizuku.gallery.ui.components.VisibilityToggle
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import java.util.Locale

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
) {
    /** Everything was tried and not one picture could be read. */
    val receivedNothing: Boolean
        get() = images.isEmpty() && !stagingInProgress
}

/** Half sheet for the system share menu and for pasting: everything is optional except the one blue button. */
@Composable
fun ShareIngestSheet(
    state: ShareIngestUiState,
    onDismiss: () -> Unit,
    onToggleVisibility: () -> Unit,
    onToggleCollection: (String) -> Unit,
    onSelectUnorganized: () -> Unit,
    onCreateCollection: (String) -> Unit,
    onTagsChange: (String) -> Unit,
    onSourceUrlChange: (String) -> Unit,
    onNoteChange: (String) -> Unit,
    onSubmit: () -> Unit,
    visible: Boolean = true,
) {
    ShizukuBottomSheet(
        onDismiss = onDismiss,
        visible = visible,
        header = {
            Row(
                modifier = Modifier.padding(horizontal = ShizukuTokens.Space20),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = if (state.receivedNothing) "没有收到图片" else "收到 ${state.images.size} 张图片",
                    style = MaterialTheme.typography.titleLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (!state.receivedNothing) {
                    VisibilityToggle(
                        isPublic = state.visibility == MediaVisibility.PUBLIC,
                        onToggle = onToggleVisibility,
                    )
                }
            }
        },
        body = { requestDismiss ->
            if (state.receivedNothing) {
                ErrorText(state.errorMessage, modifier = Modifier.padding(horizontal = ShizukuTokens.Space20))
                ActionButton(
                    label = "关闭",
                    onClick = requestDismiss,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = ShizukuTokens.Space20, vertical = ShizukuTokens.Space16),
                )
                return@ShizukuBottomSheet
            }
            val scroll = rememberScrollState()
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f, fill = false)
                    .scrollEdges(scroll, ShizukuTheme.colors.separator)
                    .verticalScroll(scroll)
                    .padding(top = ShizukuTokens.Space12),
            ) {
                ReceivedPictures(state)

                LazyRow(
                    modifier = Modifier.padding(top = ShizukuTokens.Space24, bottom = ShizukuTokens.Space8),
                    contentPadding = PaddingValues(horizontal = ShizukuTokens.Space20),
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                ) {
                    item(key = "__unorganized__") {
                        NameChip(
                            name = "未整理",
                            selected = state.selectedCollectionIds.isEmpty(),
                            onClick = onSelectUnorganized,
                        )
                    }
                    items(state.collections, key = { it.id }) { collection ->
                        NameChip(
                            name = collection.name,
                            selected = collection.id in state.selectedCollectionIds,
                            onClick = { onToggleCollection(collection.id) },
                        )
                    }
                    item(key = "__new__") { NewCollectionChip(onCreate = onCreateCollection) }
                }

                Column(modifier = Modifier.padding(horizontal = ShizukuTokens.Space20)) {
                    LineField(
                        label = "标签",
                        value = state.tagsDraft,
                        onValueChange = onTagsChange,
                        placeholder = "用空格分开",
                    )
                    LineField(label = "来源", value = state.sourceUrlDraft, onValueChange = onSourceUrlChange)
                    LineField(
                        label = "备注",
                        value = state.noteDraft,
                        onValueChange = onNoteChange,
                        placeholder = "只有自己看得见",
                        singleLine = false,
                    )
                    ErrorText(state.errorMessage)
                }
            }

            ActionButton(
                label = if (state.submitting) "正在存…" else "存入 Shizuku",
                enabled = state.images.isNotEmpty() && !state.submitting,
                onClick = onSubmit,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = ShizukuTokens.Space20, vertical = ShizukuTokens.Space16),
            )
        },
    )
}

/** A hairline where more lies beyond the edge, so the last field never looks like the end of the sheet. */
private fun Modifier.scrollEdges(scroll: ScrollState, separator: Color): Modifier =
    drawWithContent {
        drawContent()
        val inset = ShizukuTokens.Space20.toPx()
        val stroke = 1.dp.toPx()
        if (scroll.canScrollBackward) {
            drawLine(separator, Offset(inset, stroke / 2), Offset(size.width - inset, stroke / 2), stroke)
        }
        if (scroll.canScrollForward) {
            val y = size.height - stroke / 2
            drawLine(separator, Offset(inset, y), Offset(size.width - inset, y), stroke)
        }
    }

@Composable
private fun ErrorText(message: String?, modifier: Modifier = Modifier) {
    if (!message.isNullOrBlank()) {
        Text(
            text = message,
            style = MaterialTheme.typography.bodyMedium,
            color = ShizukuTheme.colors.danger,
            modifier = modifier.padding(top = ShizukuTokens.Space12),
        )
    }
}

@Composable
private fun ReceivedPictures(state: ShareIngestUiState) {
    val only = state.images.singleOrNull()
    if (only != null) {
        Row(
            modifier = Modifier.padding(horizontal = ShizukuTokens.Space20),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space16),
        ) {
            ReceivedPrint(image = only, inHand = !state.stagingInProgress, maxWidth = SinglePrintMaxWidth)
            // Size on one line, kind and weight on the next: a wide picture never eats the unit.
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
            ) {
                OcrMark(state.ocrBadge)
                formatImageTechLines(only).forEach { SummaryText(it) }
            }
        }
    } else {
        LazyRow(
            contentPadding = PaddingValues(horizontal = ShizukuTokens.Space20),
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.WallGap),
        ) {
            items(state.images, key = { it.id }) { image ->
                ReceivedPrint(image = image, inHand = !state.stagingInProgress)
            }
        }
        Row(
            modifier = Modifier.padding(horizontal = ShizukuTokens.Space20, vertical = ShizukuTokens.Space8),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space16),
        ) {
            OcrMark(state.ocrBadge)
            val totalBytes = state.images.sumOf { it.sizeBytes }
            if (totalBytes > 0L) {
                SummaryText(formatByteSize(totalBytes))
            }
        }
    }
}

/** Blue and white while the file is being copied, then colour rises to the top. */
@Composable
private fun ReceivedPrint(image: ShareImagePreviewItem, inHand: Boolean, maxWidth: Dp = 200.dp) {
    val colors = ShizukuTheme.colors
    val ratio = if (image.width > 0 && image.height > 0) image.width.toFloat() / image.height else 1f
    Box(
        modifier = Modifier
            .height(PrintHeight)
            .width((PrintHeight * ratio).coerceIn(48.dp, maxWidth))
            .clip(ShizukuTokens.ShapePrint)
            .background(colors.ice)
            .border(1.dp, colors.printEdge, ShizukuTokens.ShapePrint),
    ) {
        RisingPicture(
            model = image.previewUri,
            previewBitmap = image.previewBitmap,
            level = if (inHand) 1f else 0f,
            contentScale = ContentScale.Crop,
            contentDescription = "收到的图片",
            modifier = Modifier.fillMaxSize(),
        )
    }
}

private val PrintHeight = 112.dp

/** A lone wide picture leaves the words beside it room for a four-digit size and its unit. */
private val SinglePrintMaxWidth = 160.dp

@Composable
private fun OcrMark(state: ShareOcrBadgeState) {
    val colors = ShizukuTheme.colors
    val found = state is ShareOcrBadgeState.Recognized && state.charCount > 0
    val color = if (found) colors.accentInk else colors.inkTertiary
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
    ) {
        Icon(
            imageVector = ShizukuIcons.ScanText,
            contentDescription = null,
            tint = color,
            // The glyph, not its box, lines up with the text below.
            modifier = Modifier
                .offset(x = (-3).dp)
                .size(20.dp),
        )
        Text(
            text = when (state) {
                ShareOcrBadgeState.Scanning -> "识别中…"
                ShareOcrBadgeState.PendingFallback -> "稍后识别"
                is ShareOcrBadgeState.Recognized ->
                    if (found) "识别到 ${state.charCount} 字" else "图里没有字"
            },
            style = MaterialTheme.typography.labelMedium,
            color = color,
        )
    }
}

@Composable
private fun SummaryText(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.labelMedium,
        color = ShizukuTheme.colors.inkTertiary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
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

/** "1200 × 900" and "PNG · 91.8 KB", each short enough to stand whole on its own line. */
internal fun formatImageTechLines(image: ShareImagePreviewItem?): List<String> {
    if (image == null) {
        return listOf("准备中…")
    }
    val size = if (image.width > 0 && image.height > 0) "${image.width} × ${image.height}" else null
    val parts = mutableListOf<String>()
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
    return listOfNotNull(size, parts.joinToString(separator = " · "))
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
