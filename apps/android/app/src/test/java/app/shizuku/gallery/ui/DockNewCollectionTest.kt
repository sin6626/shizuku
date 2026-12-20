package app.shizuku.gallery.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.gallery.GalleryUiState
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.theme.ShizukuTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A new collection can be started from the table of contents at any time, and left again the way a person expects. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class DockNewCollectionTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private var state by mutableStateOf(SampleWall.state)
    private var keyboardHides = 0
    private val keyboard = object : SoftwareKeyboardController {
        override fun show() = Unit

        override fun hide() {
            keyboardHides++
        }
    }

    private fun show(initial: GalleryUiState) {
        state = initial
        composeRule.setContent {
            CompositionLocalProvider(LocalSoftwareKeyboardController provides keyboard) {
                ShizukuTheme {
                    ShizukuMainContent(
                        state = state,
                        onOpenSearch = { state = state.copy(searchActive = true) },
                        onCloseSearch = { state = state.copy(searchActive = false, searchQuery = "") },
                    )
                }
            }
        }
    }

    /** One name, so the plus after it is in view without scrolling the shelf. */
    private val oneCollection = SampleWall.state.copy(collections = SampleWall.collections.take(1))

    private fun openContents() {
        composeRule.onNode(hasClickAction() and hasText("全部")).performClick()
        composeRule.waitForIdle()
    }

    private fun pressBack() {
        composeRule.runOnUiThread { composeRule.activity.onBackPressedDispatcher.onBackPressed() }
        composeRule.waitForIdle()
    }

    @Test
    fun aShelfWithCollectionsStillEndsInAPlus() {
        show(oneCollection)
        openContents()
        composeRule.onNodeWithContentDescription("新建合集")
            .assertIsDisplayed()
            .assertWidthIsAtLeast(48.dp)
            .assertHeightIsAtLeast(48.dp)
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun backLeavesTheNameUnwritten() {
        show(oneCollection)
        openContents()
        composeRule.onNodeWithContentDescription("新建合集").performClick()
        composeRule.onNodeWithContentDescription("合集名").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()

        pressBack()
        composeRule.onNodeWithContentDescription("合集名").assertDoesNotExist()
        composeRule.onNodeWithContentDescription("新建合集").assertExists()
    }

    @Test
    fun anEmptyShelfStillSaysWhatThePlusIsFor() {
        show(SampleWall.state.copy(collections = emptyList()))
        openContents()
        composeRule.onNodeWithContentDescription("新建合集").assertDoesNotExist()
        composeRule.onNodeWithText("新建合集").assertIsDisplayed()
    }

    @Test
    fun closingSearchPutsTheKeyboardAway() {
        show(SampleWall.state)
        composeRule.onNodeWithContentDescription("搜索").performClick()
        composeRule.onNodeWithContentDescription("关闭搜索").assertIsDisplayed()
        val before = keyboardHides
        composeRule.onNodeWithContentDescription("关闭搜索").performClick()
        composeRule.runOnIdle { assertTrue("The cross must send the keyboard away", keyboardHides > before) }

        // Search closed from somewhere else ("清空搜索", back) is let go of the same way.
        composeRule.onNodeWithContentDescription("搜索").performClick()
        val again = keyboardHides
        composeRule.runOnIdle { state = state.copy(searchActive = false, searchQuery = "") }
        composeRule.runOnIdle { assertTrue("Leaving search must send the keyboard away", keyboardHides > again) }
    }
}
