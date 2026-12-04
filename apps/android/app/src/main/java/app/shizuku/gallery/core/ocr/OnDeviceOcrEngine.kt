package app.shizuku.gallery.core.ocr

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File

sealed interface OcrResult {
    data class Completed(val text: String) : OcrResult {
        val charCount: Int
            get() = text.count { !it.isWhitespace() }
    }

    data class Pending(val reason: String) : OcrResult

    data object Skipped : OcrResult
}

/** [OcrResult.Pending.reason] in words for the person holding the phone. */
fun ocrReasonText(reason: String): String = when {
    "download" in reason -> "识别组件还在下载，稍后再试"
    reason == OCR_TIMEOUT -> "识别超时，稍后再试"
    "SERVICE_" in reason || "not available" in reason -> "这台手机没有 Google 服务，识别不了"
    else -> "没能认出图里的字，稍后再试"
}

private const val OCR_TIMEOUT = "ocr_timeout"

interface OnDeviceOcrEngine {
    suspend fun recognize(file: File, mimeType: String): OcrResult
}

object NoOpPendingOcrEngine : OnDeviceOcrEngine {
    override suspend fun recognize(file: File, mimeType: String): OcrResult =
        OcrResult.Pending("ocr_disabled")
}

object OcrTextCleaner {
    private const val MAX_OCR_LENGTH = 100_000
    private val MULTI_SPACE_REGEX = Regex("""[ \t]+""")
    private val MULTI_NEWLINE_REGEX = Regex("""\n{3,}""")

    fun clean(raw: String): String {
        val normalized = raw
            .replace("\r\n", "\n")
            .replace('\r', '\n')
            .lines()
            .map { line -> MULTI_SPACE_REGEX.replace(line.trim(), " ") }
            .joinToString("\n")
            .let { MULTI_NEWLINE_REGEX.replace(it, "\n\n") }
            .trim()
        return if (normalized.length > MAX_OCR_LENGTH) {
            normalized.substring(0, MAX_OCR_LENGTH)
        } else {
            normalized
        }
    }
}

/**
 * Unbundled Google Play Services ML Kit Chinese + Latin offline OCR engine.
 * Supports static images and GIF first-frame decoding; if the dynamic module is unavailable or
 * not yet downloaded, gracefully degrades to [OcrResult.Pending] without blocking upload.
 */
class MlKitChineseOcrEngine(
    private val appContext: Context,
    private val timeoutMs: Long = DEFAULT_TIMEOUT_MS,
) : OnDeviceOcrEngine {

    override suspend fun recognize(file: File, mimeType: String): OcrResult {
        if (!file.isFile || file.length() <= 0L) {
            return OcrResult.Pending("missing_source_file")
        }

        return withContext(Dispatchers.IO) {
            val recognizer = try {
                TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Throwable) {
                return@withContext OcrResult.Pending(err.message ?: "mlkit_client_unavailable")
            }

            try {
                val rawText = withTimeoutOrNull(timeoutMs) {
                    if (mimeType.equals("image/gif", ignoreCase = true)) {
                        recognizeGifFirstFrame(file, recognizer)
                    } else {
                        val image = InputImage.fromFilePath(appContext, Uri.fromFile(file))
                        recognizer.process(image).await().text
                    }
                } ?: return@withContext OcrResult.Pending(OCR_TIMEOUT)
                OcrResult.Completed(OcrTextCleaner.clean(rawText))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Throwable) {
                // Unbundled dynamic module not installed / GMS unavailable: degrade safely
                OcrResult.Pending(err.message ?: err.javaClass.simpleName)
            } finally {
                try {
                    recognizer.close()
                } catch (_: Throwable) {
                    // Ignore recognizer close errors.
                }
            }
        }
    }

    private suspend fun recognizeGifFirstFrame(
        file: File,
        recognizer: com.google.mlkit.vision.text.TextRecognizer,
    ): String {
        val bitmap = BitmapFactory.decodeFile(file.absolutePath)
            ?: throw IllegalStateException("gif_first_frame_decode_failed")
        return try {
            val image = InputImage.fromBitmap(bitmap, 0)
            recognizer.process(image).await().text
        } finally {
            bitmap.recycle()
        }
    }

    companion object {
        const val DEFAULT_TIMEOUT_MS = 6_000L
    }
}
