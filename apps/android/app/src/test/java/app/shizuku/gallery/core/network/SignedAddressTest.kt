package app.shizuku.gallery.core.network

import org.junit.Assert.assertEquals
import org.junit.Test

class SignedAddressTest {
    private fun signed(at: String, file: String = "thumbs/a.webp", signature: String = at) =
        "https://x.r2.cloudflarestorage.com/private/$file?X-Amz-Date=20261204T${at}Z&X-Amz-Expires=900&X-Amz-Signature=$signature"

    @Test
    fun anAddressThatStillWorksIsKept() {
        assertEquals(signed("120000"), steadyAddress(known = signed("120000"), fresh = signed("121000")))
    }

    @Test
    fun anAddressAboutToRunOutIsReplaced() {
        assertEquals(signed("121430"), steadyAddress(known = signed("120000"), fresh = signed("121430")))
        assertEquals(signed("130000"), steadyAddress(known = signed("120000"), fresh = signed("130000")))
    }

    @Test
    fun anotherFileOrAnUnsignedAddressIsTakenAsItComes() {
        val moved = signed("120100", file = "thumbs/b.webp")
        assertEquals(moved, steadyAddress(known = signed("120000"), fresh = moved))
        assertEquals("/_mock-s3/t.webp?sig=2", steadyAddress("/_mock-s3/t.webp?sig=1", "/_mock-s3/t.webp?sig=2"))
        val broken = signed("12:00")
        assertEquals(signed("120000"), steadyAddress(known = broken, fresh = signed("120000")))
    }
}
