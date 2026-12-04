package app.shizuku.gallery.ui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.ui.gallery.GalleryUiState
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.theme.ShizukuTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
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

    private fun show(state: GalleryUiState) {
        composeRule.setContent { ShizukuTheme { ShizukuMainContent(state = state) } }
        composeRule.assertTouchTargetsAtLeast44dp()
    }

    @Test
    fun wall() {
        show(SampleWall.state)
        composeRule.onNodeWithText("Shizuku").assertIsDisplayed()
        composeRule.onNodeWithText("全部").assertIsSelected()
        composeRule.onNodeWithText("浮世绘", substring = true).assertIsDisplayed()
        composeRule.onNodeWithContentDescription("搜索").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("收图").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("设置").assertIsDisplayed()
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
        composeRule.onNodeWithText("2 张待同步").assertIsDisplayed()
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
            ),
        )
        composeRule.onNodeWithText("花").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun wallNotConnected() {
        show(GalleryUiState(configLoaded = true, config = ShizukuConfig()))
        composeRule.onNodeWithText("连接你的图库").assertIsDisplayed()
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
                    SampleWall.upload("up_1", UploadQueueStatus.UPLOADING),
                    SampleWall.upload("up_2", UploadQueueStatus.FAILED, error = "网络断开，稍后可以重试"),
                ),
            ),
        )
        composeRule.onNodeWithText("还有 2 张在路上").assertIsDisplayed()
        composeRule.onNodeWithText("全部重试").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun settings() {
        show(SampleWall.state.copy(showSettings = true))
        composeRule.onNodeWithText("测试连接").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    /** Closing the viewer scrolls the wall to this index, so it has to count what stands before the pictures. */
    @Test
    fun wallIndexCountsTheOpeningAndTheUploads() {
        val state = SampleWall.state
        assertEquals(1 + 2, state.wallIndexOf("fuji"))
        assertEquals(-1, state.wallIndexOf("gone"))
        val uploading = state.copy(pendingUploads = listOf(SampleWall.upload("up_1", UploadQueueStatus.PENDING)))
        assertEquals(1 + 1 + 2, uploading.wallIndexOf("fuji"))
        assertEquals(1 + 2, uploading.copy(selectedCollection = state.collections.first()).wallIndexOf("fuji"))
    }

    @Test
    fun collectionNamesInTheDockSwitchTheWall() {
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
        composeRule.onNodeWithText("浮世绘", substring = true).performClick()
        composeRule.onNodeWithText("全部").performClick()
        assertEquals(listOf("浮世绘", "全部"), opened)
    }
}
