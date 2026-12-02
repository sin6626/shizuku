package app.shizuku.gallery.core.network

import java.io.InputStream
import java.security.MessageDigest

data class HashedPayload(
    val sha256Hex: String,
    val sizeBytes: Long,
)

object Sha256Hasher {
    private const val BUFFER_BYTES = 16 * 1024

    /**
     * Streams an InputStream to compute its lowercase hex SHA-256 and exact byte count,
     * aborting immediately if size exceeds maxBytes (default 25MB) to prevent OOM.
     */
    fun compute(
        inputStream: InputStream,
        maxBytes: Long = ShizukuApiConstants.MAX_UPLOAD_BYTES,
    ): HashedPayload {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(BUFFER_BYTES)
        var totalBytes = 0L

        inputStream.use { stream ->
            while (true) {
                val read = stream.read(buffer)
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
                digest.update(buffer, 0, read)
            }
        }

        if (totalBytes <= 0L) {
            throw ShizukuApiException(
                httpStatus = 400,
                code = "BAD_REQUEST",
                message = "图片内容为空，无法上传",
            )
        }

        val hex = digest.digest().joinToString(separator = "") { byte ->
            "%02x".format(byte.toInt() and 0xff)
        }
        return HashedPayload(sha256Hex = hex, sizeBytes = totalBytes)
    }
}
