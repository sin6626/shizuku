package app.shizuku.gallery.ui

import android.graphics.Color as AndroidColor
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.config.ThemeMode
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.ui.components.ActionButton
import app.shizuku.gallery.ui.components.LineField
import app.shizuku.gallery.ui.components.NameChip
import app.shizuku.gallery.ui.components.ThemeModeSegmentedControl
import app.shizuku.gallery.ui.components.VisibilityToggle
import app.shizuku.gallery.ui.gallery.ConnectionTestState
import app.shizuku.gallery.ui.gallery.CopyImageStatus
import app.shizuku.gallery.ui.gallery.GalleryUiState
import app.shizuku.gallery.ui.gallery.LoadedWall
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.gallery.TrashUiState
import app.shizuku.gallery.ui.gallery.UiFeedback
import app.shizuku.gallery.ui.share.ShareCollectionOption
import app.shizuku.gallery.ui.share.ShareImagePreviewItem
import app.shizuku.gallery.ui.share.ShareIngestSheet
import app.shizuku.gallery.ui.share.ShareIngestUiState
import app.shizuku.gallery.ui.share.ShareOcrBadgeState
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.cyanotype
import app.shizuku.gallery.ui.theme.waterLevel
import app.shizuku.gallery.ui.viewer.VIEWER_PAGER_TEST_TAG
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.fetchImage
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-night-xxhdpi")
class DarkThemeScreenshotTest {
    @get:Rule
    val composeRule = createComposeRule()

    private val shareCollections = SampleWall.collections.map { ShareCollectionOption(id = it.id, name = it.name) }

    private val bareDark = SampleWall.state.copy(
        themeMode = ThemeMode.DARK,
        mediaItems = emptyList(),
        previewBitmaps = emptyMap(),
        loaded = LoadedWall(collectionId = null, query = ""),
    )

    private fun showMain(
        state: GalleryUiState,
        themeMode: ThemeMode = ThemeMode.DARK,
        detailsExpanded: Boolean = false,
        copyImageStatus: CopyImageStatus = CopyImageStatus.Idle,
        clipboardBannerVisible: Boolean = false,
        clipboardIngestState: ShareIngestUiState? = null,
    ) {
        composeRule.setContent {
            ShizukuTheme(themeMode = themeMode) {
                ShizukuMainContent(
                    state = state.copy(themeMode = themeMode),
                    initialViewerDetailsExpanded = detailsExpanded,
                    copyImageStatus = copyImageStatus,
                    clipboardBannerVisible = clipboardBannerVisible,
                    clipboardIngestState = clipboardIngestState,
                )
            }
        }
        composeRule.assertTouchTargetsAtLeast44dp()
    }

    private fun showShare(state: ShareIngestUiState) {
        composeRule.setContent {
            ShizukuTheme(themeMode = ThemeMode.DARK) {
                ShareIngestSheet(
                    state = state,
                    onDismiss = {},
                    onToggleVisibility = {},
                    onToggleCollection = {},
                    onSelectUnorganized = {},
                    onCreateCollection = {},
                    onTagsChange = {},
                    onSourceUrlChange = {},
                    onNoteChange = {},
                    onSubmit = {},
                )
            }
        }
        composeRule.assertTouchTargetsAtLeast44dp()
    }

    private fun received(name: String): ShareImagePreviewItem {
        val bitmap = SampleWall.print(name)
        return ShareImagePreviewItem(
            id = name,
            previewUri = "file:///tmp/$name.heic",
            mimeType = "image/heic",
            width = bitmap.width,
            height = bitmap.height,
            sizeBytes = 1_850_000L,
            previewBitmap = bitmap,
        )
    }

    /** The viewer's light table at night is the mist a step above the wall. */
    private fun assertCanvasPixelIsDarkSlate(expected: Int = 0x0F1318) {
        System.setProperty("robolectric.pixelCopyRenderMode", "hardware")
        composeRule.waitForIdle()
        val screen = composeRule.onRoot().fetchSemanticsNode().fetchImage(RoborazziOptions.RecordOptions())
            ?: error("Unable to capture screen bitmap for dark slate assertion")
        val pixel = screen.getPixel(4, 4)
        val r = AndroidColor.red(pixel)
        val g = AndroidColor.green(pixel)
        val b = AndroidColor.blue(pixel)
        assertTrue(
            "Expected restrained dark slate canvas #${Integer.toHexString(expected)} at (4,4), got rgb($r, $g, $b)",
            abs(r - (expected shr 16 and 0xFF)) <= 6 && abs(g - (expected shr 8 and 0xFF)) <= 6 && abs(b - (expected and 0xFF)) <= 6,
        )
    }

