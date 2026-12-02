package app.shizuku.gallery.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.test.assertIsDisplayed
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

    @Test
    fun captureT14ShareIngestHalfSheet() {
        val sampleThumb = createSampleArtworkBitmap().asImageBitmap()

        composeRule.setContent {
            ShizukuTheme {
                ShareIngestSheet(
                    state = ShareIngestUiState(
                        images = listOf(
                            ShareImagePreviewItem(
                                id = "share_0",
                                previewUri = "file:///tmp/sample.heic",
                                mimeType = "image/heic",
                                width = 3024,
                                height = 4032,
                                sizeBytes = 1_850_000L,
                                previewBitmap = sampleThumb,
                            ),
                        ),
                        ocrBadge = ShareOcrBadgeState.Recognized(charCount = 38),
                        visibility = MediaVisibility.PRIVATE,
                        collections = listOf(
                            ShareCollectionOption(id = "col_1", name = "蓝白研究"),
                            ShareCollectionOption(id = "col_2", name = "静物构图"),
                            ShareCollectionOption(id = "col_3", name = "界面灵感"),
                        ),
                        selectedCollectionIds = setOf("col_1"),
                        tagsDraft = "极简 蓝白 海报",
                        sourceUrlDraft = "https://gallery.example.com/post/42",
                        noteDraft = "周末画册配色参考",
                    ),
                    onDismiss = {},
                    onToggleVisibility = {},
                    onToggleCollection = {},
                    onSelectUnorganized = {},
                    onTagsChange = {},
                    onSourceUrlChange = {},
                    onNoteChange = {},
                    onSubmit = {},
                )
            }
        }

        composeRule.onNodeWithText("收到 1 张图片").assertIsDisplayed()
        composeRule.onNodeWithText("默认私密").assertIsDisplayed()
        composeRule.onNodeWithText("端侧 OCR 已识别 38 字").assertIsDisplayed()
        composeRule.onNodeWithText("蓝白研究").assertIsDisplayed()
        composeRule.onNodeWithText("存入 Shizuku").assertIsDisplayed()

        composeRule.onRoot().captureRoboImage()
    }

    private fun createSampleArtworkBitmap(): Bitmap {
        val bmp = Bitmap.createBitmap(240, 240, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)

        paint.color = Color.parseColor("#F3F6FD")
        canvas.drawRect(0f, 0f, 240f, 240f, paint)

        paint.color = Color.WHITE
        canvas.drawRoundRect(RectF(28f, 34f, 212f, 174f), 22f, 22f, paint)

        paint.color = Color.parseColor("#DBEAFE")
        canvas.drawRoundRect(RectF(56f, 188f, 184f, 206f), 9f, 9f, paint)

        paint.color = Color.parseColor("#1D4ED8")
        canvas.drawCircle(120f, 104f, 44f, paint)
        return bmp
    }
}
