package app.shizuku.gallery.ui.gallery

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import app.shizuku.gallery.core.network.AdminMediaDto
import coil3.request.CachePolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PrintRequestsTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun sampleMedia(
        id: String = "m_42",
        thumbUrl: String,
        displayUrl: String,
    ) = AdminMediaDto(
        id = id,
        sha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        mediaType = "image",
        mimeType = "image/webp",
        sizeBytes = 100_000L,
        width = 800,
        height = 1000,
        thumbUrl = thumbUrl,
        displayUrl = displayUrl,
        thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI",
        createdAt = 1700000000000L,
        updatedAt = 1700000000000L,
    )

    @Test
    fun cacheKeysIgnorePresignedQueryRotationAndIsolateVariantsAndServers() {
        val first = sampleMedia(
            thumbUrl = "https://r2.example.com/t/m_42.webp?X-Amz-Date=20261209T010000Z&X-Amz-Signature=aaa",
            displayUrl = "https://r2.example.com/d/m_42.webp?X-Amz-Date=20261209T010000Z&X-Amz-Signature=aaa",
        )
        val rotated = sampleMedia(
            thumbUrl = "https://r2.example.com/t/m_42.webp?X-Amz-Date=20261209T020000Z&X-Amz-Signature=bbb",
            displayUrl = "https://r2.example.com/d/m_42.webp?X-Amz-Date=20261209T020000Z&X-Amz-Signature=bbb",
        )

        val thumb1 = thumbRequest(context, "https://gallery.example.com/", first)
        val thumb2 = thumbRequest(context, "https://GALLERY.EXAMPLE.COM", rotated)
        val display1 = displayRequest(context, "https://gallery.example.com", first)
        val display2 = displayRequest(context, "https://gallery.example.com/", rotated)
        val otherServerThumb = thumbRequest(context, "https://other.example.com", first)

        assertEquals(thumb1.memoryCacheKey, thumb2.memoryCacheKey)
        assertEquals(thumb1.diskCacheKey, thumb2.diskCacheKey)
        assertEquals(display1.memoryCacheKey, display2.memoryCacheKey)
        assertEquals(display1.diskCacheKey, display2.diskCacheKey)

        assertNotEquals(thumb1.memoryCacheKey, display1.memoryCacheKey)
        assertEquals(thumb1.memoryCacheKey, display1.placeholderMemoryCacheKey?.key)
        assertNotEquals(thumb1.memoryCacheKey, otherServerThumb.memoryCacheKey)

        assertEquals(CachePolicy.ENABLED, thumb1.memoryCachePolicy)
        assertEquals(CachePolicy.ENABLED, thumb1.diskCachePolicy)
        assertEquals(CachePolicy.ENABLED, display1.memoryCachePolicy)
        assertEquals(CachePolicy.ENABLED, display1.diskCachePolicy)
    }
}
