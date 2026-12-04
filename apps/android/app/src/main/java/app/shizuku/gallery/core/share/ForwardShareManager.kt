package app.shizuku.gallery.core.share

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import app.shizuku.gallery.core.network.ShizukuApiException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

data class PreparedForwardMedia(
    val file: File,
    val mimeType: String,
)

/**
 * Downloads images into private `cacheDir/shared_forward/` and hands out short-lived
 * FileProvider `content://` URIs for system ACTION_SEND forwarding (WeChat / QQ / etc.).
 * Strictly NEVER writes to MediaStore or pollutes the system photo gallery.
 */
class ForwardShareManager(
    private val forwardCacheDir: File,
    private val clockMs: () -> Long = { System.currentTimeMillis() },
    private val ttlMs: Long = DEFAULT_TTL_MS,
) {
    constructor(context: Context) : this(
        forwardCacheDir = File(context.applicationContext.cacheDir, FORWARD_DIR_NAME),
    )

    /**
     * Deletes ephemeral forward files older than [ttlMs]. Safe to call on app startup and before
     * every forward action.
     */
    fun cleanupExpired(nowMs: Long = clockMs()): Int {
        if (!forwardCacheDir.isDirectory) {
            return 0
        }
        val cutoff = nowMs - ttlMs
        var deleted = 0
        forwardCacheDir.listFiles()?.forEach { child ->
            if (child.isFile && child.lastModified() < cutoff) {
                if (child.delete()) {
                    deleted++
                }
            }
        }
        return deleted
    }

    /**
     * Removes all cached forward files immediately (e.g., from Settings cache cleanup).
     */
    fun clearAll(): Int {
        if (!forwardCacheDir.isDirectory) {
            return 0
        }
        var deleted = 0
        forwardCacheDir.listFiles()?.forEach { child ->
            if (child.isFile && child.delete()) {
                deleted++
            }
        }
        return deleted
    }

    fun cacheBytes(): Long = forwardCacheDir.listFiles()?.sumOf { it.length() } ?: 0L

    /**
     * Downloads the lossless original image (via signed `originalUrl` from the detail API) into
     * `cacheDir/shared_forward/` without touching MediaStore. Never silently downgrades to the
     * compressed display image if fetching the original fails.
     */
    suspend fun prepareForwardFile(
        media: AdminMediaDto,
        apiClient: ShizukuApiClient,
    ): PreparedForwardMedia {
        withContext(Dispatchers.IO) {
            cleanupExpired()
            if (!forwardCacheDir.exists()) {
                forwardCacheDir.mkdirs()
            }
        }

        val resolvedMedia = if (!media.originalUrl.isNullOrBlank()) {
            media
        } else {
            apiClient.getMediaDetail(media.id).media
        }

        val downloadUrl = resolvedMedia.originalUrl?.takeIf { it.isNotBlank() }
            ?: throw ShizukuApiException(
                httpStatus = 404,
                code = "ORIGINAL_UNAVAILABLE",
                message = "未能获取原图下载地址，请稍后重试",
            )

        val effectiveMime = resolvedMedia.mimeType.trim().lowercase().ifEmpty { "image/jpeg" }
        val ext = StagedIngestStorage.extensionForMime(effectiveMime)
        val safeId = resolvedMedia.id.replace(Regex("""[^A-Za-z0-9_-]"""), "").take(24).ifEmpty { "img" }
        val targetFile = File(
            forwardCacheDir,
            "shizuku_${safeId}_${UUID.randomUUID().toString().take(8)}.$ext",
        )

        apiClient.downloadMediaToFile(downloadUrl, targetFile)
        return PreparedForwardMedia(file = targetFile, mimeType = effectiveMime)
    }

    /**
     * Builds a system ACTION_SEND chooser intent backed by our private FileProvider authority
     * with temporary read-only URI permission.
     */
    fun buildShareChooserIntent(
        context: Context,
        prepared: PreparedForwardMedia,
        chooserTitle: String = "转发图片",
    ): Intent {
        val authority = "${context.packageName}.fileprovider"
        val contentUri = FileProvider.getUriForFile(context, authority, prepared.file)
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = prepared.mimeType
            putExtra(Intent.EXTRA_STREAM, contentUri)
            clipData = ClipData.newRawUri("shizuku_forward", contentUri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        return Intent.createChooser(sendIntent, chooserTitle).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    companion object {
        const val FORWARD_DIR_NAME = "shared_forward"
        const val DEFAULT_TTL_MS: Long = 24L * 60L * 60L * 1000L
    }
}
