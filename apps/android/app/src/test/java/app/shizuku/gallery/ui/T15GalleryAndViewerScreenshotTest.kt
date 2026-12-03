package app.shizuku.gallery.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.queue.PendingUploadEntity
import app.shizuku.gallery.core.queue.UploadQueueKind
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.ui.gallery.GalleryTab
import app.shizuku.gallery.ui.gallery.GalleryUiState
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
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
class T15GalleryAndViewerScreenshotTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun captureT15GalleryMasonryHome() {
        val sampleItems = sampleGalleryItems()
        val bitmaps = sampleArtworkBitmaps()
        val pendingItems = listOf(
            samplePendingUpload("up_1"),
            samplePendingUpload("up_2"),
        )

        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = GalleryUiState(
                        config = ShizukuConfig(
                            serverBaseUrl = "https://gallery.example.com",
                            apiToken = "shz_preview_token",
                        ),
                        configLoaded = true,
                        activeTab = GalleryTab.GALLERY,
                        mediaItems = sampleItems,
                        collections = sampleCollections(),
                        pendingUploads = pendingItems,
                        previewBitmaps = bitmaps,
                    ),
                )
            }
        }

        composeRule.onNodeWithText("Shizuku").assertIsDisplayed()
        composeRule.onNodeWithText("待同步 2").assertIsDisplayed()
        composeRule.onNodeWithText("GIF").assertIsDisplayed()
        composeRule.onNodeWithText("图库").assertIsDisplayed()
        composeRule.onNodeWithText("合集").assertIsDisplayed()

        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun captureT15FullscreenMediaViewer() {
        val sampleItems = sampleGalleryItems()
        val bitmaps = sampleArtworkBitmaps()

        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = GalleryUiState(
                        config = ShizukuConfig(
                            serverBaseUrl = "https://gallery.example.com",
                            apiToken = "shz_preview_token",
                        ),
                        configLoaded = true,
                        activeTab = GalleryTab.GALLERY,
                        mediaItems = sampleItems,
                        collections = sampleCollections(),
                        viewerMediaId = "m1",
                        previewBitmaps = bitmaps,
                    ),
                )
            }
        }

        composeRule.onNodeWithText("返回").assertIsDisplayed()
        composeRule.onNodeWithText("1 / 6").assertIsDisplayed()
        composeRule.onNodeWithText("克莱因蓝建筑光影").assertIsDisplayed()
        composeRule.onNodeWithText("已公开").assertIsDisplayed()
        composeRule.onNodeWithText("一键转发").assertIsDisplayed()
        composeRule.onNodeWithText("复制链接").assertIsDisplayed()

        composeRule.onRoot().captureRoboImage()
    }

    private fun sampleGalleryItems(): List<AdminMediaDto> = listOf(
        sampleMedia(
            id = "m1",
            title = "克莱因蓝建筑光影",
            width = 1200,
            height = 1560,
            sizeBytes = 1_840_000L,
            visibility = "public",
            mediaType = "image",
            mimeType = "image/webp",
            ocrText = "GALLERY WHITE · COBALT STUDY 2026",
            tags = listOf("蓝白", "建筑", "光影"),
        ),
        sampleMedia(
            id = "m2",
            title = "静物几何构图",
            width = 1600,
            height = 1280,
            sizeBytes = 940_000L,
            visibility = "public",
            mediaType = "image",
            mimeType = "image/png",
        ),
        sampleMedia(
            id = "m3",
            title = "水滴动效循环",
            width = 960,
            height = 960,
            sizeBytes = 680_000L,
            visibility = "private",
            mediaType = "gif",
            mimeType = "image/gif",
        ),
        sampleMedia(
            id = "m4",
            title = "竖版海报排版",
            width = 1080,
            height = 1520,
            sizeBytes = 1_320_000L,
            visibility = "private",
            mediaType = "image",
            mimeType = "image/webp",
        ),
        sampleMedia(
            id = "m5",
            title = "极简瓷器纹理",
            width = 1200,
            height = 1380,
            sizeBytes = 1_120_000L,
            visibility = "public",
            mediaType = "image",
            mimeType = "image/jpeg",
        ),
        sampleMedia(
            id = "m6",
            title = "白色画室窗景",
            width = 1440,
            height = 1440,
            sizeBytes = 1_050_000L,
            visibility = "private",
            mediaType = "image",
            mimeType = "image/webp",
        ),
    )

    private fun sampleMedia(
        id: String,
        title: String,
        width: Int,
        height: Int,
        sizeBytes: Long,
        visibility: String,
        mediaType: String,
        mimeType: String,
        ocrText: String = "",
        tags: List<String> = listOf("极简"),
    ): AdminMediaDto = AdminMediaDto(
        id = id,
        sha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        mediaType = mediaType,
        mimeType = mimeType,
        sizeBytes = sizeBytes,
        width = width,
        height = height,
        thumbUrl = "https://cdn.example.com/$id/thumb.webp",
        displayUrl = "https://cdn.example.com/$id/display.webp",
        thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI",
        title = title,
        note = "画册构图参考",
        ocrText = ocrText,
        ocrStatus = if (ocrText.isNotEmpty()) "done" else "skipped",
        visibility = visibility,
        publicSynced = visibility == "public",
        tags = tags,
        collectionIds = listOf("c1"),
        createdAt = 1700000000000L,
        updatedAt = 1700000000000L,
    )

    private fun sampleCollections(): List<AdminCollectionDto> = listOf(
        AdminCollectionDto(
            id = "c1",
            slug = "cobalt-study",
            name = "蓝白研究",
            visibility = "public",
            mediaCount = 18,
            createdAt = 1700000000000L,
            updatedAt = 1700000000000L,
        ),
        AdminCollectionDto(
            id = "c2",
            slug = "still-life",
            name = "静物构图",
            visibility = "private",
            mediaCount = 9,
            createdAt = 1700000000000L,
            updatedAt = 1700000000000L,
        ),
    )

    private fun samplePendingUpload(id: String): PendingUploadEntity = PendingUploadEntity(
        id = id,
        ingestKind = UploadQueueKind.LOCAL_IMAGE,
        localUri = "file:///tmp/$id.webp",
        remoteUrl = null,
        mimeType = "image/webp",
        sourceUrl = null,
        sourceApp = "share",
        title = null,
        note = null,
        visibility = "private",
        collectionIdsJson = "[]",
        tagsJson = "[]",
        ocrText = null,
        ocrStatus = "pending",
        status = UploadQueueStatus.PENDING,
        attemptCount = 0,
        remoteMediaId = null,
        lastErrorCode = null,
        lastErrorMessage = null,
        createdAt = 1700000000000L,
        updatedAt = 1700000000000L,
    )

    private fun sampleArtworkBitmaps(): Map<String, ImageBitmap> = mapOf(
        "m1" to drawArtwork(360, 468, style = 0).asImageBitmap(),
        "m2" to drawArtwork(400, 320, style = 1).asImageBitmap(),
        "m3" to drawArtwork(320, 320, style = 2).asImageBitmap(),
        "m4" to drawArtwork(324, 456, style = 3).asImageBitmap(),
        "m5" to drawArtwork(360, 414, style = 4).asImageBitmap(),
        "m6" to drawArtwork(360, 360, style = 5).asImageBitmap(),
    )

    private fun drawArtwork(width: Int, height: Int, style: Int): Bitmap {
        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val w = width.toFloat()
        val h = height.toFloat()

        when (style) {
            0 -> {
                paint.color = Color.parseColor("#EEF3FC")
                canvas.drawRect(0f, 0f, w, h, paint)
                paint.color = Color.WHITE
                canvas.drawRoundRect(RectF(w * 0.12f, h * 0.12f, w * 0.88f, h * 0.88f), 28f, 28f, paint)
                paint.color = Color.parseColor("#1D4ED8")
                canvas.drawCircle(w * 0.5f, h * 0.44f, w * 0.24f, paint)
                paint.color = Color.parseColor("#DBEAFE")
                canvas.drawRoundRect(RectF(w * 0.24f, h * 0.72f, w * 0.76f, h * 0.78f), 12f, 12f, paint)
            }

            1 -> {
                paint.color = Color.parseColor("#F5F6FA")
                canvas.drawRect(0f, 0f, w, h, paint)
                paint.color = Color.parseColor("#BFDBFE")
                canvas.drawRoundRect(RectF(w * 0.1f, h * 0.16f, w * 0.54f, h * 0.84f), 24f, 24f, paint)
                paint.color = Color.WHITE
                canvas.drawRoundRect(RectF(w * 0.46f, h * 0.24f, w * 0.9f, h * 0.76f), 24f, 24f, paint)
                paint.color = Color.parseColor("#1D4ED8")
                canvas.drawCircle(w * 0.68f, h * 0.5f, h * 0.14f, paint)
            }

            2 -> {
                paint.color = Color.parseColor("#EDF3FD")
                canvas.drawRect(0f, 0f, w, h, paint)
                paint.color = Color.WHITE
                canvas.drawCircle(w * 0.5f, h * 0.5f, w * 0.36f, paint)
                paint.color = Color.parseColor("#2563EB")
                canvas.drawCircle(w * 0.5f, h * 0.5f, w * 0.2f, paint)
                paint.color = Color.parseColor("#93C5FD")
                canvas.drawCircle(w * 0.66f, h * 0.34f, w * 0.08f, paint)
            }

            3 -> {
                paint.color = Color.parseColor("#F3F6FD")
                canvas.drawRect(0f, 0f, w, h, paint)
                val barW = w * 0.21f
                paint.color = Color.parseColor("#BFDBFE")
                canvas.drawRoundRect(RectF(w * 0.12f, h * 0.16f, w * 0.12f + barW, h * 0.84f), 16f, 16f, paint)
                paint.color = Color.WHITE
                canvas.drawRoundRect(RectF(w * 0.395f, h * 0.16f, w * 0.395f + barW, h * 0.84f), 16f, 16f, paint)
                paint.color = Color.parseColor("#1D4ED8")
                canvas.drawRoundRect(RectF(w * 0.67f, h * 0.16f, w * 0.67f + barW, h * 0.84f), 16f, 16f, paint)
            }

            4 -> {
                paint.color = Color.parseColor("#F5F5F7")
                canvas.drawRect(0f, 0f, w, h, paint)
                paint.color = Color.WHITE
                canvas.drawRoundRect(RectF(w * 0.14f, h * 0.14f, w * 0.86f, h * 0.62f), 26f, 26f, paint)
                paint.color = Color.parseColor("#1D4ED8")
                canvas.drawRoundRect(RectF(w * 0.26f, h * 0.28f, w * 0.74f, h * 0.48f), 18f, 18f, paint)
                paint.color = Color.parseColor("#DBEAFE")
                canvas.drawRoundRect(RectF(w * 0.14f, h * 0.7f, w * 0.62f, h * 0.84f), 18f, 18f, paint)
            }

            else -> {
                paint.color = Color.parseColor("#EFF4FC")
                canvas.drawRect(0f, 0f, w, h, paint)
                paint.color = Color.WHITE
                canvas.drawRoundRect(RectF(w * 0.12f, h * 0.12f, w * 0.88f, h * 0.88f), 28f, 28f, paint)
                paint.color = Color.parseColor("#DBEAFE")
                canvas.drawCircle(w * 0.42f, h * 0.44f, w * 0.22f, paint)
                paint.color = Color.parseColor("#1D4ED8")
                canvas.drawCircle(w * 0.6f, h * 0.58f, w * 0.15f, paint)
            }
        }
        return bmp
    }
}
