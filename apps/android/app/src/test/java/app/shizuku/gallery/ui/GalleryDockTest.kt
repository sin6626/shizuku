package app.shizuku.gallery.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.network.AdminCollectionDto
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

/** A long shelf: ten ordinary collections and one whose name alone is wider than the dock. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class GalleryDockTest {
    @get:Rule
    val composeRule = createComposeRule()

    private val longName = "二零二六年冬天在海边散步时随手收下来的蓝白色照片"
    private val shelf = List(10) { collection("c$it", "第${it + 1}个合集", 10 * it + 8) } +
        collection("long", longName, 128)
    private var current by mutableStateOf<AdminCollectionDto?>(null)

    private fun collection(id: String, name: String, count: Int) =
        SampleWall.collections.first().copy(id = id, slug = id, name = name, mediaCount = count)

    private fun show() {
        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = SampleWall.state.copy(collections = shelf, selectedCollection = current),
                    onOpenCollection = { current = it },
                    onClearCollectionFilter = { current = null },
                )
            }
        }
    }

    private fun select(collection: AdminCollectionDto) {
        composeRule.runOnIdle { current = collection }
        composeRule.waitForIdle()
    }

    /** The tab in the dock, not the headline of the collection. */
    private fun tab(name: String) = composeRule.onNode(isSelectable() and hasText(name))

    private fun SemanticsNodeInteraction.assertNothingCutOff() {
        assertIsDisplayed()
        val node = fetchSemanticsNode()
        assertEquals("Part of the name is out of sight", node.size.width.toFloat(), node.boundsInRoot.width, 1f)
    }

    private fun assertActionsInReach() {
        listOf("搜索", "粘贴图片", "收图").forEach { label ->
            composeRule.onNodeWithContentDescription(label)
                .assertIsDisplayed()
                .assertWidthIsAtLeast(48.dp)
                .assertHeightIsAtLeast(48.dp)
                .assertNothingCutOff()
        }
        tab("全部").assertNothingCutOff()
    }

    @Test
    fun theTenthCollectionIsFullyInViewOnceSelected() {
        show()
        select(shelf[9])
        tab("第10个合集").assertIsSelected().assertNothingCutOff()
        assertActionsInReach()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun aNameWiderThanTheDockIsShortenedAndFullyInView() {
        show()
        select(shelf.last())
        tab(longName).assertIsSelected().assertNothingCutOff()
        assertActionsInReach()
        composeRule.onRoot().captureRoboImage()
    }

    /**
     * The neighbour is the long one, which is what used to push the picked name out of the row. With the plus
     * after it the last name no longer hugs the end of the shelf, so the pair is reached from the other side.
     */
    @Test
    fun theLongOneBesideThePickedNameIsFullyInViewOnceTapped() {
        show()
        select(shelf[9])
        tab("第10个合集").assertIsSelected().assertNothingCutOff()
        // Its middle may lie under the search button, so the tap goes to the name itself.
        tab(longName).performSemanticsAction(SemanticsActions.OnClick)
        tab(longName).assertIsSelected().assertNothingCutOff()
    }

    @Test
    fun aNameAlreadyInViewStaysWhereItIsWhenPicked() {
        show()
        val before = tab("第1个合集").fetchSemanticsNode().positionInRoot.x
        tab("第1个合集").performClick()
        tab("第1个合集").assertIsSelected()
        assertEquals(before, tab("第1个合集").fetchSemanticsNode().positionInRoot.x, 0.5f)
    }

    @Test
    fun allIsOneTapAwayFromTheFarEndOfTheShelf() {
        show()
        select(shelf.last())
        tab("全部").performClick()
        composeRule.runOnIdle { assertEquals(null, current) }
        tab("全部").assertIsSelected()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
    fun aNarrowPhoneShowsTheSame() {
        show()
        select(shelf.last())
        tab(longName).assertIsSelected().assertNothingCutOff()
        assertActionsInReach()
        composeRule.assertTouchTargetsAtLeast44dp()
    }
}
