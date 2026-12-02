package app.shizuku.gallery.ui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import app.shizuku.gallery.ui.preview.T13GalleryFoundationScreen
import app.shizuku.gallery.ui.theme.ShizukuTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class ShizukuThemeScreenshotTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun captureT13GalleryFoundationLightTheme() {
        composeRule.setContent {
            ShizukuTheme {
                T13GalleryFoundationScreen(
                    activeTab = 0,
                    pendingUploadsCount = 2,
                )
            }
        }

        composeRule.onNodeWithText("Shizuku").assertIsDisplayed()
        composeRule.onNodeWithText("待同步 2").assertIsDisplayed()
        composeRule.onNodeWithText("图库").assertIsDisplayed()
        composeRule.onNodeWithText("合集").assertIsDisplayed()

        composeRule.onRoot().captureRoboImage()
    }
}
