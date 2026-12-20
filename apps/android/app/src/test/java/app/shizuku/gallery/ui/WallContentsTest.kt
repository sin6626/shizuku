package app.shizuku.gallery.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.theme.ShizukuTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Every place the wall can show is in the table of contents that grows out of the dock. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class WallContentsTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private val longName = "二零二六年冬天在海边散步时随手收下来的蓝白色照片"
    private val shelf = List(10) { collection("c$it", "第${it + 1}个合集", 10 * it + 8) } +
        collection("long", longName, 128)
    private var current by mutableStateOf<AdminCollectionDto?>(null)
    private val calls = mutableListOf<String>()

    private fun collection(id: String, name: String, count: Int) =
        SampleWall.collections.first().copy(id = id, slug = id, name = name, mediaCount = count)

    private fun show() {
        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = SampleWall.state.copy(collections = shelf, selectedCollection = current),
                    onOpenCollection = { current = it },
                    onClearCollectionFilter = { current = null },
                    onOpenTrash = { calls += "trash" },
                    onOpenSettings = { calls += "settings" },
                    onOpenPublicWall = { calls += "public" },
                )
            }
        }
    }

    private fun place(name: String) = composeRule.onNode(hasClickAction() and hasText(name, substring = true))

    private fun entry(name: String) = composeRule.onNode(hasClickAction() and hasText(name))

    private fun openContents(name: String = "全部") {
        place(name).performClick()
        composeRule.waitForIdle()
    }

    private fun pressBack() {
        composeRule.runOnUiThread { composeRule.activity.onBackPressedDispatcher.onBackPressed() }
        composeRule.waitForIdle()
    }

    private fun SemanticsNodeInteraction.assertNothingCutOff(): SemanticsNodeInteraction {
        assertIsDisplayed()
        val node = fetchSemanticsNode()
        assertEquals("Part of it is out of sight", node.size.width.toFloat(), node.boundsInRoot.width, 1f)
        return this
    }

    private fun assertDockInReach() {
        listOf("搜索", "粘贴图片", "收图").forEach { label ->
            composeRule.onNodeWithContentDescription(label)
                .assertWidthIsAtLeast(48.dp)
                .assertHeightIsAtLeast(48.dp)
                .assertNothingCutOff()
        }
    }

    @Test
    fun thePlaceOpensTheContentsWithEveryPlaceInIt() {
        show()
        openContents()
        entry("全部").assertIsDisplayed().assertIsSelected()
        entry("回收站").assertIsDisplayed()
        shelf.forEach { entry(it.name).performScrollTo().assertIsDisplayed() }
        entry("公开图墙").performScrollTo().assertIsDisplayed()
        entry("设置").performScrollTo().assertIsDisplayed()
        composeRule.assertTouchTargetsAtLeast44dp()
    }

    @Test
    fun aCollectionPickedThereIsNamedInTheDock() {
        show()
        openContents()
        composeRule.onRoot().captureRoboImage()
        entry("第10个合集").performScrollTo().performClick()
        composeRule.waitForIdle()
        composeRule.runOnIdle { assertEquals("c9", current?.id) }
        entry("回收站").assertDoesNotExist()
        place("第10个合集").assertNothingCutOff()
        composeRule.onNodeWithText("098", useUnmergedTree = true).assertIsDisplayed()
        assertDockInReach()
    }

    @Test
    fun aNameWiderThanTheDockIsShortenedInsideIt() {
        current = shelf.last()
        show()
        place(longName).assertNothingCutOff()
        val name = place(longName).fetchSemanticsNode().boundsInRoot
        val search = composeRule.onNodeWithContentDescription("搜索").fetchSemanticsNode().boundsInRoot
        assertTrue("The name runs into search", name.right <= search.left + 1f)
        assertDockInReach()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun allIsOneTapAwayFromAnyCollection() {
        current = shelf[3]
        show()
        openContents("第4个合集")
        entry("第4个合集").assertIsSelected()
        entry("全部").performClick()
        composeRule.waitForIdle()
        composeRule.runOnIdle { assertEquals(null, current) }
    }

    @Test
    fun theTrashTheSettingsAndThePublicWallAreThere() {
        show()
        openContents()
        entry("回收站").performClick()
        openContents()
        entry("设置").performScrollTo().performClick()
        openContents()
        entry("公开图墙").performScrollTo().performClick()
        composeRule.runOnIdle { assertEquals(listOf("trash", "settings", "public"), calls) }
    }

    @Test
    fun backClosesTheContents() {
        show()
        openContents()
        entry("回收站").assertIsDisplayed()
        pressBack()
        entry("回收站").assertDoesNotExist()
        place("全部").assertIsDisplayed()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
    fun aNarrowPhoneShowsTheSame() {
        current = shelf.last()
        show()
        assertDockInReach()
        openContents(longName)
        entry("回收站").assertNothingCutOff()
        composeRule.assertTouchTargetsAtLeast44dp()
        composeRule.onRoot().captureRoboImage()
    }
}
