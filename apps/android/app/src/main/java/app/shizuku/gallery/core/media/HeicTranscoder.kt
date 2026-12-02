package app.shizuku.gallery.core.media

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.os.Build
import app.shizuku.gallery.core.network.ShizukuApiException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

data class TranscodedImage(
    val file: File,
    val mimeType: String,
    val isTemporaryOutput: Boolean,
)

interface ImageTranscoder {
    suspend fun transcodeIfNeeded(
        sourceFile: File,
        mimeType: String,
        outputDir: File,
    ): TranscodedImage
}

object PassThroughImageTranscoder : ImageTranscoder {
    override suspend fun transcodeIfNeeded(
        sourceFile: File,
        mimeType: String,
        outputDir: File,
    ): TranscodedImage = TranscodedImage(
        file = sourceFile,
        mimeType = mimeType,
        isTemporaryOutput = false,
    )
}

/**
 * Hardware-backed HEIC/HEIF -> WebP/JPEG transcoder powered by Android API 28+ ImageDecoder.
 * Non-HEIC inputs (JPEG, PNG, WebP, GIF) pass through untouched with zero re-encoding overhead.
 */
class AndroidHeicTranscoder(
    private val quality: Int = DEFAULT_QUALITY,
    private val maxLongEdgePx: Int = MAX_LONG_EDGE_PX,
) : ImageTranscoder {

    override suspend fun transcodeIfNeeded(
        sourceFile: File,
        mimeType: String,
        outputDir: File,
    ): TranscodedImage {
        val normalized = mimeType.trim().lowercase()
        if (!isHeicOrHeif(normalized, sourceFile.name)) {
            return TranscodedImage(
                file = sourceFile,
                mimeType = normalized,
                isTemporaryOutput = false,
            )
        }

        return withContext(Dispatchers.IO) {
            if (!outputDir.exists()) {
                outputDir.mkdirs()
            }

            val useWebp = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            val targetMime = if (useWebp) "image/webp" else "image/jpeg"
            val targetExt = if (useWebp) "webp" else "jpg"
            val outputFile = File(outputDir, "transcoded_${UUID.randomUUID()}.$targetExt")

            var decodedBitmap: Bitmap? = null
            try {
                val source = ImageDecoder.createSource(sourceFile)
                decodedBitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                    val width = info.size.width
                    val height = info.size.height
                    val longest = maxOf(width, height)
                    if (longest > maxLongEdgePx && longest > 0) {
                        val scale = maxLongEdgePx.toFloat() / longest.toFloat()
                        decoder.setTargetSize(
                            (width * scale).toInt().coerceAtLeast(1),
                            (height * scale).toInt().coerceAtLeast(1),
                        )
                    }
                }

                val format = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    Bitmap.CompressFormat.WEBP_LOSSY
                } else {
                    Bitmap.CompressFormat.JPEG
                }

                FileOutputStream(outputFile).use { out ->
                    val ok = decodedBitmap.compress(format, quality, out)
                    if (!ok) {
                        throw ShizukuApiException(
                            httpStatus = 415,
                            code = "UNSUPPORTED_MEDIA_TYPE",
                            message = "HEIC 转码输出失败",
                        )
                    }
                    out.flush()
                }

                TranscodedImage(
                    file = outputFile,
                    mimeType = targetMime,
                    isTemporaryOutput = true,
                )
            } catch (cancelled: CancellationException) {
                outputFile.delete()
                throw cancelled
            } catch (err: ShizukuApiException) {
                outputFile.delete()
                throw err
            } catch (err: Exception) {
                outputFile.delete()
                throw ShizukuApiException(
                    httpStatus = 415,
                    code = "UNSUPPORTED_MEDIA_TYPE",
                    message = "HEIC 硬件转码失败：${err.message.orEmpty()}",
                    cause = err,
                )
            } finally {
                decodedBitmap?.recycle()
            }
        }
    }

    companion object {
        const val DEFAULT_QUALITY = 90
        const val MAX_LONG_EDGE_PX = 4096

        private val HEIC_MIME_TYPES = setOf(
            "image/heic",
            "image/heif",
            "image/heic-sequence",
            "image/heif-sequence",
        )

        fun isHeicOrHeif(mimeType: String, fileName: String? = null): Boolean {
            val normalizedMime = mimeType.trim().lowercase()
            if (normalizedMime in HEIC_MIME_TYPES) {
                return true
            }
            val lowerName = fileName?.trim()?.lowercase().orEmpty()
            return lowerName.endsWith(".heic") || lowerName.endsWith(".heif")
        }
    }
}
