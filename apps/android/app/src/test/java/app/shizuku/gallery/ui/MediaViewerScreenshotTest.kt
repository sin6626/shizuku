package app.shizuku.gallery.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import app.shizuku.gallery.ui.gallery.CopyImageStatus
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.viewer.VIEWER_PAGER_TEST_TAG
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
class MediaViewerScreenshotTest {
    @get:Rule
    val composeRule = createComposeRule()

    private fun show(
        mediaId: String,
        detailsExpanded: Boolean = false,
        copyImageStatus: CopyImageStatus = CopyImageStatus.Idle,
    ) {
        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = SampleWall.state.copy(viewerMediaId = mediaId),
                    initialViewerDetailsExpanded = detailsExpanded,
                    copyImageStatus = copyImageStatus,
                )
            }
        }
        composeRule.assertTouchTargetsAtLeast44dp()
    }

    @Test
    fun viewer() {
        show("flowers")
        composeRule.onNodeWithContentDescription("返回").assertIsDisplayed()
        composeRule.onNodeWithText("№ 009").assertIsDisplayed()
        composeRule.onNodeWithText("粉色背景的花瓶").assertIsDisplayed()
        composeRule.onNodeWithText("公开").assertIsSelected()
        composeRule.assertTextWhole("转发原图", useUnmergedTree = true)
        composeRule.assertTextWhole("复制图片", useUnmergedTree = true)
        composeRule.onNodeWithContentDescription("复制公开链接").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
    fun viewerNarrow360() {
        show("flowers")
        composeRule.assertTextWhole("转发原图", useUnmergedTree = true)
        composeRule.assertTextWhole("复制图片", useUnmergedTree = true)
        composeRule.onNodeWithContentDescription("复制公开链接").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("详细").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun viewerCopyingImage() {
        show("flowers", copyImageStatus = CopyImageStatus.Copying("flowers"))
        composeRule.assertTextWhole("转发原图", useUnmergedTree = true)
        composeRule.assertTextWhole("复制中…", useUnmergedTree = true)
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun viewerCopiedImage() {
        show("flowers", copyImageStatus = CopyImageStatus.Copied("flowers"))
        composeRule.assertTextWhole("转发原图", useUnmergedTree = true)
        composeRule.assertTextWhole("已复制", useUnmergedTree = true)
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun viewerDetails() {
        show("flowers", detailsExpanded = true)
        composeRule.onNodeWithText("保存修改").assertIsDisplayed()
        composeRule.onNodeWithText("新建合集").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithContentDescription("移入回收站").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun pullingThePictureDownClosesTheViewer() {
        var closed = 0
        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = SampleWall.state.copy(viewerMediaId = "flowers"),
                    onCloseViewer = { closed++ },
                )
            }
        }
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { swipeDown(centerY, centerY + 60f) }
        composeRule.runOnIdle { assertEquals("A short pull must spring back", 0, closed) }
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { swipeDown(centerY, bottom - 1f) }
        composeRule.runOnIdle { assertEquals(1, closed) }
    }

    @Test
    fun doubleTapZoomsInAndTheWordsStepAside() {
        show("flowers")
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { doubleClick() }
        composeRule.onNodeWithText("№ 009").assertDoesNotExist()
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { doubleClick() }
        composeRule.onNodeWithText("№ 009").assertIsDisplayed()
    }

    /** Added on the web: the text in it was never read, and the phone can still do it. */
    @Test
    fun viewerDetailsNotRecognized() {
        val state = SampleWall.state
        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = state.copy(
                        viewerMediaId = "venice",
                        mediaItems = state.mediaItems.map { it.copy(ocrStatus = "pending", ocrText = "") },
                    ),
                    initialViewerDetailsExpanded = true,
                )
            }
        }
        composeRule.onNodeWithText("识别").performScrollTo().assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun viewerZoomedIn() {
        show("flowers")
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { doubleClick(Offset(centerX, height * 0.3f)) }
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun viewerPulledDown() {
        show("venice")
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, 40f)) }
        }
        composeRule.onRoot().captureRoboImage()
    }

    /** Half way between two pictures: the one leaving fades to blue and white, the next develops. */
    @Test
    fun viewerBetweenTwoPictures() {
        show("venice")
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput {
            down(center)
            repeat(8) { moveBy(Offset(-width * 0.055f, 0f)) }
        }
        composeRule.onRoot().captureRoboImage()
    }
}
