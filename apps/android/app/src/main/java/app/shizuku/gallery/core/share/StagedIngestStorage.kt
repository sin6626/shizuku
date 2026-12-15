package app.shizuku.gallery.core.share

import android.content.ContentResolver
import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import app.shizuku.gallery.core.network.ShizukuApiConstants
import app.shizuku.gallery.core.network.ShizukuApiException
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
    ): StagedLocalImage = stageFromContentResolver(
        resolver = context.applicationContext.contentResolver,
        uri = uri,
        fallbackMimeType = fallbackMimeType,
        requireDecodableImage = requireDecodableImage,
    )

    suspend fun stageFromContentResolver(
        resolver: ContentResolver,
        uri: Uri,
        fallbackMimeType: String? = null,
        requireDecodableImage: Boolean = false,
    ): StagedLocalImage {
        val detectedMime = withContext(Dispatchers.IO) {
            specificImageMime(resolver.getType(uri))
                ?: specificImageMime(fallbackMimeType)
                ?: guessMimeFromPath(uri.lastPathSegment)
                ?: "image/jpeg"
        }

        return stageFromStream(
            mimeType = detectedMime,
            requireDecodableImage = requireDecodableImage,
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
        openStream: () -> InputStream,
    ): StagedLocalImage = withContext(Dispatchers.IO) {
        if (!stagedDir.exists()) {
            stagedDir.mkdirs()
        }

        val normalizedMime = mimeType.trim().lowercase().ifEmpty { "image/jpeg" }
        val ext = extensionForMime(normalizedMime)
        val targetFile = File(stagedDir, "${UUID.randomUUID()}.$ext")
        val buffer = ByteArray(COPY_BUFFER_BYTES)
        var totalBytes = 0L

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
        } catch (err: Throwable) {
            targetFile.delete()
            throw err
        }

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        try {
            BitmapFactory.decodeFile(targetFile.absolutePath, bounds)
        } catch (_: Throwable) {
            // Dimension probing is best-effort unless strict image verification is requested.
        }

        val decodedWidth = bounds.outWidth.coerceAtLeast(0)
        val decodedHeight = bounds.outHeight.coerceAtLeast(0)
        if (requireDecodableImage && (decodedWidth <= 0 || decodedHeight <= 0)) {
            targetFile.delete()
            throw ShizukuApiException(
                httpStatus = 400,
                code = "UNSUPPORTED_MEDIA",
                message = "剪贴板里的内容不是图片",
            )
        }

        val resolvedMime = specificImageMime(bounds.outMimeType) ?: normalizedMime

        StagedLocalImage(
            stagedFile = targetFile,
            fileUri = Uri.fromFile(targetFile).toString(),
            mimeType = resolvedMime,
            sizeBytes = totalBytes,
            width = decodedWidth,
            height = decodedHeight,
        )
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
