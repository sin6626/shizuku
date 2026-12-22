package app.shizuku.gallery.ui.gallery

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.util.lerp
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.ui.components.NewCollectionChip
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.theme.ShizukuDataFont
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.cyanotype
import app.shizuku.gallery.ui.theme.pressOnRow
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import kotlinx.coroutines.launch
import kotlin.math.tanh
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.animation.core.animate

/** Where the dock lies over the foot of the screen, for the table of contents to grow out of it. */
internal class DockPlace(val start: Dp, val end: Dp, val bottom: Dp)

/**
 * The table of contents, grown out of the dock with a little give: every place the wall can show, the trash, the
 * settings and the way out to the public wall. Solid paper, as everything that carries reading is.
 */
@Composable
internal fun WallContents(
    shown: Boolean,
    state: GalleryUiState,
    dock: DockPlace,
    reducedMotion: Boolean,
    onDismiss: () -> Unit,
    onShowAll: () -> Unit,
    onOpenCollection: (AdminCollectionDto) -> Unit,
    onRetryCollections: () -> Unit,
    onCreateCollection: (name: String, onCreated: (AdminCollectionDto) -> Unit) -> Unit,
    onOpenTrash: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenPublicWall: () -> Unit,
) {
    val grown = remember { Animatable(0f) }
    var present by remember { mutableStateOf(false) }
    // How far a thumb has pulled the sheet down; let go far or fast enough, it closes, otherwise it springs back.
    var pulled by remember { mutableFloatStateOf(0f) }
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val dismiss by rememberUpdatedState(onDismiss)
    val pullDown = remember(scope, density) {
        val closeAt = with(density) { PullToClose.toPx() }
        fun letGo(velocity: Float) {
            if (pulled > closeAt || velocity > PULL_CLOSE_VELOCITY) dismiss()
            scope.launch { animate(pulled, 0f, animationSpec = ShizukuTokens.snap()) { value, _ -> pulled = value } }
        }
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (available.y >= 0f || pulled <= 0f) return Offset.Zero
                val back = maxOf(available.y, -pulled)
                pulled += back
                return Offset(0f, back)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (available.y <= 0f || source != NestedScrollSource.UserInput) return Offset.Zero
                pulled += available.y
                return Offset(0f, available.y)
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (pulled <= 0f) return Velocity.Zero
                letGo(available.y)
                return available
            }
        }
    }
    LaunchedEffect(shown) {
        if (shown) {
            present = true
            pulled = 0f
        }
        grown.animateTo(
            targetValue = if (shown) 1f else 0f,
            animationSpec = when {
                reducedMotion -> tween(ShizukuTokens.MOTION_REDUCED_MS)
                shown -> ShizukuTokens.bounce()
                else -> ShizukuTokens.snap()
            },
        )
        if (!shown) present = false
    }
    if (!present) return
    BackHandler(enabled = shown, onBack = onDismiss)

    val colors = ShizukuTheme.colors
    val go: (() -> Unit) -> () -> Unit = { action -> { onDismiss(); action() } }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    Box(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = grown.value.coerceIn(0f, 1f) }
                .background(colors.scrim)
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onDismiss),
        )
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                // Over the keyboard while a collection is being named, and still under the status bar.
                .statusBarsPadding()
                .imePadding()
                .fillMaxWidth()
                .nestedScroll(pullDown)
                .graphicsLayer {
                    translationY = pulled
                    clip = true
                    shape = if (reducedMotion) SheetShape else GrowingShape(grown.value, dock, Reach.toPx())
                    // The paper comes and goes over the dock's glass, which stays where it is underneath: the
                    // capsule the sheet grows out of and shrinks back into is glass, never a blank white one.
                    alpha = if (reducedMotion) grown.value else (grown.value / PAPER_SETTLES).coerceIn(0f, 1f)
                }
                .background(colors.surface)
                .heightIn(max = 640.dp)
                .padding(top = Reach),
        ) {
            Column(
                modifier = Modifier
                    .graphicsLayer {
                        // The words come in once the paper has mostly grown.
                        val words = ((grown.value - 0.35f) / 0.65f).coerceIn(0f, 1f)
                        alpha = words
                        translationY = (1f - words) * 12.dp.toPx()
                    }
                    .verticalScroll(rememberScrollState())
                    .padding(top = ShizukuTokens.Space8, bottom = ShizukuTokens.Space20),
            ) {
                Box(
                    modifier = Modifier
                        .align(Alignment.CenterHorizontally)
                        .padding(bottom = ShizukuTokens.Space8)
                        .size(width = 36.dp, height = 4.dp)
                        .background(colors.edge, RoundedCornerShape(2.dp)),
                )
                Row(
                    modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 12.dp),
                    verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    val display = MaterialTheme.typography.displayLarge.fontFamily
                    Text(text = "雫", fontFamily = display, fontSize = 23.sp, lineHeight = 28.sp, color = colors.ink)
                    Text(text = "shizuku", fontFamily = display, fontSize = 19.sp, lineHeight = 24.sp, color = colors.inkSecondary)
                    Text(
                        text = "私库 · 只你看得见",
                        style = MaterialTheme.typography.labelMedium,
                        color = colors.inkTertiary,
                        modifier = Modifier.padding(bottom = 2.dp),
                    )
                }
                Entry(name = "全部", current = state.selectedCollection == null, onClick = go(onShowAll))
                Entry(name = "回收站", current = false, onClick = go(onOpenTrash))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 20.dp, end = 8.dp, top = 8.dp)
                        .heightIn(min = ShizukuTokens.TouchTarget),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "合集 ${state.collections.size.toString().padStart(2, '0')}",
                        fontFamily = ShizukuDataFont,
                        fontSize = 12.sp,
                        color = colors.inkTertiary,
                        modifier = Modifier.weight(1f),
                    )
                    when {
                        state.collections.isEmpty() && state.collectionsError != null ->
                            TextAction(label = "合集没加载出来，重试", onClick = onRetryCollections)

                        state.collections.isNotEmpty() || !state.collectionsLoading ->
                            NewCollectionChip(
                                onCreate = { name ->
                                    onCreateCollection(name) { created ->
                                        keyboard?.hide()
                                        focusManager.clearFocus(force = true)
                                        onDismiss()
                                        onOpenCollection(created)
                                    }
                                },
                                compact = state.collections.isNotEmpty(),
                                anchor = Alignment.CenterEnd,
                                keepsName = true,
                                busy = state.isMutating,
                            )
                    }
                }
                state.collections.forEach { collection ->
                    Entry(
                        name = collection.name,
                        current = collection.id == state.selectedCollection?.id,
                        count = collection.mediaCount,
                        public = collection.visibility == "public",
                        cover = collection.coverThumbUrl?.let { url -> collection.coverMediaId to url },
                        serverBaseUrl = state.config.serverBaseUrl,
                        onClick = go { onOpenCollection(collection) },
                    )
                }
                Box(
                    modifier = Modifier
                        .padding(horizontal = 20.dp, vertical = 8.dp)
                        .fillMaxWidth()
                        .height(1.dp)
                        .background(colors.separator),
                )
                Entry(name = "公开图墙", current = false, quiet = true, leaving = true, onClick = go(onOpenPublicWall))
                Entry(name = "设置", current = false, quiet = true, onClick = go(onOpenSettings))
                Spacer(modifier = Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
            }
        }
    }
}

