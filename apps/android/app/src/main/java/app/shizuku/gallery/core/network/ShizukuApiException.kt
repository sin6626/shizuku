package app.shizuku.gallery.core.network

class ShizukuApiException(
    val httpStatus: Int,
    val code: String,
    override val message: String,
    cause: Throwable? = null,
) : Exception(message, cause) {
    /**
     * Network/transient server errors should trigger WorkManager exponential backoff retry;
     * validation, auth, payload size, and 501 V2 placeholder responses are terminal failures.
     */
    val isRetryable: Boolean
        get() = httpStatus == 0 ||
            httpStatus == 408 ||
            httpStatus == 429 ||
            (httpStatus in 500..599 && httpStatus != 501)
}
