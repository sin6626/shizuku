package app.shizuku.gallery.core.share

import android.content.ContentResolver
import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import app.shizuku.gallery.core.network.ShizukuApiConstants
import app.shizuku.gallery.core.network.ShizukuApiException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.util.UUID

data class StagedLocalImage(
    val stagedFile: File,
    val fileUri: String,
    val mimeType: String,
    val sizeBytes: Long,
    val width: Int,
    val height: Int,
)

/**
 * Persists shared `content://` images into app-private `filesDir/staged_ingest/` before the
 * Share Activity closes so background WorkManager retries never fail with URI SecurityException.
 */
class StagedIngestStorage(
    private val stagedDir: File,
    private val maxBytes: Long = ShizukuApiConstants.MAX_UPLOAD_BYTES,
) {
    constructor(context: Context) : this(
        stagedDir = File(context.applicationContext.filesDir, STAGED_DIR_NAME),
    )

    suspend fun stageFromUri(
        context: Context,
        uri: Uri,
        fallbackMimeType: String? = null,
        requireDecodableImage: Boolean = false,
        onStaged: (StagedLocalImage) -> Boolean = { true },
    ): StagedLocalImage = stageFromContentResolver(
        resolver = context.applicationContext.contentResolver,
        uri = uri,
        fallbackMimeType = fallbackMimeType,
        requireDecodableImage = requireDecodableImage,
        onStaged = onStaged,
    )

    suspend fun stageFromContentResolver(
        resolver: ContentResolver,
        uri: Uri,
        fallbackMimeType: String? = null,
        requireDecodableImage: Boolean = false,
        onStaged: (StagedLocalImage) -> Boolean = { true },
    ): StagedLocalImage = withContext(Dispatchers.IO) {
        val detectedMime = specificImageMime(resolver.getType(uri))
            ?: specificImageMime(fallbackMimeType)
            ?: guessMimeFromPath(uri.lastPathSegment)
            ?: "image/jpeg"

        stageStreamOnIo(
            mimeType = detectedMime,
            requireDecodableImage = requireDecodableImage,
            onStaged = onStaged,
            openStream = {
                resolver.openInputStream(uri)
                    ?: throw ShizukuApiException(
                        httpStatus = 404,
                        code = "NOT_FOUND",
                        message = "无法读取分享的图片内容",
                    )
            },
        )
    }

    suspend fun stageFromStream(
        mimeType: String,
        requireDecodableImage: Boolean = false,
        onStaged: (StagedLocalImage) -> Boolean = { true },
        openStream: () -> InputStream,
    ): StagedLocalImage = withContext(Dispatchers.IO) {
        stageStreamOnIo(
            mimeType = mimeType,
            requireDecodableImage = requireDecodableImage,
            onStaged = onStaged,
            openStream = openStream,
        )
    }

    private suspend fun stageStreamOnIo(
        mimeType: String,
        requireDecodableImage: Boolean,
        onStaged: (StagedLocalImage) -> Boolean,
        openStream: () -> InputStream,
    ): StagedLocalImage {
        if (!stagedDir.exists()) {
            stagedDir.mkdirs()
        }

        val normalizedMime = mimeType.trim().lowercase().ifEmpty { "image/jpeg" }
        val ext = extensionForMime(normalizedMime)
        val targetFile = File(stagedDir, "${UUID.randomUUID()}.$ext")
        val buffer = ByteArray(COPY_BUFFER_BYTES)
        var totalBytes = 0L
        var ownershipTransferred = false

        try {
            openStream().use { input ->
                FileOutputStream(targetFile).use { output ->
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val read = input.read(buffer)
                        if (read < 0) {
                            break
                        }
                        if (read == 0) {
                            continue
                        }
                        totalBytes += read
                        if (totalBytes > maxBytes) {
                            throw ShizukuApiException(
                                httpStatus = 413,
                                code = "PAYLOAD_TOO_LARGE",
                                message = "图片体积超过 ${maxBytes / (1024 * 1024)}MB 上限",
                            )
                        }
                        output.write(buffer, 0, read)
                    }
                    output.flush()
                }
            }

            if (totalBytes <= 0L) {
                throw ShizukuApiException(
                    httpStatus = 400,
                    code = "BAD_REQUEST",
                    message = "图片内容为空，无法存入",
                )
            }

            val sniffedMime = sniffImageMime(targetFile)
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            try {
                BitmapFactory.decodeFile(targetFile.absolutePath, bounds)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Throwable) {
                // Dimension probing is best-effort unless strict image verification is requested.
            }

            val decodedWidth = bounds.outWidth.coerceAtLeast(0)
            val decodedHeight = bounds.outHeight.coerceAtLeast(0)
            if (requireDecodableImage) {
                val isHeicFamily = sniffedMime == "image/heic" || sniffedMime == "image/heif"
                val hasValidBounds = decodedWidth > 0 && decodedHeight > 0
                if (sniffedMime == null || (!isHeicFamily && !hasValidBounds)) {
                    throw ShizukuApiException(
                        httpStatus = 400,
                        code = "UNSUPPORTED_MEDIA",
                        message = "剪贴板里的内容不是图片",
                    )
                }
            }

            val resolvedMime = specificImageMime(bounds.outMimeType)
                ?: sniffedMime
                ?: normalizedMime

            val result = StagedLocalImage(
                stagedFile = targetFile,
                fileUri = Uri.fromFile(targetFile).toString(),
                mimeType = resolvedMime,
                sizeBytes = totalBytes,
                width = decodedWidth,
                height = decodedHeight,
            )

            currentCoroutineContext().ensureActive()
            if (!onStaged(result)) {
                throw CancellationException("Staged image rejected after session cancellation")
            }
            ownershipTransferred = true
            return result
        } catch (err: Throwable) {
            if (!ownershipTransferred) {
                targetFile.delete()
            }
            throw err
        }
    }

    /**
     * Deletes a staged copy only if its canonical path strictly resides inside [stagedDir].
     */
    fun deleteIfOwned(uriOrPath: String?): Boolean {
        if (uriOrPath.isNullOrBlank()) {
            return false
        }
        val candidate = resolveFile(uriOrPath) ?: return false
        return try {
            val dirCanonical = stagedDir.canonicalFile
            val fileCanonical = candidate.canonicalFile
            val prefix = dirCanonical.path.trimEnd(File.separatorChar) + File.separatorChar
            if (!fileCanonical.path.startsWith(prefix)) {
                return false
            }
            if (fileCanonical.exists()) fileCanonical.delete() else false
        } catch (_: Exception) {
            false
        }
    }

    private fun resolveFile(uriOrPath: String): File? {
        return when {
            uriOrPath.startsWith("file://") -> Uri.parse(uriOrPath).path?.let { File(it) }
            uriOrPath.startsWith("/") -> File(uriOrPath)
            else -> null
        }
    }

    companion object {
        const val STAGED_DIR_NAME = "staged_ingest"
        private const val COPY_BUFFER_BYTES = 16 * 1024

        fun extensionForMime(mimeType: String): String =
            when (mimeType.lowercase()) {
                "image/png" -> "png"
                "image/webp" -> "webp"
                "image/gif" -> "gif"
                "image/heic", "image/heic-sequence" -> "heic"
                "image/heif", "image/heif-sequence" -> "heif"
                else -> "jpg"
            }

        fun specificImageMime(raw: String?): String? {
            val normalized = raw?.trim()?.lowercase()?.substringBefore(';')?.trim().orEmpty()
            return normalized.takeIf { it.startsWith("image/") && it != "image/*" }
        }

        fun sniffImageMime(file: File): String? {
            val header = ByteArray(16)
            val count = try {
                file.inputStream().use { it.read(header) }
            } catch (_: Exception) {
                return null
            }
            if (count < 3) {
                return null
            }
            if (count >= 8 &&
                header[0] == 0x89.toByte() &&
                header[1] == 0x50.toByte() &&
                header[2] == 0x4E.toByte() &&
                header[3] == 0x47.toByte() &&
                header[4] == 0x0D.toByte() &&
                header[5] == 0x0A.toByte() &&
                header[6] == 0x1A.toByte() &&
                header[7] == 0x0A.toByte()
            ) {
                return "image/png"
            }
            if (header[0] == 0xFF.toByte() &&
                header[1] == 0xD8.toByte() &&
                header[2] == 0xFF.toByte()
            ) {
                return "image/jpeg"
            }
            if (count >= 6 &&
                header[0] == 'G'.code.toByte() &&
                header[1] == 'I'.code.toByte() &&
                header[2] == 'F'.code.toByte() &&
                header[3] == '8'.code.toByte() &&
                (header[4] == '7'.code.toByte() || header[4] == '9'.code.toByte()) &&
                header[5] == 'a'.code.toByte()
            ) {
                return "image/gif"
            }
            if (count >= 12 &&
                header[0] == 'R'.code.toByte() &&
                header[1] == 'I'.code.toByte() &&
                header[2] == 'F'.code.toByte() &&
                header[3] == 'F'.code.toByte() &&
                header[8] == 'W'.code.toByte() &&
                header[9] == 'E'.code.toByte() &&
                header[10] == 'B'.code.toByte() &&
                header[11] == 'P'.code.toByte()
            ) {
                return "image/webp"
            }
            if (count >= 12 &&
                header[4] == 'f'.code.toByte() &&
                header[5] == 't'.code.toByte() &&
                header[6] == 'y'.code.toByte() &&
                header[7] == 'p'.code.toByte()
            ) {
                val brand = String(header, 8, 4, Charsets.US_ASCII).lowercase()
                return when (brand) {
                    "heic", "heix", "hevc", "hevx" -> "image/heic"
                    "mif1", "msf1", "heif" -> "image/heif"
                    else -> null
                }
            }
            return null
        }

        fun guessMimeFromPath(path: String?): String? {
            val lower = path?.lowercase() ?: return null
            return when {
                lower.endsWith(".png") -> "image/png"
                lower.endsWith(".webp") -> "image/webp"
                lower.endsWith(".gif") -> "image/gif"
                lower.endsWith(".heic") -> "image/heic"
                lower.endsWith(".heif") -> "image/heif"
                lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
                else -> null
            }
        }
    }
}
