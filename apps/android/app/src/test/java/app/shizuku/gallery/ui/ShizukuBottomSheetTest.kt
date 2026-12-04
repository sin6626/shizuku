package app.shizuku.gallery.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.components.ShizukuBottomSheet
import app.shizuku.gallery.ui.theme.ShizukuTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** One sheet serves sharing, the queue and collections, so its drag is checked on the sheet itself. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class ShizukuBottomSheetTest {
    @get:Rule
    val composeRule = createComposeRule()

    private var dismissed = 0

    private fun show() {
        composeRule.setContent {
            ShizukuTheme {
                ShizukuBottomSheet(
                    onDismiss = { dismissed++ },
                    header = { Text(text = "标题", modifier = Modifier.fillMaxWidth().height(48.dp)) },
                    body = {
                        Column(
                            modifier = Modifier
                                .weight(1f, fill = false)
                                .verticalScroll(rememberScrollState()),
                        ) {
                            Text(text = "开头", modifier = Modifier.fillMaxWidth().height(300.dp))
                            Text(text = "后面", modifier = Modifier.fillMaxWidth().height(1200.dp))
                        }
                    },
                )
            }
        }
        composeRule.waitForIdle()
    }

    private fun drag(text: String, byDp: Float) {
        composeRule.onNodeWithText(text).performTouchInput {
            down(center)
            repeat(10) {
                advanceEventTime(40)
                moveBy(Offset(0f, byDp.dp.toPx() / 10))
            }
            advanceEventTime(400)
            up()
        }
        composeRule.waitForIdle()
    }

    private fun movedWhenPulling(text: String): Float {
        fun top() = composeRule.onNodeWithText("标题").fetchSemanticsNode().positionInRoot.y
        val start = top()
        composeRule.onNodeWithText(text).performTouchInput {
            down(center)
            moveBy(Offset(0f, viewConfiguration.touchSlop))
            repeat(10) { moveBy(Offset(0f, 12f)) }
        }
        composeRule.waitForIdle()
        return top() - start
    }

    @Test
    fun headerPullMovesTheSheetExactlyAsFarAsTheFinger() {
        show()
        assertEquals(120f, movedWhenPulling("标题"), 1f)
    }

    @Test
    fun bodyPullMovesTheSheetExactlyAsFarAsTheFinger() {
        show()
        assertEquals(120f, movedWhenPulling("开头"), 1f)
    }

    @Test
    fun shortDragSpringsBackAndLongDragCloses() {
        show()
        drag("标题", byDp = 60f)
        assertEquals(0, dismissed)
        drag("标题", byDp = 200f)
        assertEquals(1, dismissed)
    }

    @Test
    fun bodyScrollsFirstAndClosesOnlyFromItsTop() {
        show()
        drag("开头", byDp = -250f)
        drag("后面", byDp = 200f)
        assertEquals("The body still had room to scroll", 0, dismissed)
        drag("开头", byDp = 320f)
        assertEquals(1, dismissed)
    }
}
