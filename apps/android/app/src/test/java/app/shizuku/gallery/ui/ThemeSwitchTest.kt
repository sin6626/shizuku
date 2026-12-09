package app.shizuku.gallery.ui

import android.graphics.Color
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.config.ThemeMode
import app.shizuku.gallery.ui.components.ThemeModeSegmentedControl
import app.shizuku.gallery.ui.theme.ShizukuTheme
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.fetchImage
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs
import kotlin.math.roundToInt

/** Turning the theme repaints the appearance control at once; its words must not lag behind on the old colours. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class ThemeSwitchTest {
    @get:Rule
    val composeRule = createComposeRule()

    private var mode by mutableStateOf(ThemeMode.LIGHT)

    private fun luma(pixel: Int): Float =
        0.299f * Color.red(pixel) + 0.587f * Color.green(pixel) + 0.114f * Color.blue(pixel)

    /** How far the darkest or lightest stroke of [label] stands from the track around it, in luma steps. */
    private fun contrastOf(label: String): Float {
        System.setProperty("robolectric.pixelCopyRenderMode", "hardware")
        val screen = composeRule.onRoot().fetchSemanticsNode().fetchImage(RoborazziOptions.RecordOptions())!!
        val bounds = composeRule.onNodeWithText(label).fetchSemanticsNode().boundsInRoot
        val track = luma(screen.getPixel(bounds.left.roundToInt() - 3, bounds.center.y.roundToInt()))
        var most = 0f
        for (y in bounds.top.roundToInt() until bounds.bottom.roundToInt()) {
            for (x in bounds.left.roundToInt() until bounds.right.roundToInt()) {
                most = maxOf(most, abs(luma(screen.getPixel(x, y)) - track))
            }
        }
        return most
    }

    private fun turnTo(label: String) {
        composeRule.onNodeWithText(label).performClick()
        // The very first frame of the new theme, before any fade could have caught up.
        composeRule.mainClock.advanceTimeByFrame()
        composeRule.mainClock.advanceTimeByFrame()
    }

    @Test
    fun theWordsAreReadableInTheFirstFrameOfEitherTheme() {
        composeRule.setContent {
            ShizukuTheme(themeMode = mode) {
                Box(modifier = Modifier.background(ShizukuTheme.colors.wall).padding(20.dp)) {
                    ThemeModeSegmentedControl(selected = mode, onSelect = { mode = it })
                }
            }
        }
        composeRule.waitForIdle()
        composeRule.mainClock.autoAdvance = false

        turnTo("深色")
        val atNight = contrastOf("跟随系统")
        assertTrue("Light-theme grey left on the dark track: contrast $atNight", atNight > 90f)

        composeRule.mainClock.advanceTimeBy(1_000)
        turnTo("浅色")
        val byDay = contrastOf("跟随系统")
        assertTrue("Dark-theme grey left on the light track: contrast $byDay", byDay > 90f)
    }
}
