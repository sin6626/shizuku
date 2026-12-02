package app.shizuku.gallery.core.share

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ShareIntentParserTest {
    @Test
    fun parsesSingleImageAndExtractsSourceUrlFromMixedChineseText() {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "image/jpeg"
            putExtra(Intent.EXTRA_STREAM, Uri.parse("content://media/external/images/media/101"))
            putExtra(
                Intent.EXTRA_TEXT,
                "分享一张蓝白建筑图（https://gallery.example.com/post/42?ref=share）。很好看！",
            )
        }

        val parsed = ShareIntentParser.parse(intent, callingPackage = "com.example.reader")
        assertTrue(parsed.hasImages)
        assertEquals(listOf(Uri.parse("content://media/external/images/media/101")), parsed.uris)
        assertEquals("https://gallery.example.com/post/42?ref=share", parsed.sourceUrl)
        assertEquals("com.example.reader", parsed.sourceApp)
    }

    @Test
    fun parsesMultipleImagesDeduplicatesAndFallsBackToClipData() {
        val uri1 = Uri.parse("content://media/external/images/media/1")
        val uri2 = Uri.parse("content://media/external/images/media/2")
        val uri3 = Uri.parse("content://com.example.gallery.provider/images/3")
        val badUri = Uri.parse("https://evil.example.com/fake-stream.png")

        val intent = Intent(Intent.ACTION_SEND_MULTIPLE).apply {
            type = "image/*"
            putParcelableArrayListExtra(
                Intent.EXTRA_STREAM,
                arrayListOf(uri1, uri2, uri1, badUri),
            )
            clipData = ClipData.newRawUri("img", uri3)
        }

        val parsed = ShareIntentParser.parse(intent)
        assertEquals(listOf(uri1, uri2, uri3), parsed.uris)
        assertNull(parsed.sourceUrl)
    }

    @Test
    fun rejectsFileUrisAndSelfAuthorityContentUris() {
        val filePrivateDb = Uri.parse("file:///data/data/app.shizuku.gallery/databases/shizuku.db")
        val fileExternal = Uri.parse("file:///storage/emulated/0/Pictures/leak.png")
        val selfProvider = Uri.parse("content://app.shizuku.gallery.fileprovider/staged_ingest/secret.png")
        val selfMultiUserProvider =
            Uri.parse("content://0@app.shizuku.gallery.fileprovider/staged_ingest/secret.png")
        val selfBareAuthority = Uri.parse("content://app.shizuku.gallery/private/config")

        val blockedOnlyIntent = Intent(Intent.ACTION_SEND_MULTIPLE).apply {
            type = "image/*"
            putParcelableArrayListExtra(
                Intent.EXTRA_STREAM,
                arrayListOf(
                    filePrivateDb,
                    fileExternal,
                    selfProvider,
                    selfMultiUserProvider,
                    selfBareAuthority,
                ),
            )
            clipData = ClipData.newRawUri("self", selfProvider)
        }

        val blockedParsed = ShareIntentParser.parse(
            intent = blockedOnlyIntent,
            selfPackageName = "app.shizuku.gallery",
        )
        assertFalse(blockedParsed.hasImages)
        assertTrue(blockedParsed.uris.isEmpty())

        // Mixed intent must still allow legitimate external content:// URIs while filtering unsafe ones
        val safeExternal = Uri.parse("content://media/external/images/media/77")
        val mixedIntent = Intent(Intent.ACTION_SEND_MULTIPLE).apply {
            type = "image/*"
            putParcelableArrayListExtra(
                Intent.EXTRA_STREAM,
                arrayListOf(filePrivateDb, selfProvider, safeExternal),
            )
        }
        val mixedParsed = ShareIntentParser.parse(
            intent = mixedIntent,
            selfPackageName = "app.shizuku.gallery",
        )
        assertEquals(listOf(safeExternal), mixedParsed.uris)
    }

    @Test
    fun extractFirstHttpUrlRejectsNonHttpSchemesAndHandlesTrailingParentheses() {
        assertNull(ShareIntentParser.extractFirstHttpUrl("javascript:alert(1) ftp://a.com/x"))
        assertEquals(
            "https://en.wikipedia.org/wiki/Cobalt_(color)",
            ShareIntentParser.extractFirstHttpUrl("See (https://en.wikipedia.org/wiki/Cobalt_(color))."),
        )
    }

    @Test
    fun parseTagDraftSplitsMixedDelimitersAndDeduplicates() {
        assertEquals(
            listOf("极简", "蓝白", "建筑"),
            ShareIntentParser.parseTagDraft("  #极简, 蓝白，#极简   建筑  "),
        )
    }
}