    @Test
    fun darkThemeSpecimen() {
        composeRule.setContent {
            ShizukuTheme(themeMode = ThemeMode.DARK) {
                DarkSpecimen()
            }
        }
        composeRule.assertTouchTargetsAtLeast44dp()
        assertCanvasPixelIsDarkSlate()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkWallFollowsSystemNightMode() {
        // Explicit ThemeMode.SYSTEM under -night qualifier must resolve to restrained dark slate.
        showMain(SampleWall.state, themeMode = ThemeMode.SYSTEM)
        composeRule.onNodeWithText("shizuku").assertIsDisplayed()
        composeRule.onNodeWithText("全部").assertIsDisplayed()
        assertCanvasPixelIsDarkSlate()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkWallWithPicturesOnTheirWay() {
        val state = SampleWall.state
        showMain(
            state.copy(
                pendingUploads = listOf(
                    SampleWall.upload("up_1", UploadQueueStatus.UPLOADING),
                    SampleWall.upload("up_2", UploadQueueStatus.PENDING),
                ),
                previewBitmaps = state.previewBitmaps - listOf("flowers", "fuji") +
                    mapOf("up_1" to SampleWall.print("bouquet"), "up_2" to SampleWall.print("bridge")),
                mediaItems = state.mediaItems.filterNot { it.id in setOf("bouquet", "bridge") },
            ),
        )
        composeRule.onNodeWithText("↑ 2 张在路上").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkWallOfOneCollection() {
        val state = SampleWall.state
        showMain(state.copy(selectedCollection = state.collections.first()))
        composeRule.onNodeWithText("18 张").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkWallSearching() {
        val state = SampleWall.state
        showMain(
            state.copy(
                searchActive = true,
                searchQuery = "花",
                mediaItems = state.mediaItems.filter { "花" in it.title.orEmpty() },
                loaded = LoadedWall(null, "花"),
            ),
        )
        composeRule.onNodeWithText("搜到 2 张").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkWallSelecting() {
        showMain(SampleWall.state.copy(selectedMediaIds = setOf("flowers", "sunflowers")))
        composeRule.onNodeWithText("已选 2 张").assertIsDisplayed()
        composeRule.onNodeWithText("归集").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkWallAfterThrowingPicturesAway() {
        showMain(SampleWall.state.copy(feedback = UiFeedback("已将 3 张图片移入回收站", canUndo = true)))
        composeRule.onNodeWithText("撤销").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkWallNotConnected() {
        showMain(GalleryUiState(configLoaded = true, config = ShizukuConfig()))
        composeRule.onNodeWithText("连接你的图库").assertIsDisplayed()
        assertCanvasPixelIsDarkSlate()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkWallEmpty() {
        showMain(bareDark)
        composeRule.onNodeWithText("还没有图片").assertIsDisplayed()
        assertCanvasPixelIsDarkSlate()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkWallSearchEmpty() {
        showMain(bareDark.copy(searchActive = true, searchQuery = "猫", loaded = LoadedWall(null, "猫")))
        composeRule.onNodeWithText("没有找到「猫」").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkWallCollectionEmpty() {
        val seaside = bareDark.collections[2].copy(mediaCount = 0)
        showMain(
            bareDark.copy(
                collections = bareDark.collections.map { if (it.id == seaside.id) seaside else it },
                selectedCollection = seaside,
                loaded = LoadedWall(seaside.id, ""),
            ),
        )
        composeRule.onNodeWithText("这个合集还没有图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkUploadQueue() {
        val state = SampleWall.state
        showMain(
            state.copy(
                showQueueSheet = true,
                previewBitmaps = state.previewBitmaps +
                    mapOf("up_1" to SampleWall.print("bouquet"), "up_2" to SampleWall.print("gorge")),
                pendingUploads = listOf(
                    SampleWall.upload("up_1", UploadQueueStatus.UPLOADING)
                        .copy(ocrReason = "Waiting for the text optional module to be downloaded. Please wait."),
                    SampleWall.upload("up_2", UploadQueueStatus.FAILED, error = "网络断开，稍后可以重试"),
                ),
            ),
        )
        composeRule.onNodeWithText("还有 2 张在路上").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkCollectBatchSheet() {
        showMain(
            SampleWall.state.copy(
                selectedMediaIds = setOf("flowers", "venice"),
                showBatchCollectionSheet = true,
            ),
        )
        composeRule.onNodeWithText("2 张图片归入").assertIsDisplayed()
        composeRule.onNode(isToggleable() and hasText("花与静物")).performClick()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkTrashAndPurgeConfirm() {
        showMain(
            SampleWall.state.copy(
                showTrash = true,
                trash = TrashUiState(SampleWall.media.take(7), loading = false),
            ),
        )
        composeRule.onNode(isToggleable() and hasContentDescription("山下白雨")).performClick()
        composeRule.onNodeWithText("恢复 1 张").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkTrashPurgeChoiceSheet() {
        showMain(
            SampleWall.state.copy(
                showTrash = true,
                trash = TrashUiState(SampleWall.media.take(7), loading = false),
            ),
        )
        composeRule.onNode(isToggleable() and hasContentDescription("山下白雨")).performClick()
        composeRule.onNodeWithText("彻底删除").performClick()
        composeRule.onNodeWithText("彻底删除 1 张图片？删了找不回来").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkSettings() {
        showMain(
            SampleWall.state.copy(
                showSettings = true,
                connectionTest = ConnectionTestState.Success("连接成功"),
                forwardCacheBytes = 12_800_000L,
                config = SampleWall.state.config.copy(apiToken = "shz_0123456789abcdef0123456789abcdef0123456789"),
            ),
            themeMode = ThemeMode.DARK,
        )
        composeRule.onNodeWithText("外观").assertIsDisplayed()
        composeRule.onNodeWithText("深色").assertIsSelected()
        composeRule.onNodeWithText("测试连接").assertIsDisplayed()
        composeRule.onNodeWithText("回收站").assertIsDisplayed()
        assertCanvasPixelIsDarkSlate()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkViewer() {
        showMain(SampleWall.state.copy(viewerMediaId = "flowers"))
        composeRule.onNodeWithContentDescription("返回").assertIsDisplayed()
        composeRule.onNodeWithText("№ 009").assertIsDisplayed()
        composeRule.onNodeWithText("公开").assertIsSelected()
        composeRule.assertTextWhole("转发图片", useUnmergedTree = true)
        composeRule.assertTextWhole("复制图片", useUnmergedTree = true)
        assertCanvasPixelIsDarkSlate(TABLE_AT_NIGHT)
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-night-xxhdpi")
    fun darkViewerNarrow360() {
        showMain(SampleWall.state.copy(viewerMediaId = "flowers"))
        composeRule.assertTextWhole("转发图片", useUnmergedTree = true)
        composeRule.assertTextWhole("复制图片", useUnmergedTree = true)
        composeRule.onNodeWithContentDescription("原图存到相册").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("详细").assertIsDisplayed()
        assertCanvasPixelIsDarkSlate(TABLE_AT_NIGHT)
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkViewerCopyingImage() {
        showMain(
            SampleWall.state.copy(viewerMediaId = "flowers"),
            copyImageStatus = CopyImageStatus.Copying("flowers"),
        )
        composeRule.assertTextWhole("转发图片", useUnmergedTree = true)
        composeRule.assertTextWhole("复制中…", useUnmergedTree = true)
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkViewerCopiedImage() {
        showMain(
            SampleWall.state.copy(viewerMediaId = "flowers"),
            copyImageStatus = CopyImageStatus.Copied("flowers"),
        )
        composeRule.assertTextWhole("转发图片", useUnmergedTree = true)
        composeRule.assertTextWhole("已复制", useUnmergedTree = true)
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkViewerDetails() {
        showMain(SampleWall.state.copy(viewerMediaId = "flowers"), detailsExpanded = true)
        composeRule.onNodeWithText("保存修改").assertIsDisplayed()
        composeRule.onNodeWithText("新建合集").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithContentDescription("移入回收站").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkViewerBetweenTwoPictures() {
        showMain(SampleWall.state.copy(viewerMediaId = "venice"))
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput {
            down(center)
            repeat(8) { moveBy(Offset(-width * 0.055f, 0f)) }
        }
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkShareSheetOnePicture() {
        showShare(
            ShareIngestUiState(
                images = listOf(received("flowers")),
                ocrBadge = ShareOcrBadgeState.Recognized(charCount = 38),
                collections = shareCollections,
                selectedCollectionIds = setOf("c1"),
                tagsDraft = "静物 花",
                sourceUrlDraft = "https://gallery.example.com/post/42",
            ),
        )
        composeRule.onNodeWithText("收到 1 张图片").assertIsDisplayed()
        composeRule.onNodeWithText("存入 Shizuku").assertIsDisplayed()
        composeRule.onNodeWithText("公开").assertIsOff()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkShareSheetOneWidePicture() {
        showShare(
            ShareIngestUiState(
                images = listOf(
                    received("venice").copy(mimeType = "image/png", width = 1920, height = 1080, sizeBytes = 94_003L),
                ),
                ocrBadge = ShareOcrBadgeState.Recognized(charCount = 85),
                collections = shareCollections,
                sourceUrlDraft = "https://example.com/qa-v012-share",
            ),
        )
        composeRule.assertTextWhole("1920 × 1080")
        composeRule.assertTextWhole("PNG · 91.8 KB")
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkViewerZoomedIn() {
        showMain(SampleWall.state.copy(viewerMediaId = "flowers"))
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { doubleClick(Offset(centerX, height * 0.3f)) }
        composeRule.onRoot().captureRoboImage()
    }

    /** Scheme C: pasting sits beside the plus, both one tap away. */
    @Test
    fun darkClipboardDock() {
        showMain(SampleWall.state)
        composeRule.onNodeWithContentDescription("粘贴图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-night-xxhdpi")
    fun darkClipboardDockNarrow() {
        showMain(SampleWall.state)
        composeRule.onNodeWithContentDescription("粘贴图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    /** Back on the wall after copying a picture somewhere else: the dock has grown a row. */
    @Test
    fun darkClipboardBanner() {
        showMain(SampleWall.state, clipboardBannerVisible = true)
        composeRule.onNodeWithText("刚复制的图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-night-xxhdpi")
    fun darkClipboardBannerNarrow() {
        showMain(SampleWall.state, clipboardBannerVisible = true)
        composeRule.onNodeWithText("刚复制的图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkClipboardPasteSheet() {
        showMain(SampleWall.state, clipboardIngestState = SampleWall.pasted)
        composeRule.onNodeWithText("收到 1 张图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-night-xxhdpi")
    fun darkClipboardPasteSheetNarrow() {
        showMain(SampleWall.state, clipboardIngestState = SampleWall.pasted)
        composeRule.onNodeWithText("存入 Shizuku").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkContentsEndTheCollectionsInAPlus() {
        showMain(SampleWall.state.copy(collections = SampleWall.collections.take(1)))
        composeRule.onNode(hasClickAction() and hasText("全部")).performClick()
        composeRule.onNodeWithContentDescription("新建合集").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun darkShareSheetSeveralPicturesPublic() {
        showShare(
            ShareIngestUiState(
                images = listOf("venice", "spiraea", "apples", "bridge").map(::received),
                ocrBadge = ShareOcrBadgeState.Scanning,
                visibility = MediaVisibility.PUBLIC,
                collections = shareCollections,
            ),
        )
        composeRule.onNodeWithText("收到 4 张图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }
}

@Composable
private fun DarkSpecimen() {
    val colors = ShizukuTheme.colors
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.wall)
            .padding(ShizukuTokens.Space20),
        verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space16),
    ) {
        Text(text = "静夜蓝晒", style = MaterialTheme.typography.displayLarge)

        Row(horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.WallGap)) {
            val states = listOf(
                Modifier.cyanotype { 0f },
                Modifier.cyanotype { 0.5f },
                Modifier.waterLevel { 0.5f },
                Modifier,
            )
            states.forEach { look ->
                Image(
                    bitmap = SampleWall.print("flowers"),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .weight(1f)
                        .aspectRatio(900f / 1208f)
                        .clip(ShizukuTokens.ShapePrint)
                        .then(look),
                )
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.WallGap)) {
            listOf(
                colors.surface,
                colors.fill,
                colors.ice,
                colors.edge,
                colors.accent,
                colors.accentInk,
                colors.cyan,
                colors.danger,
            ).forEach { color ->
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(36.dp)
                        .clip(ShizukuTokens.ShapePrint)
                        .background(color),
                )
            }
        }

        Column {
            with(MaterialTheme.typography) {
                Text(text = "图的标题 Title 22", style = headlineSmall)
                Text(text = "正文 1200 × 1560 · WebP", style = bodyMedium, color = colors.inkSecondary)
                Text(text = "计数 18 / 42", style = labelMedium, color = colors.inkTertiary)
            }
        }

        ThemeModeSegmentedControl(selected = ThemeMode.DARK, onSelect = {})

        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            with(ShizukuIcons) {
                listOf(Search, Plus, Settings, Link, Info, FolderPlus, Eye, Lock, Trash, Drop).forEach { icon ->
                    Icon(imageVector = icon, contentDescription = null, tint = colors.ink)
                }
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8)) {
            NameChip(name = "浮世绘", selected = true, onClick = {})
            NameChip(name = "海边", selected = false, onClick = {})
        }
        Row {
            VisibilityToggle(isPublic = true, onToggle = {}, modifier = Modifier.weight(1f))
            VisibilityToggle(isPublic = false, onToggle = {}, modifier = Modifier.weight(1f))
        }
        LineField(label = "标签", value = "静物 花", onValueChange = {})
        Row(horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8)) {
            ActionButton(label = "测试连接", primary = false, onClick = {}, modifier = Modifier.weight(1f))
            ActionButton(label = "保存", onClick = {}, modifier = Modifier.weight(1f))
        }
    }
}

private const val TABLE_AT_NIGHT = 0x141920
