package app.shizuku.gallery.ui

import android.graphics.Color
import androidx.compose.foundation.IndicationNodeFactory
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.config.ThemeMode
import app.shizuku.gallery.ui.gallery.GalleryUiState
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.theme.GlassPress
import app.shizuku.gallery.ui.theme.LocalGlassPress
import app.shizuku.gallery.ui.theme.PressFeedback
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.followsFinger
import app.shizuku.gallery.ui.theme.rememberGlassPress
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.fetchImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.roundToInt

/** No Material ripple anywhere, and a glass capsule answers as one drop to whichever of its controls is touched. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class PressFeedbackTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun whateverIsTappableGivesWayInsteadOfRippling() {
        var default: Any? = null
        composeRule.setContent { ShizukuTheme { default = LocalIndication.current } }
        composeRule.waitForIdle()
        assertTrue("A ripple is back: $default", default is IndicationNodeFactory && default is PressFeedback)
    }

    @Test
    fun theWholeDropAnswersAControlInsideItFollowsTheFingerAndLetsGo() {
        lateinit var press: GlassPress
        var taps = 0
        var shown by mutableStateOf(true)
        composeRule.setContent {
            ShizukuTheme {
                press = rememberGlassPress()
                CompositionLocalProvider(LocalGlassPress provides press) {
                    Row(modifier = Modifier.testTag("drop").followsFinger(press)) {
                        Box(Modifier.size(48.dp))
                        if (shown) Box(Modifier.size(48.dp).clickable { taps++ })
                        Box(Modifier.size(48.dp).clickable(enabled = false) { taps++ })
                    }
                }
            }
        }
        val drop = composeRule.onNodeWithTag("drop")
        fun spot(index: Int) = with(composeRule.density) { Offset(48.dp.toPx() * (index + 0.5f), 24.dp.toPx()) }

        for (quiet in listOf(0, 2)) {
            drop.performTouchInput { down(spot(quiet)) }
            composeRule.waitForIdle()
            assertEquals("Bare glass and a control that is off stay quiet", 0f, press.amount, 0f)
            drop.performTouchInput { up() }
        }

        drop.performTouchInput { down(spot(1)) }
        composeRule.waitForIdle()
        assertEquals(1f, press.amount, 0.001f)
        assertEquals(1.03f, press.scale, 0.001f)
        assertEquals(spot(1), press.at)
        val aside = spot(1) + Offset(20f, 6f)
        drop.performTouchInput { moveTo(aside) }
        composeRule.waitForIdle()
        assertEquals(aside, press.at)
        drop.performTouchInput { up() }
        composeRule.waitForIdle()
        assertEquals(0f, press.amount, 0.001f)
        assertEquals(1, taps)

        drop.performTouchInput { down(spot(1)) }
        composeRule.waitForIdle()
        assertEquals(1f, press.amount, 0.001f)
        composeRule.runOnIdle { shown = false }
        composeRule.waitForIdle()
        assertEquals("A control taken away while held lets the glass go", 0f, press.amount, 0.001f)
    }

    @Test
    fun pressedDockInLight() = capturePressed(SampleWall.state, "搜索")

    @Test
    fun pressedDockAtNight() = capturePressed(SampleWall.state, "搜索", ThemeMode.DARK)

    /** Over bare white wall too, where light that is only added cancels out against the white behind the glass. */
    @Test
    fun theBlueDropLightsUpUnderTheFinger() {
        show(SampleWall.state, ThemeMode.LIGHT)
        val drop = composeRule.onNodeWithContentDescription("收图")
        val resting = redAboveTheCross(drop)
        drop.performTouchInput { down(center) }
        captureHeld()
        val held = redAboveTheCross(drop)
        assertTrue("Pressed glass stays as dark as at rest: $resting -> $held", held - resting >= 15)
    }

    private fun redAboveTheCross(drop: SemanticsNodeInteraction): Int {
        System.setProperty("robolectric.pixelCopyRenderMode", "hardware")
        val screen = composeRule.onRoot().fetchSemanticsNode().fetchImage(RoborazziOptions.RecordOptions())!!
        val middle = drop.fetchSemanticsNode().boundsInRoot.center
        val up = with(composeRule.density) { 14.dp.toPx() }
        return Color.red(screen.getPixel(middle.x.roundToInt(), (middle.y - up).roundToInt()))
    }

    @Test
    fun pressedSettingsRow() {
        show(SampleWall.state.copy(showSettings = true), ThemeMode.LIGHT)
        composeRule.onNodeWithText("回收站").performTouchInput { down(center) }
        captureHeld()
    }

    private fun capturePressed(state: GalleryUiState, label: String, themeMode: ThemeMode = ThemeMode.LIGHT) {
        show(state, themeMode)
        composeRule.onNodeWithContentDescription(label).performTouchInput { down(center) }
        captureHeld()
    }

    private fun show(state: GalleryUiState, themeMode: ThemeMode) {
        composeRule.setContent { ShizukuTheme(themeMode = themeMode) { ShizukuMainContent(state = state) } }
        composeRule.waitForIdle()
    }

    private fun captureHeld() {
        composeRule.mainClock.advanceTimeBy(300)
        composeRule.waitForIdle()
        composeRule.onRoot().captureRoboImage()
    }
}