/** One line of the table: a name, and for a collection its cover, whether it is public and how many it holds. */
@Composable
private fun Entry(
    name: String,
    current: Boolean,
    onClick: () -> Unit,
    count: Int? = null,
    public: Boolean = false,
    cover: Pair<String?, String>? = null,
    serverBaseUrl: String = "",
    quiet: Boolean = false,
    leaving: Boolean = false,
) {
    val colors = ShizukuTheme.colors
    val isCollection = count != null
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(ShizukuTokens.TouchTarget)
            .semantics { selected = current }
            .clickable(interactionSource = null, indication = pressOnRow(), role = Role.Button, onClick = onClick)
            .drawBehind {
                // The one on show: a 2dp cobalt rule on the left edge.
                if (current) {
                    drawRect(colors.accent, topLeft = Offset(0f, 12.dp.toPx()), size = Size(2.dp.toPx(), size.height - 24.dp.toPx()))
                }
            }
            .padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
    ) {
        if (isCollection) {
            Cover(cover = cover, serverBaseUrl = serverBaseUrl, inColour = current)
        }
        Text(
            text = name,
            style = if (isCollection) {
                MaterialTheme.typography.displayLarge.copy(fontSize = 18.sp, letterSpacing = 0.04.em)
            } else {
                MaterialTheme.typography.bodyLarge
            },
            color = if (quiet) colors.inkSecondary else colors.ink,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = !leaving),
        )
        if (leaving) {
            Icon(imageVector = ShizukuIcons.ArrowUpRight, contentDescription = null, tint = colors.inkSecondary, modifier = Modifier.size(16.dp))
            Spacer(modifier = Modifier.weight(1f))
        }
        if (public) {
            Icon(imageVector = ShizukuIcons.Drop, contentDescription = "已公开", tint = colors.accentInk, modifier = Modifier.size(12.dp))
        }
        if (count != null) {
            Text(
                text = count.toString().padStart(3, '0'),
                fontFamily = ShizukuDataFont,
                fontSize = 13.sp,
                color = colors.inkTertiary,
            )
        }
    }
}

