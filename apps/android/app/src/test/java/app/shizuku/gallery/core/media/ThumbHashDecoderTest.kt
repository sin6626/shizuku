package app.shizuku.gallery.core.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ThumbHashDecoderTest {
    @Before
    fun setUp() {
        ThumbHashDecoder.clearCache()
    }

    @Test
    fun decodesValidBase64ThumbHashIntoBitmapAndCachesResult() {
        val sampleHash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"
        val first = ThumbHashDecoder.decodeBase64ToBitmap(sampleHash)
        assertNotNull("Valid ThumbHash must decode to non-null Bitmap", first)
        assertTrue("Width must be positive", first!!.width > 0)
        assertTrue("Height must be positive", first.height > 0)
        assertTrue("ThumbHash max dimension should stay compact (<=32px)", first.width <= 32 && first.height <= 32)

        val cached = ThumbHashDecoder.decodeBase64ToBitmap(sampleHash)
        assertSame("Repeated decode of identical ThumbHash should hit LRU cache", first, cached)
    }

    @Test
    fun returnsNullSafelyForBlankMalformedOrTruncatedInput() {
        assertNull(ThumbHashDecoder.decodeBase64ToBitmap(null))
        assertNull(ThumbHashDecoder.decodeBase64ToBitmap(""))
        assertNull(ThumbHashDecoder.decodeBase64ToBitmap("   "))
        assertNull(ThumbHashDecoder.decodeBase64ToBitmap("!!!not-base64!!!"))
        assertNull(ThumbHashDecoder.decodeRgba(byteArrayOf(1, 2, 3)))
        // 5-byte malformed payload claiming hasAlpha=true (bit 23 set) must return null rather than crashing on hash[5]
        assertNull(ThumbHashDecoder.decodeRgba(byteArrayOf(0, 0, 0x80.toByte(), 0, 0)))
        assertEquals(null, ThumbHashDecoder.decodeBase64ToImageBitmap("AQID"))
    }
}
