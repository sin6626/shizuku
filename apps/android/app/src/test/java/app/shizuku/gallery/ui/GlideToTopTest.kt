package app.shizuku.gallery.ui

import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.gallery.glideToTop
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** "回到顶部" is one glide: the wall's 360 fine columns made Compose's own stop and start again at every row. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class GlideToTopTest {
    @get:Rule
    val composeRule = createComposeRule()

    private val grid = LazyGridState()
    private lateinit var scope: CoroutineScope

    /** Three pictures a row, each a third of the fine columns, on a screen 600dp tall. */
    private fun hang(pictures: Int) {
        composeRule.setContent {
            scope = rememberCoroutineScope()
            LazyVerticalGrid(columns = GridCells.Fixed(360), state = grid, modifier = Modifier.size(360.dp, 600.dp)) {
                items(pictures, span = { GridItemSpan(120) }) { Box(Modifier.fillMaxWidth().height(100.dp)) }
            }
        }
        composeRule.runOnIdle { scope.launch { grid.scrollToItem(pictures - 1) } }
        composeRule.waitForIdle()
    }

    private fun position(): Float =
        grid.firstVisibleItemIndex / 3 * 100f + grid.firstVisibleItemScrollOffset / composeRule.density.density

    /** Where the wall stands on every frame of the way up. */
    private fun glide(): List<Float> {
        composeRule.mainClock.autoAdvance = false
        composeRule.runOnUiThread { scope.launch { grid.glideToTop() } }
        val seen = mutableListOf<Float>()
        repeat(60) {
            composeRule.mainClock.advanceTimeByFrame()
            seen += position()
        }
        return seen
    }

    @Test
    fun aLongWallGlidesOnceWithoutStoppingOnTheWay() {
        hang(1500)
        val seen = glide()
        assertEquals("It ends at the very top", 0f, seen.last(), 0f)
        val arrived = seen.indexOf(0f)
        assertTrue("Took $arrived frames", arrived in 20..45)
        val steps = seen.take(arrived + 1).zipWithNext { from, to -> from - to }
        // The easing sets off within a frame or two and then only slows down: no step may grow again after the fastest.
        val fastest = steps.indexOf(steps.max())
        assertTrue("Fastest at frame $fastest: $steps", fastest <= 6)
        steps.drop(fastest).zipWithNext { a, b -> assertTrue("It sped up again: $steps", b <= a + 1f) }
    }

    @Test
    fun aShortWallStartsFromWhereItStands() {
        hang(30)
        // 30dp short of its end, as when the colophon is not all the way up.
        composeRule.runOnIdle { scope.launch { grid.scrollBy(with(composeRule.density) { -30.dp.toPx() }) } }
        composeRule.waitForIdle()
        assertEquals(370f, position(), 0.5f)
        val seen = glide()
        assertTrue("It jumped away first: $seen", seen.first() <= 370.5f)
        assertEquals(0f, seen.last(), 0f)
    }
}
