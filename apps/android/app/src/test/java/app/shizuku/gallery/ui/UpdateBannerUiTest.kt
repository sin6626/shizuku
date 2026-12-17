package app.shizuku.gallery.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.config.ThemeMode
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

/** "有新版本" is the same row the dock grows for a copied picture, and gives way to it. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class UpdateBannerUiTest {
    @get:Rule
    val composeRule = createComposeRule()

    private var state by mutableStateOf(SampleWall.state)
    private var version by mutableStateOf<String?>("0.1.5")
    private var pasteBanner by mutableStateOf(false)
    private val calls = mutableListOf<String>()

    private fun show(themeMode: ThemeMode = ThemeMode.LIGHT) {
        composeRule.setContent {
            ShizukuTheme(themeMode = themeMode) {
                ShizukuMainContent(
                    state = state,
                    clipboardBannerVisible = pasteBanner,
                    onDismissPasteBanner = { pasteBanner = false },
                    updateVersion = version,
                    onDownloadUpdate = {
                        calls += "download"
                        version = null
                    },
                    onDismissUpdate = {
                        calls += "dismiss"
                        version = null
                    },
                )
            }
        }
        composeRule.waitForIdle()
    }

    private fun set(change: () -> Unit) {
        composeRule.runOnIdle(change)
        composeRule.waitForIdle()
    }

    private fun banner() = composeRule.onNodeWithText("有新版本 0.1.5")

    private fun control(label: String) = composeRule.onNodeWithContentDescription(label)

    private fun tab(name: String) = composeRule.onNode(isSelectable() and hasText(name))

    private fun SemanticsNodeInteraction.bounds(): Rect = fetchSemanticsNode().boundsInRoot

    private fun SemanticsNodeInteraction.assertWholeAndInReach(): SemanticsNodeInteraction {
        assertIsDisplayed().assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        val node = fetchSemanticsNode()
        assertEquals("Part of it is out of sight", node.size.width.toFloat(), node.boundsInRoot.width, 1f)
        return this
    }

    private fun px(dp: Int): Float = dp * composeRule.density.density

    private val dockControls = listOf("搜索", "粘贴图片", "收图")

    @Test
    fun theRowGrowsOutOfTheTopOfTheDockAndNothingInTheDockMoves() {
        version = null
        show()
        banner().assertDoesNotExist()
        val before = dockControls.map { control(it).bounds() } + tab("全部").bounds()

        set { version = "0.1.5" }
        assertEquals(before, dockControls.map { control(it).bounds() } + tab("全部").bounds())
        val row = banner().assertIsDisplayed().assertHeightIsAtLeast(48.dp).bounds()
        val close = control("关闭更新提示").assertWholeAndInReach().bounds()
        assertEquals("The cross stands over the plus", control("收图").bounds().center.x, close.center.x, 1f)
        assertEquals("One 56dp row above the dock's own", tab("全部").bounds().center.y - px(56), row.center.y, 1f)
        composeRule.assertTouchTargetsAtLeast44dp()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun theRowDownloadsAnywhereButItsCrossWhichOnlyLetsItGo() {
        show()
        banner().performClick()
        assertEquals(listOf("download"), calls)
        banner().assertDoesNotExist()

        set { version = "0.1.5" }
        control("关闭更新提示").performClick()
        assertEquals(listOf("download", "dismiss"), calls)
        banner().assertDoesNotExist()
    }

    @Test
    fun aCopiedPictureTakesTheRowAndTheReleaseWaitsForIt() {
        pasteBanner = true
        show()
        composeRule.onNodeWithText("刚复制的图片").assertIsDisplayed()
        banner().assertDoesNotExist()
        val row = composeRule.onNodeWithText("刚复制的图片").bounds()
        assertEquals("Only one row above the dock", tab("全部").bounds().center.y - px(56), row.center.y, 1f)
        composeRule.onRoot().captureRoboImage()

        control("关闭粘贴提示").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithText("刚复制的图片").assertDoesNotExist()
        banner().assertIsDisplayed()
    }

    @Test
    fun anythingOverTheWallPutsTheRowAway() {
        show()
        banner().assertIsDisplayed()
        set { state = SampleWall.state.copy(searchActive = true) }
        banner().assertDoesNotExist()
        set { state = SampleWall.state.copy(showSettings = true) }
        banner().assertDoesNotExist()
        set { state = SampleWall.state }
        banner().assertIsDisplayed()
    }

    @Test
    fun theDarkWallShowsTheSameRow() {
        show(ThemeMode.DARK)
        banner().assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
    fun aNarrowPhoneKeepsTheDockAndTheRowWhole() {
        show()
        (dockControls + "关闭更新提示").forEach { control(it).assertWholeAndInReach() }
        tab("全部").assertIsDisplayed()
        composeRule.assertTextWhole("有新版本 0.1.5", useUnmergedTree = true)
        composeRule.assertTextWhole("下载", useUnmergedTree = true)
        composeRule.assertTouchTargetsAtLeast44dp()
        composeRule.onRoot().captureRoboImage()
    }
}
