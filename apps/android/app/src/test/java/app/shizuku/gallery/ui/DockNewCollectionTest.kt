package app.shizuku.gallery.ui

import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.ui.components.NEW_COLLECTION_TEST_TAG
import app.shizuku.gallery.ui.gallery.GalleryUiState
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

/** A new collection can be started from the table of contents at any time, and left again the way a person expects. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class DockNewCollectionTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private var state by mutableStateOf(SampleWall.state)
    private var keyboardHides = 0
    private val asked = mutableListOf<String>()
    private var created: ((AdminCollectionDto) -> Unit)? = null
    private var opened: AdminCollectionDto? = null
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
                        onCreateCollection = { name, onCreated ->
                            asked += name
                            created = onCreated
                        },
                        onOpenCollection = { opened = it },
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
    fun thePlusGrowsIntoTheLineAndBackInsteadOfBeingSwappedForIt() {
        show(oneCollection)
        openContents()
        fun chip() = composeRule.onNodeWithTag(NEW_COLLECTION_TEST_TAG).fetchSemanticsNode().boundsInRoot
        val resting = chip()

        fun frames(act: () -> Unit): List<Rect> {
            composeRule.mainClock.autoAdvance = false
            act()
            val seen = List(40) {
                composeRule.mainClock.advanceTimeByFrame()
                chip()
            }
            composeRule.mainClock.autoAdvance = true
            composeRule.waitForIdle()
            return seen
        }

        val opening = frames { composeRule.onNodeWithContentDescription("新建合集").performClick() }
        val open = chip()
        assertTrue("$resting -> $open", open.width > resting.width * 2)
        assertTrue("It jumped open", opening.map { it.width }.distinct().count { it > resting.width && it < open.width } >= 5)
        opening.zipWithNext { a, b -> assertTrue("It shrank on the way", b.width >= a.width - 1f) }
        opening.forEach { assertEquals("Its right side stays put", resting.right, it.right, 1f) }

        val closing = frames { composeRule.onNodeWithContentDescription("不建了").performClick() }
        assertTrue("It jumped shut", closing.map { it.width }.distinct().count { it > resting.width && it < open.width } >= 5)
        assertEquals(resting, chip())
    }

    private fun writeName(name: String) {
        openContents()
        composeRule.onNodeWithContentDescription("新建合集").performClick()
        composeRule.onNodeWithContentDescription("合集名").performTextInput(name)
        composeRule.onNodeWithContentDescription("建好").performClick()
        composeRule.waitForIdle()
    }

    @Test
    fun aNewCollectionPutsTheContentsAwayAndOpensIt() {
        show(oneCollection)
        writeName("海边")
        assertEquals(listOf("海边"), asked)
        val before = keyboardHides
        val made = SampleWall.collections.first().copy(id = "new", slug = "new", name = "海边")
        composeRule.runOnIdle { created!!.invoke(made) }
        composeRule.waitForIdle()
        composeRule.onNodeWithText("回收站").assertDoesNotExist()
        assertEquals(made, opened)
        assertTrue("The keyboard leaves with the sheet", keyboardHides > before)
    }

    @Test
    fun aNameThatCouldNotBeSavedStaysToBeSentAgainButNotTwiceAtOnce() {
        show(oneCollection)
        writeName("海边")
        composeRule.runOnIdle { state = state.copy(isMutating = true) }
        composeRule.onNodeWithContentDescription("建好").performClick()
        assertEquals("One is still on its way", listOf("海边"), asked)

        composeRule.runOnIdle { state = state.copy(isMutating = false) }
        composeRule.onNodeWithContentDescription("建好").performClick()
        assertEquals(listOf("海边", "海边"), asked)
        composeRule.onNodeWithText("回收站").assertIsDisplayed()
    }

    @Test
    fun theLineToWriteOnStaysAboveTheKeyboard() {
        show(oneCollection)
        openContents()
        composeRule.onNodeWithContentDescription("新建合集").performClick()
        val keyboardHeight = with(composeRule.density) { 400.dp.roundToPx() }
        composeRule.runOnUiThread {
            val content = composeRule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0)
            ViewCompat.dispatchApplyWindowInsets(
                content,
                WindowInsetsCompat.Builder()
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, keyboardHeight))
                    .setVisible(WindowInsetsCompat.Type.ime(), true)
                    .build(),
            )
        }
        composeRule.waitForIdle()
        val screen = composeRule.onRoot().fetchSemanticsNode().size.height
        val line = composeRule.onNodeWithContentDescription("合集名").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertTrue("The keyboard covers it: ${line.bottom} of $screen", line.bottom <= screen - keyboardHeight)
        composeRule.onRoot().captureRoboImage()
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
