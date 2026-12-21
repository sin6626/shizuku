package app.shizuku.gallery.ui.viewer

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.components.ChoiceSheet
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.gallery.CopyImageStatus
import app.shizuku.gallery.ui.gallery.dropNo
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch

internal const val VIEWER_PAGER_TEST_TAG = "shizuku_viewer_pager"

private enum class ViewerSlot { Stage, Panel }

/** Opens on [initialMediaId]; after that the pager leads and reports through [onPageChanged]. */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun MediaViewerScreen(
    items: List<AdminMediaDto>,
    initialMediaId: String,
    /** The list's count on the server, for drop numbers; the loaded count until it is known. */
    total: Int = items.size,
    collections: List<AdminCollectionDto>,
    serverBaseUrl: String,
    previewBitmaps: Map<String, ImageBitmap>,
    isMutating: Boolean,
    isForwarding: Boolean,
    isSavingToAlbum: Boolean = false,
    copyImageStatus: CopyImageStatus = CopyImageStatus.Idle,
    isRecognizing: Boolean,
    predictiveBackProgress: () -> Float,
    reducedMotion: Boolean,
    sharedTransitionScope: SharedTransitionScope,
    animatedVisibilityScope: AnimatedVisibilityScope,
    initialDetailsExpanded: Boolean = false,
    onPageChanged: (String) -> Unit,
    onClose: () -> Unit,
    onForwardShare: (AdminMediaDto) -> Unit,
    onCopyImage: (AdminMediaDto) -> Unit = {},
    onSaveToAlbum: (AdminMediaDto) -> Unit = {},
    onCopyPublicLink: (AdminMediaDto) -> Unit,
    onToggleVisibility: (AdminMediaDto) -> Unit,
    onRecognizeText: (AdminMediaDto) -> Unit,
    onCreateCollection: (name: String, onCreated: (AdminCollectionDto) -> Unit) -> Unit,
    onSaveMetadata: (
        mediaId: String,
        title: String,
        tagsDraft: String,
        note: String,
        collectionIds: List<String>,
        onSaved: () -> Unit,
    ) -> Unit,
    onTrash: (AdminMediaDto) -> Unit,
) {
    if (items.isEmpty()) {
        LaunchedEffect(Unit) { onClose() }
        return
    }

    val pageCount by rememberUpdatedState(items.size)
    val initialPage = items.indexOfFirst { it.id == initialMediaId }
    // Deliberately not rememberPagerState: that one is saved, and would reopen on the page looked at last time.
    val pagerState = remember { PagerState(currentPage = initialPage.coerceAtLeast(0)) { pageCount } }
    val isOpen = animatedVisibilityScope.transition.targetState == EnterExitState.Visible
    val dragY = remember { Animatable(0f) }
    LaunchedEffect(isOpen) {
        // Tapped again while the last picture was still on its way back to the wall.
        if (isOpen) {
            dragY.snapTo(0f)
            if (initialPage >= 0 && initialPage != pagerState.currentPage) {
                pagerState.scrollToPage(initialPage)
            }
        }
    }

    // Follows the picture, not the page number: others may arrive in front of it or leave at any time.
    var currentId by remember { mutableStateOf(initialMediaId) }
    val reportPage by rememberUpdatedState(onPageChanged)
    LaunchedEffect(pagerState) {
        snapshotFlow {
            pagerState.layoutInfo.visiblePagesInfo.firstOrNull { it.index == pagerState.currentPage }?.key as String?
        }.filterNotNull().collect { mediaId ->
            currentId = mediaId
            reportPage(mediaId)
        }
    }
    val currentIndex = items.indexOfFirst { it.id == currentId }
        .let { if (it >= 0) it else pagerState.currentPage.coerceIn(items.indices) }
    val currentMedia = items[currentIndex]

    var detailsExpanded by rememberSaveable { mutableStateOf(initialDetailsExpanded) }
    // Null until something is written, so fresh details from the server never overwrite the user's words.
    var draft by rememberSaveable(currentMedia.id) { mutableStateOf<MediaDraft?>(null) }
    val written = MediaDraft(currentMedia)
    val isDirty = draft != null && draft != written
    var afterDraft by remember { mutableStateOf<(() -> Unit)?>(null) }
    val whenDraftIsSettled: (() -> Unit) -> Unit = { next ->
        if (isDirty) {
            afterDraft = next
        } else {
            next()
        }
    }
    val save: (MediaDraft, () -> Unit) -> Unit = { words, next ->
        onSaveMetadata(currentMedia.id, words.title, words.tags, words.note, words.collectionIds) {
            draft = null
            next()
        }
    }
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    // The keyboard leaves with the fields it writes into, never after them.
    val putKeyboardAway = {
        focusManager.clearFocus(force = true)
        keyboard?.hide()
    }
    val closeDetails = {
        putKeyboardAway()
        detailsExpanded = false
    }
    val close = {
        putKeyboardAway()
        onClose()
    }
    val collapse = { whenDraftIsSettled(closeDetails) }
    BackHandler(enabled = detailsExpanded) { collapse() }

    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val dismissThresholdPx = with(density) { VIEWER_DISMISS_THRESHOLD_DP.dp.toPx() }
    var zoomed by remember { mutableStateOf(false) }
    val backProgress by rememberUpdatedState(predictiveBackProgress)
    val progress = {
        maxOf(computeViewerDragProgress(dragY.value, dismissThresholdPx), backProgress().coerceIn(0f, 1f))
    }
    val isPulled by remember(dismissThresholdPx) { derivedStateOf { progress() > 0f } }
    // The words come once the picture is well on its way and go first, so they never stand on top of the dock's.
    val flightMs = ShizukuTokens.motion(ShizukuTokens.MOTION_FULLSCREEN_MS, reducedMotion)
    val arrived = animatedVisibilityScope.transition.animateFloat(
        transitionSpec = {
            if (targetState == EnterExitState.Visible) {
                tween(flightMs / 2, delayMillis = flightMs / 3)
            } else {
                tween(flightMs / 5)
            }
        },
        label = "words",
    ) { if (it == EnterExitState.Visible) 1f else 0f }
    val colors = ShizukuTheme.colors
    // The light table the picture stands on; the words below are paper.
    val tableColor = colors.mist
    val chrome = Modifier.graphicsLayer { alpha = arrived.value * computeViewerChromeAlpha(progress()) }
    // Looking closely, the words step aside and the picture may use the whole screen.
    val wordsShown = animateFloatAsState(
        targetValue = if (zoomed) 0f else 1f,
        animationSpec = tween(ShizukuTokens.MOTION_REDUCED_MS),
        label = "wordsShown",
    )

    // Written while laying out, read by the pictures while they lay out: never a recomposition per frame, and the
    // height they stand above is the one the panel has on screen, not the one it is growing towards.
    val panelRoom = remember { mutableFloatStateOf(0f) }
    val stage: @Composable () -> Unit = {
        Box(modifier = Modifier.fillMaxSize().clipToBounds()) {
            Box(modifier = Modifier.fillMaxSize()) {
            HorizontalPager(
                state = pagerState,
                modifier = Modifier
                    .fillMaxSize()
                    .testTag(VIEWER_PAGER_TEST_TAG),
                pageSpacing = ShizukuTokens.WallGap,
                beyondViewportPageCount = 1,
                // Unsaved words belong to this picture.
                userScrollEnabled = !isDirty,
                key = { index -> items[index].id },
            ) { pageIndex ->
                val pageMedia = items[pageIndex]
                val isCurrentPage = pageIndex == pagerState.currentPage
                ViewerPage(
                    media = pageMedia,
                    serverBaseUrl = serverBaseUrl,
                    previewBitmap = previewBitmaps[pageMedia.id],
                    isCurrentPage = isCurrentPage,
                    isPulled = isCurrentPage && isPulled,
                    panelHeight = { panelRoom.floatValue },
                    distance = {
                        (pageIndex - pagerState.currentPage - pagerState.currentPageOffsetFraction).coerceIn(-1f, 1f)
                    },
                    pulled = { if (isCurrentPage) dragY.value else 0f },
                    pullScale = { if (isCurrentPage) computeViewerPullScale(progress()) else 1f },
                    reducedMotion = reducedMotion,
                    sharedTransitionScope = sharedTransitionScope,
                    animatedVisibilityScope = animatedVisibilityScope,
                    onZoomedChange = { zoomed = it },
                    onPullDragDelta = { deltaY ->
                        scope.launch { dragY.snapTo((dragY.value + deltaY).coerceAtLeast(0f)) }
                    },
                    onPullDragEnd = { velocityY ->
                        val letGo = shouldDismissViewerPull(
                            dragOffsetPx = dragY.value,
                            velocityPxPerSec = velocityY,
                            dismissThresholdPx = dismissThresholdPx,
                        )
                        if (letGo && !isDirty) {
                            close()
                        } else {
                            if (letGo) {
                                whenDraftIsSettled(close)
                            }
                            scope.launch {
                                dragY.animateTo(
                                    targetValue = 0f,
                                    animationSpec = tween(
                                        ShizukuTokens.motion(ShizukuTokens.MOTION_MENU_MS, reducedMotion),
                                        easing = ShizukuTokens.ContinuityEasing,
                                    ),
                                )
                            }
                        }
                    },
                )
            }

            }

            androidx.compose.animation.AnimatedVisibility(
                visible = !zoomed,
                enter = fadeIn(tween(ShizukuTokens.MOTION_REDUCED_MS)),
                exit = fadeOut(tween(ShizukuTokens.MOTION_REDUCED_MS)),
            ) {
                // At rest the print stands clear of these drops, so what they lie on is the bare table.
                ViewerChrome(
                    number = "№ ${dropNo(total - currentIndex)}",
                    isPublic = currentMedia.visibility == "public",
                    visibilityEnabled = !isMutating,
                    onBack = { whenDraftIsSettled(close) },
                    onToggleVisibility = { onToggleVisibility(currentMedia) },
                    modifier = chrome,
                )
            }
        }
    }

    val panel: @Composable () -> Unit = {
        ViewerDetailPanel(
            strip = {
                FilmStrip(
                    items = items,
                    current = currentIndex,
                    serverBaseUrl = serverBaseUrl,
                    previewBitmaps = previewBitmaps,
                    onPick = { index -> whenDraftIsSettled { scope.launch { pagerState.animateScrollToPage(index) } } },
                )
            },
            media = currentMedia,
            draft = draft ?: written,
            isDirty = isDirty,
            collections = collections,
            expanded = detailsExpanded,
            isMutating = isMutating,
            isForwarding = isForwarding,
            isSavingToAlbum = isSavingToAlbum,
            isCopyingImage = (copyImageStatus as? CopyImageStatus.Copying)?.mediaId == currentMedia.id,
            isImageCopied = (copyImageStatus as? CopyImageStatus.Copied)?.mediaId == currentMedia.id,
            isRecognizing = isRecognizing,
            reducedMotion = reducedMotion,
            onDraftChange = { draft = it },
            onSetExpanded = { expand ->
                if (expand) {
                    detailsExpanded = true
                } else {
                    collapse()
                }
            },
            onForwardShare = { onForwardShare(currentMedia) },
            onCopyImage = { onCopyImage(currentMedia) },
            onSaveToAlbum = { onSaveToAlbum(currentMedia) },
            onCopyPublicLink = { onCopyPublicLink(currentMedia) },
            onRecognizeText = { onRecognizeText(currentMedia) },
            onCreateCollection = onCreateCollection,
            onSave = {
                putKeyboardAway()
                save(draft ?: written, closeDetails)
            },
            onTrash = { onTrash(currentMedia) },
            modifier = chrome.graphicsLayer { alpha = wordsShown.value },
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .drawBehind { drawRect(tableColor, alpha = computeViewerBackdropAlpha(progress())) },
    ) {
        // Below the status bar, whatever the keyboard does: the panel can grow up to there and no further.
        SubcomposeLayout(modifier = Modifier.fillMaxSize().statusBarsPadding()) { constraints ->
            val width = constraints.maxWidth
            val height = constraints.maxHeight
            // The panel is measured first, so the picture rests above it in the very same frame.
            val words = subcompose(ViewerSlot.Panel, panel)
                .map { it.measure(Constraints(maxWidth = width, maxHeight = height)) }
            panelRoom.floatValue = (words.maxOfOrNull { it.height } ?: 0).toFloat()
            val pictures = subcompose(ViewerSlot.Stage, stage)
                .map { it.measure(Constraints.fixed(width, height)) }
            layout(width, height) {
                pictures.forEach { it.place(0, 0) }
                // Zoomed in, the words sink under the picture while they fade, and are gone once faded.
                if (wordsShown.value > 0f) {
                    words.forEach { it.place(0, height - it.height, zIndex = if (zoomed) -1f else 1f) }
                }
            }
        }

        afterDraft?.let { next ->
            ChoiceSheet(
                title = "修改还没保存",
                secondary = "不保存",
                onSecondary = {
                    draft = null
                    next()
                },
                primary = "保存",
                onPrimary = { draft?.let { save(it, next) } },
                onClosed = { afterDraft = null },
            )
        }
    }
}
