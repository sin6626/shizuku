package app.shizuku.gallery.ui

import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.queue.PendingUploadEntity
import app.shizuku.gallery.core.queue.UploadQueueKind
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.ui.gallery.GalleryUiState
import app.shizuku.gallery.ui.share.ShareCollectionOption
import app.shizuku.gallery.ui.share.ShareImagePreviewItem
import app.shizuku.gallery.ui.share.ShareIngestUiState
import app.shizuku.gallery.ui.share.ShareOcrBadgeState
import org.junit.Assert.assertTrue

/** A real wall for the screenshot tests. Credits are in `resources/prints/CREDITS.md`. */
internal object SampleWall {
    private data class Print(
        val file: String,
        val title: String,
        val width: Int,
        val height: Int,
        val thumbhash: String,
        val isPublic: Boolean = false,
        val isGif: Boolean = false,
    )

    private val prints = listOf(
        Print("flowers", "粉色背景的花瓶", 900, 1208, "pkkGFQL0eHp25hh3iIKbl5twuwvI", isPublic = true),
        Print("venice", "安康圣母教堂门廊", 480, 353, "avgJLYSGd3hvhXZxeUiHdodghQkW"),
        Print("fuji", "山下白雨", 480, 322, "XhgSDYR5h3iPd3hnh0eGhUeZUGQI", isPublic = true),
        Print("spiraea", "假升麻", 420, 610, "pKYFFQIHhlapN3lYaXaYaAdWc1A1"),
        Print("sunflowers", "向日葵", 480, 335, "WOgFLYhgR1jaeGW7aXmLeCdngGMG", isGif = true),
        Print("bridge", "驹形堂吾妻桥", 420, 657, "3vcFDAKmCHUWpm3GJ0fzSVfPZQ=="),
        Print("apples", "苹果与梨", 480, 374, "FykGJYQ+aYijh2iGiPh5iHhwZQZn"),
        Print("bouquet", "中国花瓶里的花束", 420, 549, "FFkCDQIxx3F/hDbHWHHfZ5GAWm/X", isPublic = true),
        Print("olives", "橄榄树", 480, 382, "2wgKFoZoiXiPiIiMd1d4V4d4Z4B4CLg="),
    )

    val media: List<AdminMediaDto> = prints.map { print ->
        AdminMediaDto(
            id = print.file,
            sha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            mediaType = if (print.isGif) "gif" else "image",
            mimeType = if (print.isGif) "image/gif" else "image/webp",
            sizeBytes = 1_840_000L,
            width = print.width,
            height = print.height,
            thumbUrl = "https://media.example.com/${print.file}/thumb.webp",
            displayUrl = "https://media.example.com/${print.file}/display.webp",
            thumbhash = print.thumbhash,
            title = print.title,
            note = if (print.file == "flowers") "客厅那面墙的配色" else null,
            ocrText = if (print.file == "flowers") "ODILON REDON" else "",
            ocrStatus = "done",
            visibility = if (print.isPublic) "public" else "private",
            publicSynced = print.isPublic,
            tags = listOf("静物", "花"),
            collectionIds = listOf("c1"),
            createdAt = 1700000000000L,
            updatedAt = 1700000000000L,
        )
    }

    val collections: List<AdminCollectionDto> = listOf(
        collection("c1", "花与静物", 18, isPublic = true),
        collection("c2", "浮世绘", 42),
        collection("c3", "海边", 7),
        collection("c4", "界面灵感", 63),
    )

    val state: GalleryUiState
        get() = GalleryUiState(
            config = ShizukuConfig(serverBaseUrl = "https://gallery.example.com", apiToken = "shz_preview_token"),
            configLoaded = true,
            mediaItems = media,
            collections = collections,
            previewBitmaps = media.associate { it.id to print(it.id) },
        )

    fun print(name: String): ImageBitmap =
        checkNotNull(SampleWall::class.java.getResourceAsStream("/prints/$name.jpg")) { "Missing print: $name" }
            .use { checkNotNull(BitmapFactory.decodeStream(it)) { "Unreadable print: $name" } }
            .asImageBitmap()

    /** A picture just copied and staged, as the ingest sheet shows it. */
    fun received(name: String): ShareImagePreviewItem {
        val bitmap = print(name)
        return ShareImagePreviewItem(
            id = name,
            previewUri = "file:///tmp/$name.png",
            mimeType = "image/png",
            width = bitmap.width,
            height = bitmap.height,
            sizeBytes = 1_240_000L,
            previewBitmap = bitmap,
        )
    }

    /** The sheet a paste opens on the main wall: one picture, nothing filled in yet. */
    val pasted: ShareIngestUiState
        get() = ShareIngestUiState(
            images = listOf(received("bridge")),
            ocrBadge = ShareOcrBadgeState.Recognized(charCount = 0),
            collections = collections.map { ShareCollectionOption(id = it.id, name = it.name) },
        )

    fun upload(id: String, status: String, error: String? = null): PendingUploadEntity = PendingUploadEntity(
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
        status = status,
        attemptCount = if (status == UploadQueueStatus.FAILED) 3 else 0,
        remoteMediaId = null,
        lastErrorCode = null,
        lastErrorMessage = error,
        createdAt = 1700000000000L,
        updatedAt = 1700000000000L,
    )

    private fun collection(id: String, name: String, count: Int, isPublic: Boolean = false) = AdminCollectionDto(
        id = id,
        slug = id,
        name = name,
        visibility = if (isPublic) "public" else "private",
        mediaCount = count,
        createdAt = 1700000000000L,
        updatedAt = 1700000000000L,
    )
}

/** Laid-out size, not the invisible padding the framework adds around small targets. */
internal fun ComposeContentTestRule.assertTouchTargetsAtLeast44dp() {
    val tappable = SemanticsMatcher("can be tapped") { it.config.getOrNull(SemanticsActions.OnClick) != null }
    val minimum = 44 * density.density
    onAllNodes(tappable).fetchSemanticsNodes().forEach { node ->
        assertTrue(
            "Touch target ${node.config} is only ${node.size.width / density.density} x ${node.size.height / density.density} dp",
            node.size.width >= minimum - 1 && node.size.height >= minimum - 1,
        )
    }
}

/** On screen and not cut short: no ellipsis, no letters past its edge. Words inside a button need [useUnmergedTree]. */
internal fun ComposeContentTestRule.assertTextWhole(text: String, useUnmergedTree: Boolean = false) {
    val node = onNodeWithText(text, useUnmergedTree = useUnmergedTree).assertIsDisplayed().fetchSemanticsNode()
    val layouts = mutableListOf<TextLayoutResult>()
    node.config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts)
    val layout = layouts.single()
    assertTrue(
        "\"$text\" is cut short: lines=${layout.lineCount} ellipsized=${layout.isLineEllipsized(0)} " +
            "size=${layout.size} paragraph=${layout.multiParagraph.width}x${layout.multiParagraph.height} " +
            "exceeded=${layout.multiParagraph.didExceedMaxLines} max=${layout.layoutInput.constraints}",
        layout.lineCount == 1 && !layout.isLineEllipsized(0),
    )
}
