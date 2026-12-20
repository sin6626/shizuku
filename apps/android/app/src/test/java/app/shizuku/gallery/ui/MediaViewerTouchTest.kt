package app.shizuku.gallery.ui

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToKey
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeUp
import app.shizuku.gallery.ui.gallery.GalleryUiState
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.gallery.WALL_TEST_TAG
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.viewer.FILM_STRIP_TEST_TAG
import app.shizuku.gallery.ui.viewer.VIEWER_PAGER_TEST_TAG
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.fetchImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Fingers on the real wall and viewer, checked by what ends up on the screen. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-xxhdpi")
class MediaViewerTouchTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private var state by mutableStateOf(SampleWall.state)

    private fun show(initial: GalleryUiState = SampleWall.state) {
        state = initial
        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = state,
                    onMediaClick = { state = state.copy(viewerMediaId = it.id) },
                    onViewerPageChanged = { state = state.copy(viewerMediaId = it) },
                    onCloseViewer = { state = state.copy(viewerMediaId = null) },
                )
            }
        }
    }

    private fun tapPrint(number: Int) {
        val media = SampleWall.media[number - 1]
        composeRule.onNodeWithTag(WALL_TEST_TAG).performScrollToKey(media.id)
        composeRule.onNodeWithContentDescription(media.title!!).performClick()
    }

    private fun assertViewing(number: Int) {
        composeRule.onNodeWithText("№ " + (10 - number).toString().padStart(3, '0')).assertIsDisplayed()
        composeRule.onAllNodesWithText(SampleWall.media[number - 1].title!!).onFirst().assertIsDisplayed()
        assertEquals(SampleWall.media[number - 1].id, state.viewerMediaId)
    }

    @Test
    fun tappingTheFirstPictureOpensTheFirst() {
        show()
        tapPrint(1)
        assertViewing(1)
    }

    @Test
    fun tappingAMiddlePictureOpensThatOne() {
        show()
        tapPrint(5)
        assertViewing(5)
    }

    @Test
    fun tappingTheLastPictureOpensTheLast() {
        show()
        tapPrint(9)
        assertViewing(9)
    }

    @Test
    fun theNextTapIsNotSentBackToThePictureLastLookedAt() {
        show()
        tapPrint(2)
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { swipeLeft() }
        assertViewing(3)
        composeRule.onNodeWithContentDescription("返回").performClick()
        composeRule.onNodeWithText("3 / 9").assertDoesNotExist()
        tapPrint(5)
        assertViewing(5)
    }

    /** A plain red picture, so that the screen itself can say where it is. */
    private fun showRed() {
        val red = Bitmap.createBitmap(60, 60, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
        val square = SampleWall.media.first().copy(id = "red", title = "红", width = 60, height = 60)
        show(
            SampleWall.state.copy(
                mediaItems = listOf(square, SampleWall.media[1]),
                previewBitmaps = SampleWall.state.previewBitmaps + ("red" to red.asImageBitmap()),
                viewerMediaId = "red",
            ),
        )
    }

    /** The semantics tree cannot tell: it reported the right place while the picture was drawn somewhere else. */
    private fun redOnScreen(skipStrip: Boolean = true): Rect {
        System.setProperty("robolectric.pixelCopyRenderMode", "hardware")
        composeRule.waitForIdle()
        val screen = composeRule.onRoot().fetchSemanticsNode().fetchImage(RoborazziOptions.RecordOptions())!!
        // The film strip shows the same picture in small: only the one on the table counts. (Pulled down, the words
        // and the strip have faded, and the picture may pass over where the strip was.)
        val strip = if (skipStrip) {
            composeRule.onAllNodesWithTag(FILM_STRIP_TEST_TAG).fetchSemanticsNodes().firstOrNull()?.boundsInRoot
        } else {
            null
        }
        val found = Rect(screen.width, screen.height, 0, 0)
        for (y in 0 until screen.height step 3) {
            if (strip != null && y >= strip.top && y <= strip.bottom) continue
            for (x in 0 until screen.width step 3) {
                val pixel = screen.getPixel(x, y)
                if (Color.red(pixel) > 220 && Color.green(pixel) < 40 && Color.blue(pixel) < 40) {
                    found.union(x, y)
                }
            }
        }
        return found
    }

    @Test
    fun aDoubleTapFillsTheStageAndAnotherPutsThePictureBack() {
        showRed()
        val resting = redOnScreen()
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { doubleClick(center) }
        val zoomed = redOnScreen()
        assertTrue("Zoomed picture must reach both edges: $zoomed", zoomed.left <= 3 && zoomed.right >= 1080 - 6)
        assertTrue("Zoomed picture must grow: $resting -> $zoomed", zoomed.height() > resting.height() * 1.4f)

        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { doubleClick(center) }
        assertEquals(resting, redOnScreen())
    }

    /** The words used to stay, and the zoomed picture was cut flat along their top edge. */
    @Test
    fun zoomedInThePictureReachesTheFootOfTheScreenWhileTheWordsStepAside() {
        showRed()
        val resting = redOnScreen()
        val screenHeight = composeRule.onRoot().fetchSemanticsNode().size.height
        assertTrue("At rest the picture keeps clear of the words: $resting", resting.bottom < screenHeight * 0.8f)

        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { doubleClick(center) }
        val zoomed = redOnScreen()
        assertTrue("Zoomed picture must reach the foot of the screen: $zoomed", zoomed.bottom >= screenHeight - 6)
        assertTrue(
            "The words must be out of the way",
            composeRule.onAllNodesWithText("转发原图").fetchSemanticsNodes().none { it.layoutInfo.isPlaced },
        )

        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { doubleClick(center) }
        composeRule.onNodeWithText("转发原图").assertIsDisplayed()
        assertEquals(resting, redOnScreen())
    }

    @Test
    fun thePictureFollowsTheFingerOneToOneWhenPulledDown() {
        showRed()
        val resting = redOnScreen()
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, 45f)) }
        }
        val pulled = redOnScreen(skipStrip = false)
        assertEquals("Pulled 450px", 450f, (pulled.exactCenterY() - resting.exactCenterY()), 8f)
        assertTrue("And stands back a little: $resting -> $pulled", pulled.width() < resting.width())
    }

    private fun pressBack() {
        composeRule.runOnUiThread { composeRule.activity.onBackPressedDispatcher.onBackPressed() }
        composeRule.waitForIdle()
    }

    @Test
    fun backPutsTheDetailsAwayBeforeItClosesTheViewer() {
        show(SampleWall.state.copy(viewerMediaId = "venice"))
        composeRule.onNodeWithContentDescription("详细").performClick()
        composeRule.onNodeWithText("保存修改").assertIsNotEnabled()
        pressBack()
        composeRule.onNodeWithText("转发原图").assertIsDisplayed()
        assertEquals("venice", state.viewerMediaId)
        pressBack()
        assertEquals(null, state.viewerMediaId)
    }

    @Test
    fun wordsNotSavedYetAreNeverDroppedWithoutAsking() {
        show(SampleWall.state.copy(viewerMediaId = "venice"))
        composeRule.onNodeWithContentDescription("详细").performClick()
        composeRule.onNodeWithText("静物 花").performTextReplacement("威尼斯")
        composeRule.onNodeWithText("保存修改").assertIsEnabled()

        pressBack()
        composeRule.onNodeWithText("修改还没保存").assertIsDisplayed()
        pressBack()
        composeRule.onNodeWithText("修改还没保存").assertDoesNotExist()
        composeRule.onNodeWithText("威尼斯").assertIsDisplayed()

        // On the picture: the open details now lie over the lower half of the stage.
        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput { swipeDown(height * 0.15f, height * 0.15f + 900f) }
        composeRule.waitForIdle()
        composeRule.onNodeWithText("修改还没保存").assertIsDisplayed()
        assertEquals("Pulling the picture away has to ask as well", "venice", state.viewerMediaId)
        pressBack()

        composeRule.onNodeWithContentDescription("返回").performClick()
        assertEquals("And so does closing", "venice", state.viewerMediaId)
        composeRule.onNodeWithText("不保存").performClick()
        composeRule.waitForIdle()
        assertEquals(null, state.viewerMediaId)
    }

    @Test
    fun picturesHangInJustifiedRowsInReadingOrder() {
        val squares = List(7) { SampleWall.media.first().copy(id = "s$it", title = "第 $it 张", width = 600, height = 600) }
        show(SampleWall.state.copy(mediaItems = squares, previewBitmaps = emptyMap()))
        val places = squares.map { composeRule.onNodeWithContentDescription(it.title!!).fetchSemanticsNode().boundsInRoot }
        val rows = places.groupBy { it.top.toInt() }.values.toList()
        assertTrue("More than one picture shares a row", rows.first().size > 1)
        rows.forEach { row ->
            assertEquals("Every row starts at the left edge", places[0].left, row[0].left, 1f)
            row.zipWithNext().forEach { (left, right) ->
                assertEquals("Same height", left.height, right.height, 0.5f)
                assertTrue("Left before right", left.right < right.left)
            }
        }
        val full = rows.dropLast(1)
        full.forEach { row -> assertEquals("A full row ends at the right edge", full[0].last().right, row.last().right, 2f) }
        assertEquals("In reading order", places, rows.flatten())
    }

    @Test
    fun theBarStaysAndTheWallRunsUnderIt() {
        show()
        val name = composeRule.onNodeWithText("shizuku")
        val shownAt = name.fetchSemanticsNode().positionInRoot.y
        composeRule.onNodeWithTag(WALL_TEST_TAG).performTouchInput { swipeUp(bottom * 0.6f, bottom * 0.2f) }
        composeRule.waitForIdle()
        assertEquals("The bar does not move", shownAt, name.fetchSemanticsNode().positionInRoot.y, 0.5f)
        val wall = composeRule.onNodeWithTag(WALL_TEST_TAG).fetchSemanticsNode().boundsInRoot
        assertEquals("The wall runs on under the bar to the top of the screen", 0f, wall.top, 0.5f)
    }
}
