package app.shizuku.gallery.core.network

import app.shizuku.gallery.core.config.ServerUrlNormalizer
import app.shizuku.gallery.core.config.ShizukuConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.SerializationStrategy
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSink
import okio.source
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resumeWithException

class ShizukuApiClient(
    private val configProvider: suspend () -> ShizukuConfig,
    val httpClient: OkHttpClient = defaultHttpClient(),
) {
    suspend fun uploadsInit(request: UploadInitRequest): UploadInitResponse {
        validateUploadSize(request.sizeBytes)
        return executeJsonPost(
            path = "/api/v1/uploads/init",
            body = request,
            requestSerializer = UploadInitRequest.serializer(),
            responseDeserializer = UploadInitResponse.serializer(),
        )
    }

    /**
     * Streams binary bytes directly to an R2 / mock-S3 presigned PUT URL with explicit
     * Content-Length and Content-Type headers, never attaching the Shizuku Bearer token.
     */
    suspend fun putToPresignedUrl(
        putUrl: String,
        contentType: String,
        contentLength: Long,
        openStream: () -> InputStream,
    ) {
        validateUploadSize(contentLength)
        val config = requireConfigured()
        val resolvedUrl = resolveUploadUrl(config.serverBaseUrl, putUrl)
        val parsedMediaType = contentType.toMediaType()

        val streamingBody = object : RequestBody() {
            override fun contentType(): MediaType = parsedMediaType

            override fun contentLength(): Long = contentLength

            override fun isOneShot(): Boolean = false

            override fun writeTo(sink: BufferedSink) {
                var written = 0L
                openStream().use { input ->
                    val source = input.source()
                    val buffer = okio.Buffer()
                    while (true) {
                        val read = source.read(buffer, STREAM_CHUNK_BYTES)
                        if (read == -1L) {
                            break
                        }
                        written += read
                        if (written > ShizukuApiConstants.MAX_UPLOAD_BYTES) {
                            throw ShizukuApiException(
                                httpStatus = 413,
                                code = "PAYLOAD_TOO_LARGE",
                                message = "直传体积超过 25MB 上限",
                            )
                        }
                        sink.write(buffer, read)
                    }
                }
                if (written != contentLength) {
                    throw ShizukuApiException(
                        httpStatus = 400,
                        code = "BAD_REQUEST",
                        message = "实际写入字节数($written)与签名声明($contentLength)不一致",
                    )
                }
            }
        }

        val request = Request.Builder()
            .url(resolvedUrl)
            .header("Content-Type", contentType)
            .header("Content-Length", contentLength.toString())
            .put(streamingBody)
            .build()

        try {
            httpClient.newCall(request).awaitResponse().use { response ->
                if (!response.isSuccessful) {
                    val errorBody = withContext(Dispatchers.IO) { response.body?.string() }
                    throw parseHttpError(response.code, errorBody)
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (err: ShizukuApiException) {
            throw err
        } catch (err: IOException) {
            throw ShizukuApiException(
                httpStatus = 0,
                code = "NETWORK_ERROR",
                message = err.message ?: "直传存储失败，请检查网络连接",
                cause = err,
            )
        }
    }

    suspend fun uploadsComplete(request: UploadCompleteRequest): AdminMediaDto {
        val response = executeJsonPost(
            path = "/api/v1/uploads/complete",
            body = request,
            requestSerializer = UploadCompleteRequest.serializer(),
            responseDeserializer = UploadCompleteResponse.serializer(),
        )
        return response.media
    }

    suspend fun listMedia(
        query: String? = null,
        collection: String? = null,
        tag: String? = null,
        visibility: String? = null,
        trash: String = "exclude",
        cursor: String? = null,
        limit: Int = 40,
    ): MediaListResponse {
        val config = requireConfigured()
        val base = "${ServerUrlNormalizer.normalize(config.serverBaseUrl)}/api/v1/media"
        val urlBuilder = base.toHttpUrlOrNull()?.newBuilder()
            ?: throw ShizukuApiException(400, "BAD_REQUEST", "无效的服务端 URL")

        query?.takeIf { it.isNotBlank() }?.let { urlBuilder.addQueryParameter("q", it) }
        collection?.takeIf { it.isNotBlank() }?.let { urlBuilder.addQueryParameter("collection", it) }
        tag?.takeIf { it.isNotBlank() }?.let { urlBuilder.addQueryParameter("tag", it) }
        visibility?.takeIf { it.isNotBlank() }?.let { urlBuilder.addQueryParameter("visibility", it) }
        urlBuilder.addQueryParameter("trash", trash)
        cursor?.takeIf { it.isNotBlank() }?.let { urlBuilder.addQueryParameter("cursor", it) }
        urlBuilder.addQueryParameter("limit", limit.toString())

        val request = authorizedRequestBuilder(urlBuilder.build().toString(), config.apiToken)
            .get()
            .build()
        return executeAuthorized(request, MediaListResponse.serializer())
    }

    suspend fun listCollections(): List<AdminCollectionDto> {
        val config = requireConfigured()
        val url = "${ServerUrlNormalizer.normalize(config.serverBaseUrl)}/api/v1/collections"
        val request = authorizedRequestBuilder(url, config.apiToken)
            .get()
            .build()
        return executeAuthorized(request, CollectionsListResponse.serializer()).items
    }

    suspend fun createCollection(name: String): AdminCollectionDto =
        try {
            executeJsonPost(
                path = "/api/v1/collections",
                body = CollectionCreateRequest(name),
                requestSerializer = CollectionCreateRequest.serializer(),
                responseDeserializer = CollectionEnvelopeResponse.serializer(),
            ).collection
        } catch (err: ShizukuApiException) {
            if (err.httpStatus != 409) {
                throw err
            }
            throw ShizukuApiException(err.httpStatus, err.code, "已经有一个几乎同名的合集，换个名字", err)
        }

    suspend fun getMediaDetail(mediaId: String): MediaDetailResponse {
        val config = requireConfigured()
        val encodedId = encodePathSegment(mediaId)
        val url = "${ServerUrlNormalizer.normalize(config.serverBaseUrl)}/api/v1/media/$encodedId"
        val request = authorizedRequestBuilder(url, config.apiToken)
            .get()
            .build()
        return executeAuthorized(request, MediaDetailResponse.serializer())
    }

    suspend fun updateMedia(mediaId: String, patch: MediaPatchInput): MediaDetailResponse {
        val config = requireConfigured()
        val encodedId = encodePathSegment(mediaId)
        val url = "${ServerUrlNormalizer.normalize(config.serverBaseUrl)}/api/v1/media/$encodedId"
        val jsonObject = buildJsonObject {
            if (patch.updateTitle) {
                val cleaned = patch.title?.trim()?.takeIf { it.isNotEmpty() }
                put("title", cleaned?.let { JsonPrimitive(it) } ?: JsonNull)
            }
            if (patch.updateNote) {
                val cleaned = patch.note?.takeIf { it.isNotEmpty() }
                put("note", cleaned?.let { JsonPrimitive(it) } ?: JsonNull)
            }
            if (patch.updateSourceUrl) {
                val cleaned = patch.sourceUrl?.trim()?.takeIf { it.isNotEmpty() }
                put("sourceUrl", cleaned?.let { JsonPrimitive(it) } ?: JsonNull)
            }
            patch.tags?.let { tags ->
                put("tags", JsonArray(tags.map { JsonPrimitive(it) }))
            }
            patch.visibility?.let { vis ->
                put("visibility", JsonPrimitive(vis))
            }
            patch.collectionIds?.let { cols ->
                put("collectionIds", JsonArray(cols.map { JsonPrimitive(it) }))
            }
        }
        val request = authorizedRequestBuilder(url, config.apiToken)
            .patch(jsonObject.toString().toRequestBody(JSON_MEDIA_TYPE))
            .build()
        return executeAuthorized(request, MediaDetailResponse.serializer())
    }

    suspend fun deleteMedia(mediaId: String, permanent: Boolean = false): DeleteMediaResponse {
        val config = requireConfigured()
        val encodedId = encodePathSegment(mediaId)
        val suffix = if (permanent) "?permanent=true" else ""
        val url = "${ServerUrlNormalizer.normalize(config.serverBaseUrl)}/api/v1/media/$encodedId$suffix"
        val request = authorizedRequestBuilder(url, config.apiToken)
            .delete()
            .build()
        return executeAuthorized(request, DeleteMediaResponse.serializer())
    }

    suspend fun batchAddCollections(mediaIds: List<String>, collectionIds: List<String>) =
        batch(
            "add_collections",
            mediaIds,
            buildJsonObject { put("collectionIds", JsonArray(collectionIds.map { JsonPrimitive(it) })) },
        )

    suspend fun batchSetVisibility(mediaIds: List<String>, visibility: String) =
        batch("set_visibility", mediaIds, buildJsonObject { put("visibility", JsonPrimitive(visibility)) })

    suspend fun batchTrash(mediaIds: List<String>) = batch("trash", mediaIds)

    suspend fun batchRestore(mediaIds: List<String>) = batch("restore", mediaIds)

    /** Deletes for good, files included. */
    suspend fun batchPurge(mediaIds: List<String>) = batch("purge", mediaIds)

    private suspend fun batch(action: String, mediaIds: List<String>, payload: JsonObject? = null) {
        mediaIds.chunked(ShizukuApiConstants.MAX_BATCH_SIZE).forEach { ids ->
            val json = buildJsonObject {
                put("ids", JsonArray(ids.map { JsonPrimitive(it) }))
                put("action", JsonPrimitive(action))
                payload?.let { put("payload", it) }
            }
            executeRawJsonPost("/api/v1/media/batch", json.toString(), MediaBatchResponse.serializer())
        }
    }

    /**
     * Validates an explicit serverBaseUrl + apiToken pair against GET /api/v1/media?limit=1
     * without requiring the config to be persisted first. Throws [ShizukuApiException] on any failure.
     */
    suspend fun testConnection(serverBaseUrl: String, apiToken: String): MediaListResponse {
        val normalizedUrl = try {
            ServerUrlNormalizer.normalize(serverBaseUrl)
        } catch (err: IllegalArgumentException) {
            throw ShizukuApiException(400, "BAD_REQUEST", err.message ?: "服务端地址格式无效", err)
        }
        val trimmedToken = apiToken.trim()
        if (trimmedToken.isEmpty()) {
            throw ShizukuApiException(401, "UNAUTHORIZED", "API Token 不能为空")
        }
        val url = "$normalizedUrl/api/v1/media?limit=1&trash=exclude"
        val request = authorizedRequestBuilder(url, trimmedToken)
            .get()
            .build()
        return executeAuthorized(request, MediaListResponse.serializer())
    }

    /**
     * Streams a remote media URL (relative mock-S3 path or signed R2 URL) to [destinationFile].
     * Enforces [ShizukuApiConstants.MAX_UPLOAD_BYTES] cap and deletes partial files on error.
     */
    suspend fun downloadMediaToFile(
        mediaUrl: String,
        destinationFile: File,
    ) {
        val config = requireConfigured()
        val resolvedUrl = resolveUploadUrl(config.serverBaseUrl, mediaUrl)
        val requestBuilder = Request.Builder()
            .url(resolvedUrl)
            .get()

        // Only attach Bearer header if requesting a same-origin API path; never leak token to presigned/external storage
        val baseHttpUrl = ServerUrlNormalizer.normalize(config.serverBaseUrl).toHttpUrlOrNull()
        val targetHttpUrl = resolvedUrl.toHttpUrlOrNull()
        val isSameOriginApiPath = baseHttpUrl != null &&
            targetHttpUrl != null &&
            baseHttpUrl.scheme == targetHttpUrl.scheme &&
            baseHttpUrl.host == targetHttpUrl.host &&
            baseHttpUrl.port == targetHttpUrl.port &&
            targetHttpUrl.encodedPath.startsWith("/api/")
        if (isSameOriginApiPath) {
            requestBuilder.header("Authorization", "Bearer ${config.apiToken.trim()}")
        }

        try {
            httpClient.newCall(requestBuilder.build()).awaitResponse().use { response ->
                if (!response.isSuccessful) {
                    val errorBody = withContext(Dispatchers.IO) { response.body?.string() }
                    throw parseHttpError(response.code, errorBody)
                }
                val body = response.body ?: throw ShizukuApiException(
                    httpStatus = 502,
                    code = "EMPTY_RESPONSE",
                    message = "图片下载响应为空",
                )
                withContext(Dispatchers.IO) {
                    destinationFile.parentFile?.mkdirs()
                    var totalBytes = 0L
                    val buffer = ByteArray(16 * 1024)
                    body.byteStream().use { input ->
                        FileOutputStream(destinationFile).use { output ->
                            while (true) {
                                val read = input.read(buffer)
                                if (read < 0) {
                                    break
                                }
                                if (read == 0) {
                                    continue
                                }
                                totalBytes += read
                                if (totalBytes > ShizukuApiConstants.MAX_UPLOAD_BYTES) {
                                    throw ShizukuApiException(
                                        httpStatus = 413,
                                        code = "PAYLOAD_TOO_LARGE",
                                        message = "下载图片体积超过 25MB 上限",
                                    )
                                }
                                output.write(buffer, 0, read)
                            }
                            output.flush()
                        }
                    }
                    if (totalBytes <= 0L) {
                        throw ShizukuApiException(
                            httpStatus = 502,
                            code = "EMPTY_RESPONSE",
                            message = "下载到的图片内容为空",
                        )
                    }
                }
            }
        } catch (cancelled: CancellationException) {
            destinationFile.delete()
            throw cancelled
        } catch (err: ShizukuApiException) {
            destinationFile.delete()
            throw err
        } catch (err: IOException) {
            destinationFile.delete()
            throw ShizukuApiException(
                httpStatus = 0,
                code = "NETWORK_ERROR",
                message = err.message ?: "下载图片失败，请检查网络",
                cause = err,
            )
        } catch (err: Throwable) {
            destinationFile.delete()
            throw err
        }
    }

    suspend fun updateMediaOcr(
        mediaId: String,
        ocrText: String,
        ocrStatus: String = "done",
    ): AdminMediaDto {
        val config = requireConfigured()
        val encodedId = encodePathSegment(mediaId)
        val url = "${ServerUrlNormalizer.normalize(config.serverBaseUrl)}/api/v1/media/$encodedId/ocr"
        val payload = ShizukuJson.encodeToString(
            MediaOcrUpdateRequest.serializer(),
            MediaOcrUpdateRequest(ocrText = ocrText, ocrStatus = ocrStatus),
        )
        val request = authorizedRequestBuilder(url, config.apiToken)
            .patch(payload.toRequestBody(JSON_MEDIA_TYPE))
            .build()
        return executeAuthorized(request, MediaEnvelopeResponse.serializer()).media
    }

    /**
     * V2 reserved endpoint caller: maps to POST /api/v1/ingest/url (currently 501).
     */
    suspend fun ingestRemoteUrl(request: RemoteUrlIngestRequest): AdminMediaDto {
        val response = executeJsonPost(
            path = "/api/v1/ingest/url",
            body = request,
            requestSerializer = RemoteUrlIngestRequest.serializer(),
            responseDeserializer = MediaEnvelopeResponse.serializer(),
        )
        return response.media
    }

    private suspend fun <Req, Res> executeJsonPost(
        path: String,
        body: Req,
        requestSerializer: SerializationStrategy<Req>,
        responseDeserializer: DeserializationStrategy<Res>,
    ): Res {
        val jsonBody = ShizukuJson.encodeToString(requestSerializer, body)
        return executeRawJsonPost(path, jsonBody, responseDeserializer)
    }

    private suspend fun <Res> executeRawJsonPost(
        path: String,
        jsonBody: String,
        responseDeserializer: DeserializationStrategy<Res>,
    ): Res {
        val config = requireConfigured()
        val url = "${ServerUrlNormalizer.normalize(config.serverBaseUrl)}$path"
        val request = authorizedRequestBuilder(url, config.apiToken)
            .post(jsonBody.toRequestBody(JSON_MEDIA_TYPE))
            .build()
        return executeAuthorized(request, responseDeserializer)
    }

    private fun encodePathSegment(segment: String): String =
        okhttp3.HttpUrl.Builder()
            .scheme("https")
            .host("placeholder.local")
            .addPathSegment(segment)
            .build()
            .encodedPathSegments
            .first()

    private suspend fun <Res> executeAuthorized(
        request: Request,
        deserializer: DeserializationStrategy<Res>,
    ): Res {
        return try {
            httpClient.newCall(request).awaitResponse().use { response ->
                val rawBody = withContext(Dispatchers.IO) { response.body?.string().orEmpty() }
                if (!response.isSuccessful) {
                    throw parseHttpError(response.code, rawBody)
                }
                ShizukuJson.decodeFromString(deserializer, rawBody)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (err: ShizukuApiException) {
            throw err
        } catch (err: IOException) {
            throw ShizukuApiException(
                httpStatus = 0,
                code = "NETWORK_ERROR",
                message = err.message ?: "网络请求失败，请稍后重试",
                cause = err,
            )
        } catch (err: Exception) {
            throw ShizukuApiException(
                httpStatus = 500,
                code = "INVALID_RESPONSE",
                message = "服务端返回数据解析失败: ${err.message.orEmpty()}",
                cause = err,
            )
        }
    }

    /**
     * Cooperative cancellable OkHttp adapter: aborts the underlying socket immediately on coroutine cancellation.
     */
    private suspend fun Call.awaitResponse(): Response =
        suspendCancellableCoroutine { continuation ->
            continuation.invokeOnCancellation {
                cancel()
            }
            enqueue(
                object : Callback {
                    override fun onFailure(call: Call, e: IOException) {
                        if (continuation.isActive) {
                            continuation.resumeWithException(e)
                        }
                    }

                    override fun onResponse(call: Call, response: Response) {
                        if (continuation.isActive) {
                            continuation.resume(response) { _, value, _ ->
                                value.close()
                            }
                        } else {
                            response.close()
                        }
                    }
                },
            )
        }

    private suspend fun requireConfigured(): ShizukuConfig {
        val config = configProvider()
        if (!config.isConfigured) {
            throw ShizukuApiException(
                httpStatus = 401,
                code = "UNAUTHORIZED",
                message = "请先配置 Shizuku 服务端地址与 API Token",
            )
        }
        return config
    }

    private fun authorizedRequestBuilder(url: String, token: String): Request.Builder =
        Request.Builder()
            .url(url)
            .header("Authorization", "Bearer ${token.trim()}")
            .header("Accept", "application/json")

    private fun validateUploadSize(sizeBytes: Long) {
        if (sizeBytes <= 0L) {
            throw ShizukuApiException(
                httpStatus = 400,
                code = "BAD_REQUEST",
                message = "文件大小必须大于 0",
            )
        }
        if (sizeBytes > ShizukuApiConstants.MAX_UPLOAD_BYTES) {
            throw ShizukuApiException(
                httpStatus = 413,
                code = "PAYLOAD_TOO_LARGE",
                message = "图片体积超过 25MB 上限",
            )
        }
    }

    private fun resolveUploadUrl(serverBaseUrl: String, putUrl: String): String {
        val trimmed = putUrl.trim()
        return if (trimmed.startsWith("/")) {
            "${ServerUrlNormalizer.normalize(serverBaseUrl)}$trimmed"
        } else {
            trimmed
        }
    }

    private fun parseHttpError(statusCode: Int, rawBody: String?): ShizukuApiException {
        if (!rawBody.isNullOrBlank()) {
            try {
                val envelope = ShizukuJson.decodeFromString(ApiErrorEnvelope.serializer(), rawBody)
                return ShizukuApiException(
                    httpStatus = statusCode,
                    code = envelope.error.code,
                    message = envelope.error.message,
                )
            } catch (_: Exception) {
                // Fall back to generic HTTP status error below.
            }
        }
        return ShizukuApiException(
            httpStatus = statusCode,
            code = "HTTP_$statusCode",
            message = "请求失败 (HTTP $statusCode)",
        )
    }

    companion object {
        private val JSON_MEDIA_TYPE: MediaType = "application/json; charset=utf-8".toMediaType()
        private const val STREAM_CHUNK_BYTES: Long = 16L * 1024L

        fun resolveUrl(serverBaseUrl: String, relativeOrAbsolute: String): String {
            val trimmed = relativeOrAbsolute.trim()
            if (trimmed.startsWith("/") && serverBaseUrl.isNotBlank()) {
                return "${ServerUrlNormalizer.normalize(serverBaseUrl)}$trimmed"
            }
            return trimmed
        }

        fun buildPublicMediaUrl(serverBaseUrl: String, mediaId: String): String =
            "${ServerUrlNormalizer.normalize(serverBaseUrl)}/m/$mediaId"

        fun defaultHttpClient(): OkHttpClient =
            OkHttpClient.Builder()
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(60, TimeUnit.SECONDS)
                .writeTimeout(60, TimeUnit.SECONDS)
                .build()
    }
}
