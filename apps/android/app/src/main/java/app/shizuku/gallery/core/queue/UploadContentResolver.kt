package app.shizuku.gallery.core.queue

import android.content.Context
import android.net.Uri
import app.shizuku.gallery.core.network.ShizukuApiException
import java.io.InputStream

data class ResolvedUploadContent(
    val mimeType: String,
    val openStream: () -> InputStream,
)

interface UploadContentResolver {
    fun resolve(uriString: String, fallbackMimeType: String? = null): ResolvedUploadContent
}

class AndroidUploadContentResolver(
    private val context: Context,
) : UploadContentResolver {
    override fun resolve(uriString: String, fallbackMimeType: String?): ResolvedUploadContent {
        val parsedUri = Uri.parse(uriString)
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
        )
    }
}
