package app.shizuku.gallery.core.media

import android.graphics.Bitmap
import android.util.Base64
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

data class DecodedThumbHash(
    val width: Int,
    val height: Int,
    val rgba: ByteArray,
)

/**
 * Pure-Kotlin ThumbHash decoder (Evan Wallace reference algorithm) with bounded LruCache.
 * Decodes compact Base64 ThumbHash strings into instant zero-spinner placeholders without
 * pulling extra native/third-party libraries into the APK.
 */
object ThumbHashDecoder {
    private const val MAX_CACHE_ENTRIES = 256
    private val bitmapCache = LruCache<String, Bitmap>(MAX_CACHE_ENTRIES)

    fun decodeBase64ToImageBitmap(base64: String?): ImageBitmap? =
        decodeBase64ToBitmap(base64)?.asImageBitmap()

    fun decodeBase64ToBitmap(base64: String?): Bitmap? {
        val key = base64?.trim().orEmpty()
        if (key.isEmpty()) {
            return null
        }
        bitmapCache.get(key)?.let { return it }

        val bytes = try {
            Base64.decode(key, Base64.DEFAULT)
        } catch (_: Throwable) {
            return null
        }
        val decoded = decodeRgba(bytes) ?: return null
        val pixels = IntArray(decoded.width * decoded.height)
        val rgba = decoded.rgba
        var src = 0
        for (i in pixels.indices) {
            val r = rgba[src++].toInt() and 0xFF
            val g = rgba[src++].toInt() and 0xFF
            val b = rgba[src++].toInt() and 0xFF
            val a = rgba[src++].toInt() and 0xFF
            pixels[i] = (a shl 24) or (r shl 16) or (g shl 8) or b
        }
        val bitmap = Bitmap.createBitmap(decoded.width, decoded.height, Bitmap.Config.ARGB_8888)
        bitmap.setPixels(pixels, 0, decoded.width, 0, 0, decoded.width, decoded.height)
        bitmapCache.put(key, bitmap)
        return bitmap
    }

