package app.shizuku.gallery.core.queue

import android.content.Context
import android.net.Uri
import app.shizuku.gallery.core.network.ShizukuApiException
import app.shizuku.gallery.core.share.StagedIngestStorage
import java.io.File
import java.io.FileInputStream
import java.io.InputStream

data class ResolvedUploadContent(
    val mimeType: String,
    val openStream: () -> InputStream,
    val localFile: File? = null,
)

interface UploadContentResolver {
    fun resolve(uriString: String, fallbackMimeType: String? = null): ResolvedUploadContent
}

class AndroidUploadContentResolver(
    private val context: Context,
) : UploadContentResolver {
    override fun resolve(uriString: String, fallbackMimeType: String?): ResolvedUploadContent {
        val parsedUri = Uri.parse(uriString)
        if (parsedUri.scheme.equals("file", ignoreCase = true)) {
            val filePath = parsedUri.path
                ?: throw ShizukuApiException(404, "NOT_FOUND", "无效的本地文件路径：$uriString")
            val file = File(filePath)
            if (!file.isFile) {
                throw ShizukuApiException(404, "NOT_FOUND", "本地暂存图片不存在：$uriString")
            }
            val detectedMime = fallbackMimeType?.lowercase()?.takeIf { it.isNotBlank() }
                ?: StagedIngestStorage.guessMimeFromPath(file.name)
                ?: "image/jpeg"
            return ResolvedUploadContent(
                mimeType = detectedMime,
                openStream = { FileInputStream(file) },
                localFile = file,
            )
        }

        val resolver = context.contentResolver
        val detectedMime = resolver.getType(parsedUri)
            ?.lowercase()
            ?.takeIf { it.isNotBlank() }
            ?: fallbackMimeType?.lowercase()
            ?: "image/jpeg"

        return ResolvedUploadContent(
            mimeType = detectedMime,
            openStream = {
                resolver.openInputStream(parsedUri)
                    ?: throw ShizukuApiException(
                        httpStatus = 404,
                        code = "NOT_FOUND",
                        message = "无法读取本地图片内容：$uriString",
                    )
            },
            localFile = null,
        )
    }
}
