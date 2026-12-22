package app.shizuku.gallery.ui.viewer

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.gallery.ratio
import app.shizuku.gallery.ui.gallery.thumbRequest
import app.shizuku.gallery.ui.theme.LocalGlassPress
import app.shizuku.gallery.ui.theme.ShizukuDataFont
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.cyanotype
import app.shizuku.gallery.ui.theme.followsFinger
import app.shizuku.gallery.ui.theme.glass
import app.shizuku.gallery.ui.theme.rememberGlassPress
import coil3.compose.AsyncImage
import com.kyant.shapes.Capsule

/** Drops of glass over the light table: back, the picture's drop number, and whether it is private or public. */
@Composable
internal fun ViewerChrome(
    number: String,
    isPublic: Boolean,
    visibilityEnabled: Boolean,
    onBack: () -> Unit,
    onToggleVisibility: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ShizukuTheme.colors
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = ShizukuTokens.Space12, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
    ) {
        val backPress = rememberGlassPress()
        CompositionLocalProvider(LocalGlassPress provides backPress) {
            Box(
                modifier = Modifier
                    .size(GlassHeight)
                    .followsFinger(backPress)
                    .glass(Capsule(), press = backPress)
                    .clip(Capsule())
                    .clickable(role = Role.Button, onClick = onBack),
                contentAlignment = Alignment.Center,
            ) {
                Icon(imageVector = ShizukuIcons.ArrowLeft, contentDescription = "返回", tint = colors.ink)
            }
        }
        Box(
            modifier = Modifier
                .height(GlassHeight)
                .glass(Capsule())
                .padding(horizontal = 14.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(text = number, fontFamily = ShizukuDataFont, fontSize = 14.sp, color = colors.ink)
        }
        Spacer(modifier = Modifier.weight(1f))
        val switchPress = rememberGlassPress()
        CompositionLocalProvider(LocalGlassPress provides switchPress) {
            Row(
                modifier = Modifier
                    .height(GlassHeight)
                    .followsFinger(switchPress)
                    .glass(Capsule(), press = switchPress)
                    .padding(horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Word("私密", chosen = !isPublic, enabled = visibilityEnabled, onClick = onToggleVisibility)
                Text(text = "·", fontSize = 15.sp, color = colors.inkTertiary)
                Word("公开", chosen = isPublic, enabled = visibilityEnabled, onClick = onToggleVisibility)
            }
        }
    }
}

/** One word of a word switch; the chosen one is ink with a cobalt line under it, the other can be tapped. */
@Composable
private fun Word(text: String, chosen: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val colors = ShizukuTheme.colors
    Box(
        modifier = Modifier
            .height(GlassHeight)
            .selectable(selected = chosen, enabled = enabled && !chosen, role = Role.Tab, onClick = onClick)
            .drawBehind {
                if (chosen) {
                    val inset = 9.dp.toPx()
                    drawRect(
                        color = colors.accent,
                        topLeft = Offset(inset, size.height - 10.dp.toPx()),
                        size = Size(size.width - inset * 2, 2.dp.toPx()),
                    )
                }
            }
            .padding(horizontal = 9.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = text, fontSize = 15.sp, color = if (chosen) colors.ink else colors.inkTertiary)
    }
}

/**
 * The film strip of this list under the light table: every frame blue and white, the one on the table in colour with
 * a cobalt ring, and a cobalt dot on the ones not yet given a title. A tap puts that one on the table.
 */
@Composable
internal fun FilmStrip(
    items: List<AdminMediaDto>,
    current: Int,
    serverBaseUrl: String,
    previewBitmaps: Map<String, ImageBitmap>,
    onPick: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ShizukuTheme.colors
    val list = rememberLazyListState(initialFirstVisibleItemIndex = (current - 3).coerceAtLeast(0))
    LaunchedEffect(current) {
        val shown = list.layoutInfo.visibleItemsInfo
        if (shown.none { it.index == current } || shown.first().index == current || shown.last().index == current) {
            list.animateScrollToItem((current - 3).coerceAtLeast(0))
        }
    }
    val context = LocalContext.current
    LazyRow(
        state = list,
        modifier = modifier
            .testTag(FILM_STRIP_TEST_TAG)
            .fillMaxWidth()
            .height(FilmHeight)
            .background(colors.wall)
            .drawBehind { drawRect(colors.separator, size = Size(size.width, 1.dp.toPx())) },
        contentPadding = PaddingValues(horizontal = ShizukuTokens.Space12),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        itemsIndexed(items, key = { _, media -> media.id }) { index, media ->
            val onTable = index == current
            // The frame is 40dp tall; the place a thumb can tap is the strip's whole height and at least 44dp wide.
            Box(
                modifier = Modifier
                    .height(FilmHeight)
                    .widthIn(min = ShizukuTokens.TouchTarget)
                    .semantics { contentDescription = "第 ${index + 1} 张" }
                    .clickable(role = Role.Button) { onPick(index) },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier = Modifier
                        .height(FrameHeight)
                        .aspectRatio(media.ratio.coerceIn(0.3f, 3f))
                        .then(
                            if (onTable) {
                                Modifier
                                    .border(3.5.dp, colors.accent, RoundedCornerShape(3.dp))
                                    .padding(1.5.dp)
                                    .border(2.dp, colors.wall, RoundedCornerShape(2.dp))
                            } else {
                                Modifier
                            },
                        )
                        .clip(RoundedCornerShape(2.dp))
                        .background(colors.cyan),
                ) {
                    val tone = Modifier
                        .fillMaxSize()
                        .cyanotype { if (onTable) 1f else 0f }
                    val bitmap = previewBitmaps[media.id]
                    if (bitmap != null) {
                        Image(bitmap = bitmap, contentDescription = null, contentScale = ContentScale.Crop, modifier = tone)
                    } else {
                        AsyncImage(
                            model = remember(context, serverBaseUrl, media.id) { thumbRequest(context, serverBaseUrl, media) },
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = tone,
                        )
                    }
                    if (media.title.isNullOrBlank()) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .padding(3.dp)
                                .size(6.dp)
                                .border(1.5.dp, colors.wall, CircleShape)
                                .background(colors.accent, CircleShape),
                        )
                    }
                }
            }
        }
    }
}

private val GlassHeight = 44.dp
internal val FilmHeight = 64.dp
internal const val FILM_STRIP_TEST_TAG = "shizuku_film_strip"
private val FrameHeight = 40.dp

/** Eight crop marks just outside a print standing on the light table. */
internal fun androidx.compose.ui.graphics.drawscope.DrawScope.cropMarks(
    print: androidx.compose.ui.geometry.Rect,
    color: androidx.compose.ui.graphics.Color,
) {
    val reach = 12.dp.toPx()
    val gap = 3.dp.toPx()
    val stroke = 1.dp.toPx()
    listOf(print.topLeft to Offset(-1f, -1f), print.topRight to Offset(1f, -1f), print.bottomLeft to Offset(-1f, 1f), print.bottomRight to Offset(1f, 1f))
        .forEach { (corner, out) ->
            drawLine(color, corner + Offset(0f, out.y * gap), corner + Offset(0f, out.y * (gap + reach)), stroke)
            drawLine(color, corner + Offset(out.x * gap, 0f), corner + Offset(out.x * (gap + reach), 0f), stroke)
        }
}
