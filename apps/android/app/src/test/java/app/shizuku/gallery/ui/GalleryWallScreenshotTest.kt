package app.shizuku.gallery.ui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.ui.gallery.ConnectionTestState
import app.shizuku.gallery.ui.gallery.GalleryUiState
import app.shizuku.gallery.ui.gallery.LoadedWall
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.gallery.TrashUiState
import app.shizuku.gallery.ui.gallery.UiFeedback
import app.shizuku.gallery.ui.gallery.WallNotice
import app.shizuku.gallery.ui.share.ShareIngestUiState
import app.shizuku.gallery.ui.theme.ShizukuTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class GalleryWallScreenshotTest {
    @get:Rule
    val composeRule = createComposeRule()

    private fun show(
        state: GalleryUiState,
        clipboardBannerVisible: Boolean = false,
        clipboardIngestState: ShareIngestUiState? = null,
    ) {
        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = state,
                    clipboardBannerVisible = clipboardBannerVisible,
                    clipboardIngestState = clipboardIngestState,
                )
            }
        }
        composeRule.assertTouchTargetsAtLeast44dp()
    }

    @Test
    fun wall() {
        show(SampleWall.state)
        composeRule.onNodeWithText("shizuku").assertIsDisplayed()
        composeRule.onNodeWithText("全部").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("搜索").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("粘贴图片").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("收图").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    /** One picture uploading, one queued, and two on the wall whose files have not arrived yet. */
    @Test
    fun wallWithPicturesOnTheirWay() {
        val state = SampleWall.state
        show(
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
        composeRule.onNodeWithText("上传中").assertIsDisplayed()
        composeRule.onNodeWithText("待同步").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun wallSelecting() {
        show(SampleWall.state.copy(selectedMediaIds = setOf("flowers", "sunflowers")))
        composeRule.onNodeWithText("已选 2 张").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("粉色背景的花瓶").assertIsSelected()
        composeRule.onNodeWithText("归集").assertIsDisplayed()
        composeRule.onNodeWithText("全选").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun wallOfOneCollection() {
        val state = SampleWall.state
        show(state.copy(selectedCollection = state.collections.first()))
        composeRule.onNodeWithText("18 张").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun wallSearching() {
        val state = SampleWall.state
        show(
            state.copy(
                searchActive = true,
                searchQuery = "花",
                mediaItems = state.mediaItems.filter { "花" in it.title.orEmpty() },
                loaded = LoadedWall(null, "花"),
            ),
        )
        composeRule.onNodeWithText("花").assertIsDisplayed()
        composeRule.onNodeWithText("搜到 2 张").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun wallNotConnected() {
        show(GalleryUiState(configLoaded = true, config = ShizukuConfig()))
        composeRule.onNodeWithText("连接你的图库").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    private val bare = SampleWall.state.copy(
        mediaItems = emptyList(),
        previewBitmaps = emptyMap(),
        loaded = LoadedWall(collectionId = null, query = ""),
    )

    @Test
    fun wallEmpty() {
        show(bare)
        composeRule.onNodeWithText("还没有图片").assertIsDisplayed()
        composeRule.onNodeWithText("选择图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun wallSearchEmpty() {
        show(bare.copy(searchActive = true, searchQuery = "猫", loaded = LoadedWall(null, "猫")))
        composeRule.onNodeWithText("没有找到「猫」").assertIsDisplayed()
        composeRule.onNodeWithText("清空搜索").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun wallCollectionEmpty() {
        val seaside = bare.collections[2].copy(mediaCount = 0)
        show(
            bare.copy(
                collections = bare.collections.map { if (it.id == seaside.id) seaside else it },
                selectedCollection = seaside,
                loaded = LoadedWall(seaside.id, ""),
            ),
        )
        composeRule.onNodeWithText("这个合集还没有图片").assertIsDisplayed()
        composeRule.onNodeWithText("选择图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun wallFailedToLoad() {
        show(bare.copy(loaded = null, loadError = "连不上服务端，检查网络后重试"))
        composeRule.onNodeWithText("重试").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    /** "Nothing here" may only be said about a wall that has finished loading. */
    @Test
    fun wallNoticeNeverSpeaksForAWallStillOnItsWay() {
        assertEquals(WallNotice.EmptyGallery, bare.wallNotice)
        assertNull("First load", bare.copy(loaded = null).wallNotice)
        assertNull("Typing a word not searched yet", bare.copy(searchQuery = "猫").wallNotice)
        assertEquals(
            "Typing on keeps the last answer",
            WallNotice.NoMatch("猫"),
            bare.copy(searchQuery = "猫咪", loaded = LoadedWall(null, "猫")).wallNotice,
        )
        assertNull("Search just closed", bare.copy(loaded = LoadedWall(null, "猫")).wallNotice)
        assertNull("Another collection", bare.copy(selectedCollection = bare.collections.first()).wallNotice)
        assertNull("More pages behind the deleted ones", bare.copy(nextCursor = "next").wallNotice)
    }

    @Test
    fun uploadQueueEmpty() {
        show(SampleWall.state.copy(showQueueSheet = true))
        composeRule.onNodeWithText("所有图片都已收好").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun uploadQueue() {
        val state = SampleWall.state
        show(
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
        composeRule.onNodeWithText("全部重试").assertIsDisplayed()
        composeRule.onNodeWithText("识别组件还在下载，稍后再试").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun wallWithEverythingSelected() {
        val state = SampleWall.state
        show(state.copy(selectedMediaIds = state.mediaItems.map { it.id }.toSet()))
        composeRule.onNodeWithText("取消全选").assertIsDisplayed()
    }

    /** Seven public pictures out of nine: the two private ones are the news. */
    @Test
    fun wallMostlyPublicWithoutCollections() {
        val state = SampleWall.state
        show(
            state.copy(
                collections = emptyList(),
                mediaItems = state.mediaItems.mapIndexed { index, media ->
                    media.copy(visibility = if (index in setOf(1, 4)) "private" else "public")
                },
            ),
        )
        composeRule.onNodeWithContentDescription("已公开").assertDoesNotExist()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun wallAfterThrowingPicturesAway() {
        show(SampleWall.state.copy(feedback = UiFeedback("已将 3 张图片移入回收站", canUndo = true)))
        composeRule.onNodeWithText("撤销").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun collectWithoutAnyCollection() {
        show(
            SampleWall.state.copy(
                collections = emptyList(),
                selectedMediaIds = setOf("flowers"),
                showBatchCollectionSheet = true,
            ),
        )
        composeRule.onNodeWithText("新建合集").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun trash() {
        show(SampleWall.state.copy(showTrash = true, trash = TrashUiState(SampleWall.media.take(7), loading = false)))
        composeRule.onNode(isToggleable() and hasContentDescription("山下白雨")).performClick()
        composeRule.onNodeWithText("恢复 1 张").assertIsDisplayed()
        composeRule.onNodeWithText("彻底删除").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
        composeRule.onNodeWithText("彻底删除").performClick()
        composeRule.onNodeWithText("彻底删除 1 张图片？删了找不回来").assertIsDisplayed()
    }

    @Test
    fun trashEmpty() {
        show(SampleWall.state.copy(showTrash = true, trash = TrashUiState(loading = false)))
        composeRule.onNodeWithText("回收站是空的").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun settings() {
        show(
            SampleWall.state.copy(
                showSettings = true,
                connectionTest = ConnectionTestState.Success("连接成功"),
                forwardCacheBytes = 12_800_000L,
                config = SampleWall.state.config.copy(apiToken = "shz_0123456789abcdef0123456789abcdef0123456789"),
            ),
        )
        composeRule.onNodeWithText("测试连接").assertIsDisplayed()
        composeRule.onNodeWithText("外观").assertIsDisplayed()
        composeRule.onNodeWithText("跟随系统").assertIsSelected()
        composeRule.onNodeWithText("浅色").assertIsDisplayed()
        composeRule.onNodeWithText("深色").assertIsDisplayed()
        composeRule.onNodeWithText("上传队列").assertIsDisplayed()
        composeRule.onNodeWithText("回收站").assertIsDisplayed()
        composeRule.onNodeWithText("12.2 MB").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    /** Closing the viewer scrolls the wall to this index, so it has to count what stands before the pictures. */
    @Test
    fun wallIndexCountsTheOpeningTheUploadsAndTheDayHeading() {
        val state = SampleWall.state
        assertEquals(1 + 1 + 2, state.wallIndexOf("fuji"))
        assertEquals(-1, state.wallIndexOf("gone"))
        val uploading = state.copy(pendingUploads = listOf(SampleWall.upload("up_1", UploadQueueStatus.PENDING)))
        assertEquals(1 + 1 + 1 + 2, uploading.wallIndexOf("fuji"))
        assertEquals(1 + 1 + 2, uploading.copy(selectedCollection = state.collections.first()).wallIndexOf("fuji"))
    }

    /** Scheme C: pasting sits beside the plus, both one tap away. */
    @Test
    fun clipboardDock() {
        show(SampleWall.state)
        composeRule.onNodeWithContentDescription("粘贴图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
    fun clipboardDockNarrow() {
        show(SampleWall.state)
        composeRule.onNodeWithContentDescription("粘贴图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    /** Back on the wall after copying a picture somewhere else: the dock has grown a row. */
    @Test
    fun clipboardBanner() {
        show(SampleWall.state, clipboardBannerVisible = true)
        composeRule.onNodeWithText("刚复制的图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
    fun clipboardBannerNarrow() {
        show(SampleWall.state, clipboardBannerVisible = true)
        composeRule.onNodeWithText("刚复制的图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun clipboardPasteSheet() {
        show(SampleWall.state, clipboardIngestState = SampleWall.pasted)
        composeRule.onNodeWithText("收到 1 张图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
    fun clipboardPasteSheetNarrow() {
        show(SampleWall.state, clipboardIngestState = SampleWall.pasted)
        composeRule.onNodeWithText("存入 Shizuku").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun collectionsInTheContentsSwitchTheWall() {
        val opened = mutableListOf<String>()
        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = SampleWall.state.copy(selectedCollection = SampleWall.collections.first()),
                    onOpenCollection = { opened.add(it.name) },
                    onClearCollectionFilter = { opened.add("全部") },
                )
            }
        }
        val place = composeRule.onNode(hasClickAction() and hasText("花与静物"))
        place.performClick()
        composeRule.onNode(hasClickAction() and hasText("浮世绘")).performClick()
        composeRule.waitForIdle()
        place.performClick()
        composeRule.onNode(hasClickAction() and hasText("全部")).performClick()
        assertEquals(listOf("浮世绘", "全部"), opened)
    }
}
