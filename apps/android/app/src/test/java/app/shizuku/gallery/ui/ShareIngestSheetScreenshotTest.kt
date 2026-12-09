package app.shizuku.gallery.ui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.ui.share.ShareCollectionOption
import app.shizuku.gallery.ui.share.ShareImagePreviewItem
import app.shizuku.gallery.ui.share.ShareIngestSheet
import app.shizuku.gallery.ui.share.ShareIngestUiState
import app.shizuku.gallery.ui.share.ShareOcrBadgeState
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
class ShareIngestSheetScreenshotTest {
    @get:Rule
    val composeRule = createComposeRule()

    private val collections = SampleWall.collections.map { ShareCollectionOption(id = it.id, name = it.name) }

    private fun received(name: String): ShareImagePreviewItem {
        val bitmap = SampleWall.print(name)
        return ShareImagePreviewItem(
            id = name,
            previewUri = "file:///tmp/$name.heic",
            mimeType = "image/heic",
            width = bitmap.width,
            height = bitmap.height,
            sizeBytes = 1_850_000L,
            previewBitmap = bitmap,
        )
    }

    private fun show(state: ShareIngestUiState) {
        composeRule.setContent {
            ShizukuTheme {
                ShareIngestSheet(
                    state = state,
                    onDismiss = {},
                    onToggleVisibility = {},
                    onToggleCollection = {},
                    onSelectUnorganized = {},
                    onCreateCollection = {},
                    onTagsChange = {},
                    onSourceUrlChange = {},
                    onNoteChange = {},
                    onSubmit = {},
                )
            }
        }
        composeRule.assertTouchTargetsAtLeast44dp()
    }

    @Test
    fun onePicture() {
        show(
            ShareIngestUiState(
                images = listOf(received("flowers")),
                ocrBadge = ShareOcrBadgeState.Recognized(charCount = 38),
                collections = collections,
                selectedCollectionIds = setOf("c1"),
                tagsDraft = "静物 花",
                sourceUrlDraft = "https://gallery.example.com/post/42",
            ),
        )
        composeRule.onNodeWithText("收到 1 张图片").assertIsDisplayed()
        composeRule.onNodeWithText("存入 Shizuku").assertIsDisplayed()
        composeRule.onNodeWithText("公开").assertIsOff()
        composeRule.onNodeWithText("仅自己可见").assertIsDisplayed()
        composeRule.onNodeWithText("识别到 38 字").assertIsDisplayed()
        composeRule.onNodeWithText("花与静物").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    /** A wide picture used to push its size off the line: "1200 × 900 · PNG · 91.8 …". */
    @Test
    fun oneWidePicture() {
        show(
            ShareIngestUiState(
                images = listOf(
                    received("venice").copy(mimeType = "image/png", width = 1920, height = 1080, sizeBytes = 94_003L),
                ),
                ocrBadge = ShareOcrBadgeState.Recognized(charCount = 85),
                collections = collections,
                sourceUrlDraft = "https://example.com/qa-v012-share",
            ),
        )
        composeRule.assertTextWhole("1920 × 1080")
        composeRule.assertTextWhole("PNG · 91.8 KB")
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun severalPicturesPublic() {
        show(
            ShareIngestUiState(
                images = listOf("venice", "spiraea", "apples", "bridge").map(::received),
                ocrBadge = ShareOcrBadgeState.Scanning,
                visibility = MediaVisibility.PUBLIC,
                collections = collections,
            ),
        )
        composeRule.onNodeWithText("收到 4 张图片").assertIsDisplayed()
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun nothingReadable() {
        show(ShareIngestUiState(errorMessage = "读不到这张图，回到原来的 App 再分享一次"))
        composeRule.onNodeWithText("没有收到图片").assertIsDisplayed()
        composeRule.onNodeWithText("关闭").assertIsDisplayed()
        composeRule.onNodeWithText("存入 Shizuku").assertDoesNotExist()
        composeRule.onRoot().captureRoboImage()
    }
}