/** A collection's cover, blue and white like every picture not in hand; the one on show is in colour. */
@Composable
private fun Cover(cover: Pair<String?, String>?, serverBaseUrl: String, inColour: Boolean) {
    val colors = ShizukuTheme.colors
    val shape = ShizukuTokens.ShapePrint
    val context = LocalContext.current
    Box(
        modifier = Modifier
            .size(28.dp)
            .clip(shape)
            .background(if (cover == null) colors.mist else colors.cyan),
    ) {
        if (cover != null) {
            val (mediaId, url) = cover
            AsyncImage(
                model = remember(context, serverBaseUrl, mediaId, url) {
                    ImageRequest.Builder(context)
                        .data(ShizukuApiClient.resolveUrl(serverBaseUrl, url))
                        .apply { if (mediaId != null) memoryCacheKey(thumbCacheKey(mediaId, serverBaseUrl)) }
                        .build()
                },
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(28.dp)
                    .cyanotype { if (inColour) 1f else 0f },
            )
        }
    }
}

private val SheetShape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp)

/** Room above the sheet for its top edge to rise into on the spring's give. */
private val Reach = 12.dp

/** How far into growing the paper is fully there; before that the dock's glass shows through it. */
private const val PAPER_SETTLES = 0.3f

/** Pulled down this far, or flung down faster than [PULL_CLOSE_VELOCITY] px/s, the sheet closes. */
private val PullToClose = 96.dp
private const val PULL_CLOSE_VELOCITY = 1200f

/**
 * The dock's capsule at 0, the whole sheet at 1. Past 1, on the spring's give, only the top edge goes on rising into
 * the [reach] above the sheet, easing off before it gets there; the width and the corners stay as they are, so the
 * corners never meet the edges of the screen.
 */
private class GrowingShape(private val grown: Float, private val dock: DockPlace, private val reach: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline = with(density) {
        val capsule = Rect(
            left = dock.start.toPx(),
            top = size.height - dock.bottom.toPx() - DockRowHeight.toPx(),
            right = size.width - dock.end.toPx(),
            bottom = size.height - dock.bottom.toPx(),
        )
        val within = grown.coerceIn(0f, 1f)
        val box = lerp(capsule, Rect(0f, reach, size.width, size.height), within)
        val give = reach * tanh((grown - 1f).coerceAtLeast(0f) * GIVE_STIFFNESS)
        val top = CornerRadius(lerp(DockCorner.toPx(), 20.dp.toPx(), within))
        val bottom = CornerRadius(lerp(DockCorner.toPx(), 0f, within))
        Outline.Generic(Path().apply { addRoundRect(RoundRect(box.copy(top = box.top - give), top, top, bottom, bottom)) })
    }
}

/** How quickly the overshoot of the spring uses up the reach: about all of it at 10% over. */
private const val GIVE_STIFFNESS = 12f
