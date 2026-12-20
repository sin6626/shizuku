package app.shizuku.gallery.core.share

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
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
 * FileProvider `content://` URIs for system ACTION_SEND forwarding and clipboard image copying
 * (WeChat / QQ / X / IMEs). Strictly NEVER writes to MediaStore or pollutes the system photo gallery.
 */
class ForwardShareManager(
    private val forwardCacheDir: File,
    private val clockMs: () -> Long = { System.currentTimeMillis() },
    private val ttlMs: Long = DEFAULT_TTL_MS,
    private val maxFileCount: Int = DEFAULT_MAX_FILE_COUNT,
    private val maxCacheBytes: Long = DEFAULT_MAX_CACHE_BYTES,
) {
    constructor(context: Context) : this(
        forwardCacheDir = File(context.applicationContext.cacheDir, FORWARD_DIR_NAME),
    )

    /**
     * Deletes ephemeral forward/copy cache files older than [ttlMs] and trims oldest survivors
     * whenever file count exceeds [maxFileCount] or total bytes exceed [maxCacheBytes].
     * Never deletes [excludeFile] so a freshly copied or shared image stays pasteable.
     */
    fun cleanupExpired(
        nowMs: Long = clockMs(),
        excludeFile: File? = null,
    ): Int {
        if (!forwardCacheDir.isDirectory) {
            return 0
        }
        val excludedPath = excludeFile?.let { runCatching { it.canonicalPath }.getOrDefault(it.absolutePath) }
        val isExcluded: (File) -> Boolean = { file ->
            excludedPath != null &&
                runCatching { file.canonicalPath }.getOrDefault(file.absolutePath) == excludedPath
        }

        val cutoff = nowMs - ttlMs
        var deleted = 0
        val survivors = mutableListOf<File>()
        forwardCacheDir.listFiles()?.forEach { child ->
            if (!child.isFile) {
                return@forEach
            }
            if (!isExcluded(child) && child.lastModified() < cutoff) {
                if (child.delete()) {
                    deleted++
                }
            } else {
                survivors.add(child)
            }
        }

        var remainingCount = survivors.size
        var remainingBytes = survivors.sumOf { it.length() }
        if (remainingCount > maxFileCount || remainingBytes > maxCacheBytes) {
            val evictable = survivors
                .filterNot(isExcluded)
                .sortedWith(compareBy<File> { it.lastModified() }.thenBy { it.name })
            for (candidate in evictable) {
                if (remainingCount <= maxFileCount && remainingBytes <= maxCacheBytes) {
                    break
                }
                val size = candidate.length()
                if (candidate.delete()) {
                    deleted++
                    remainingCount--
                    remainingBytes = (remainingBytes - size).coerceAtLeast(0L)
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
     * compressed display image if fetching the original fails. Ensures the file extension matches
     * the real image magic bytes so FileProvider.getType(uri) reports an exact image MIME type.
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

        return prepare(resolvedMedia) { file -> apiClient.downloadMediaToFile(downloadUrl, file) }
    }

    /**
     * The picture as it is on screen, for copying: [fill] writes the display print the app already holds (a 1920w
     * WebP or the GIF itself). Deliberately not the original: forwarding is the way to hand that over.
     */
    suspend fun prepareCopyFile(
        media: AdminMediaDto,
        fill: suspend (File) -> Unit,
    ): PreparedForwardMedia {
        withContext(Dispatchers.IO) {
            cleanupExpired()
            if (!forwardCacheDir.exists()) {
                forwardCacheDir.mkdirs()
            }
        }
        return prepare(media, fill)
    }

    /** Names a fresh file, lets [fill] write it, then makes its extension match its real bytes. */
    private suspend fun prepare(media: AdminMediaDto, fill: suspend (File) -> Unit): PreparedForwardMedia {
        val declaredMime = StagedIngestStorage.specificImageMime(media.mimeType) ?: "image/jpeg"
        val declaredExt = StagedIngestStorage.extensionForMime(declaredMime)
        val safeId = media.id.replace(Regex("""[^A-Za-z0-9_-]"""), "").take(24).ifEmpty { "img" }
        val token = UUID.randomUUID().toString().take(8)
        val initialFile = File(
            forwardCacheDir,
            "shizuku_${safeId}_$token.$declaredExt",
        )

        fill(initialFile)

        return withContext(Dispatchers.IO) {
            val sniffedMime = StagedIngestStorage.sniffImageMime(initialFile)
            val effectiveMime = sniffedMime ?: declaredMime
            val effectiveExt = StagedIngestStorage.extensionForMime(effectiveMime)
            val finalFile = if (effectiveExt != declaredExt) {
                val renamed = File(forwardCacheDir, "shizuku_${safeId}_$token.$effectiveExt")
                if (initialFile.renameTo(renamed)) renamed else initialFile
            } else {
                initialFile
            }
            runCatching { finalFile.setLastModified(clockMs()) }
            cleanupExpired(excludeFile = finalFile)
            PreparedForwardMedia(file = finalFile, mimeType = effectiveMime)
        }
    }

    /**
     * Resolves a scoped FileProvider `content://` URI for a prepared private cache file.
     */
    fun buildContentUri(
        context: Context,
        prepared: PreparedForwardMedia,
    ): Uri {
        val authority = "${context.packageName}.fileprovider"
        return FileProvider.getUriForFile(context, authority, prepared.file)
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
        val contentUri = buildContentUri(context, prepared)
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
        const val DEFAULT_MAX_FILE_COUNT: Int = 40
        const val DEFAULT_MAX_CACHE_BYTES: Long = 128L * 1024L * 1024L
    }
}
