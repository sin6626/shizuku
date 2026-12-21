package app.shizuku.gallery.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import app.shizuku.gallery.ui.gallery.CopyImageStatus
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.theme.ShizukuTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The words under the viewer's picture: where a finger can move them, and that the keyboard leaves with them. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-xxhdpi")
class ViewerPanelTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private var keyboardHides = 0
    private var saved = 0
    private val keyboard = object : SoftwareKeyboardController {
        override fun show() = Unit

        override fun hide() {
            keyboardHides++
        }
    }

    private fun show() {
        composeRule.setContent {
            CompositionLocalProvider(LocalSoftwareKeyboardController provides keyboard) {
                ShizukuTheme {
                    ShizukuMainContent(
                        state = SampleWall.state.copy(viewerMediaId = "venice"),
                        onSaveMetadata = { _, _, _, _, _, onSaved ->
                            saved++
                            onSaved()
                        },
                    )
                }
            }
        }
    }

    private fun writeInTheTags() {
        composeRule.onNodeWithContentDescription("详细").performClick()
        composeRule.onNodeWithText("静物 花").performClick()
        composeRule.onNodeWithText("静物 花").performTextReplacement("威尼斯")
        composeRule.onNodeWithText("威尼斯").assertIsFocused()
    }

    private fun assertNothingFocused() {
        composeRule.onAllNodes(isFocused()).assertCountEquals(0)
    }

    @Test
    fun savingPutsTheKeyboardAwayTogetherWithTheDetails() {
        show()
        writeInTheTags()
        val before = keyboardHides
        composeRule.onNodeWithText("保存修改").performClick()
        composeRule.runOnIdle {
            assertEquals(1, saved)
            assertTrue("The keyboard must be told to go", keyboardHides > before)
        }
        composeRule.onNodeWithText("转发图片").assertIsDisplayed()
        assertNothingFocused()
    }

    @Test
    fun backPutsTheKeyboardAwayWithTheDetails() {
        show()
        composeRule.onNodeWithContentDescription("详细").performClick()
        composeRule.onNodeWithText("静物 花").performClick()
        val before = keyboardHides
        composeRule.runOnUiThread { composeRule.activity.onBackPressedDispatcher.onBackPressed() }
        composeRule.onNodeWithText("转发图片").assertIsDisplayed()
        composeRule.runOnIdle { assertTrue("The keyboard must be told to go", keyboardHides > before) }
        assertNothingFocused()
    }

    /** It used to answer only on its top line; starting on the big button did nothing. */
    @Test
    fun pullingUpFromTheFootOfThePanelOpensTheDetails() {
        show()
        composeRule.onNodeWithText("转发图片").performTouchInput { swipeUp(centerY, centerY - 400f) }
        composeRule.onNodeWithText("保存修改").assertIsDisplayed()
    }

    @Test
    fun pullingDownInsideTheOpenDetailsPutsThemAway() {
        show()
        composeRule.onNodeWithContentDescription("详细").performClick()
        composeRule.onNodeWithText("合集").performTouchInput { swipeDown(centerY, centerY + 400f) }
        composeRule.onNodeWithText("转发图片").assertIsDisplayed()
    }

    @Test
    fun copyImageActionIsDistinctFromCopyPublicLinkAndDisablesWhileCopying() {
        var copiedImageId: String? = null
        var copiedLinkId: String? = null
        val copyState = androidx.compose.runtime.mutableStateOf<CopyImageStatus>(CopyImageStatus.Idle)

        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = SampleWall.state.copy(viewerMediaId = "flowers"),
                    copyImageStatus = copyState.value,
                    onCopyImage = { copiedImageId = it.id },
                    onCopyPublicLink = { copiedLinkId = it.id },
                )
            }
        }

        composeRule.assertTextWhole("复制图片", useUnmergedTree = true)
        composeRule.onNodeWithText("复制图片").performClick()
        composeRule.runOnIdle {
            assertEquals("flowers", copiedImageId)
            assertEquals(null, copiedLinkId)
        }

        composeRule.runOnUiThread { copyState.value = CopyImageStatus.Copying("flowers") }
        composeRule.assertTextWhole("复制中…", useUnmergedTree = true)
        composeRule.onNodeWithText("复制中…").assertIsNotEnabled()

        composeRule.runOnUiThread { copyState.value = CopyImageStatus.Copied("flowers") }
        composeRule.assertTextWhole("已复制", useUnmergedTree = true)

        // The public link is one step further in, with the details.
        composeRule.onAllNodesWithContentDescription("复制公开链接").assertCountEquals(0)
        composeRule.onNodeWithContentDescription("详细").performClick()
        composeRule.onNodeWithContentDescription("复制公开链接").performClick()
        composeRule.runOnIdle { assertEquals("flowers", copiedLinkId) }
    }
}