    fun decodeRgba(hash: ByteArray): DecodedThumbHash? {
        if (hash.size < 5) {
            return null
        }
        val header24 = (hash[0].toInt() and 0xFF) or
            ((hash[1].toInt() and 0xFF) shl 8) or
            ((hash[2].toInt() and 0xFF) shl 16)
        val header16 = (hash[3].toInt() and 0xFF) or
            ((hash[4].toInt() and 0xFF) shl 8)

        val lDc = (header24 and 63) / 63.0f
        val pDc = ((header24 shr 6) and 63) / 31.5f - 1.0f
        val qDc = ((header24 shr 12) and 63) / 31.5f - 1.0f
        val lScale = ((header24 shr 18) and 31) / 31.0f
        val hasAlpha = (header24 shr 23) != 0
        if (hasAlpha && hash.size < 6) {
            return null
        }
        val pScale = ((header16 shr 3) and 63) / 63.0f
        val qScale = ((header16 shr 9) and 63) / 63.0f
        val isLandscape = (header16 shr 15) != 0
        val lx = max(3, if (isLandscape) (if (hasAlpha) 5 else 7) else (header16 and 7))
        val ly = max(3, if (isLandscape) (header16 and 7) else (if (hasAlpha) 5 else 7))
        val aDc = if (hasAlpha) ((hash[5].toInt() and 15) / 15.0f) else 1.0f
        val aScale = if (hasAlpha) (((hash[5].toInt() shr 4) and 15) / 15.0f) else 0.0f

        val acStart = if (hasAlpha) 6 else 5
        var acIndex = 0
        fun decodeChannel(nx: Int, ny: Int, scale: Float): FloatArray {
            val ac = mutableListOf<Float>()
            for (cy in 0 until ny) {
                var cx = if (cy > 0) 0 else 1
                while (cx * ny < nx * (ny - cy)) {
                    val byteIdx = acStart + (acIndex shr 1)
                    val nibble = if (byteIdx < hash.size) {
                        ((hash[byteIdx].toInt() and 0xFF) shr ((acIndex and 1) shl 2)) and 15
                    } else {
                        7
                    }
                    ac.add((nibble / 7.5f - 1.0f) * scale)
                    acIndex++
                    cx++
                }
            }
            return ac.toFloatArray()
        }

        val lAc = decodeChannel(lx, ly, lScale)
        val pAc = decodeChannel(3, 3, pScale * 1.25f)
        val qAc = decodeChannel(3, 3, qScale * 1.25f)
        val aAc = if (hasAlpha) decodeChannel(5, 5, aScale) else FloatArray(0)

        val ratio = approxAspectRatio(hash)
        val w = (if (ratio > 1.0f) 32.0f else 32.0f * ratio).roundToInt().coerceAtLeast(1)
        val h = (if (ratio > 1.0f) 32.0f / ratio else 32.0f).roundToInt().coerceAtLeast(1)
        val rgba = ByteArray(w * h * 4)

        val fx = FloatArray(max(lx, 5))
        val fy = FloatArray(max(ly, 5))
        var out = 0
        for (y in 0 until h) {
            for (x in 0 until w) {
                var l = lDc
                var p = pDc
                var q = qDc
                var a = aDc

                for (cx in 0 until max(lx, if (hasAlpha) 5 else 3)) {
                    fx[cx] = cos(PI / w * (x + 0.5) * cx).toFloat()
                }
                for (cy in 0 until max(ly, if (hasAlpha) 5 else 3)) {
                    fy[cy] = cos(PI / h * (y + 0.5) * cy).toFloat()
                }

                var j = 0
                for (cy in 0 until ly) {
                    val fy2 = fy[cy] * 2.0f
                    var cx = if (cy > 0) 0 else 1
                    while (cx * ly < lx * (ly - cy)) {
                        l += lAc[j++] * fx[cx] * fy2
                        cx++
                    }
                }

                j = 0
                for (cy in 0 until 3) {
                    val fy2 = fy[cy] * 2.0f
                    var cx = if (cy > 0) 0 else 1
                    while (cx < 3 - cy) {
                        val f = fx[cx] * fy2
                        p += pAc[j] * f
                        q += qAc[j] * f
                        j++
                        cx++
                    }
                }

                if (hasAlpha) {
                    j = 0
                    for (cy in 0 until 5) {
                        val fy2 = fy[cy] * 2.0f
                        var cx = if (cy > 0) 0 else 1
                        while (cx < 5 - cy) {
                            a += aAc[j++] * fx[cx] * fy2
                            cx++
                        }
                    }
                }

                val b = l - (2.0f / 3.0f) * p
                val r = (3.0f * l - b + q) / 2.0f
                val g = r - q
                rgba[out++] = (max(0.0f, min(1.0f, r)) * 255.0f).roundToInt().toByte()
                rgba[out++] = (max(0.0f, min(1.0f, g)) * 255.0f).roundToInt().toByte()
                rgba[out++] = (max(0.0f, min(1.0f, b)) * 255.0f).roundToInt().toByte()
                rgba[out++] = (max(0.0f, min(1.0f, a)) * 255.0f).roundToInt().toByte()
            }
        }
        return DecodedThumbHash(width = w, height = h, rgba = rgba)
    }

    private fun approxAspectRatio(hash: ByteArray): Float {
        val header = hash[3].toInt() and 0xFF
        val hasAlpha = (hash[2].toInt() and 0x80) != 0
        val isLandscape = (hash[4].toInt() and 0x80) != 0
        val lx = if (isLandscape) (if (hasAlpha) 5 else 7) else (header and 7)
        val ly = if (isLandscape) (header and 7) else (if (hasAlpha) 5 else 7)
        if (ly == 0) {
            return 1.0f
        }
        return lx.toFloat() / ly.toFloat()
    }

    fun clearCache() {
        bitmapCache.evictAll()
    }
}
