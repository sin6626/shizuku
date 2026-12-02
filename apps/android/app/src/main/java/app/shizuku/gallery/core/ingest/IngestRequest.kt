package app.shizuku.gallery.core.ingest

import app.shizuku.gallery.core.network.RemoteUrlIngestRequest
import app.shizuku.gallery.core.network.ShizukuJson
import app.shizuku.gallery.core.queue.PendingUploadEntity
import app.shizuku.gallery.core.queue.UploadQueueKind
import app.shizuku.gallery.core.queue.UploadQueueStatus
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import java.util.UUID

enum class MediaVisibility(val wireValue: String) {
    PRIVATE("private"),
    PUBLIC("public"),
}

/**
 * Extensible ingest boundary:
 * - [LocalImages]: V1 share-sheet / picker local image upload(s)
 * - [RemoteUrl]: V2 reserved remote URL capture mapped to POST /api/v1/ingest/url
 */
sealed interface IngestRequest {
    val collectionIds: List<String>
    val tags: List<String>
    val note: String?
    val visibility: MediaVisibility

    data class LocalImages(
        val uris: List<String>,
        val sourceUrl: String? = null,
        val sourceApp: String? = null,
        override val collectionIds: List<String> = emptyList(),
        override val tags: List<String> = emptyList(),
        val title: String? = null,
        override val note: String? = null,
        override val visibility: MediaVisibility = MediaVisibility.PRIVATE,
        val ocrText: String? = null,
        val ocrStatus: String? = null,
        val mimeTypesByUri: Map<String, String> = emptyMap(),
        val ocrByUri: Map<String, Pair<String?, String?>> = emptyMap(),
    ) : IngestRequest {
        init {
            require(uris.isNotEmpty()) { "LocalImages 至少需要 1 个图片 URI" }
            require(uris.all { it.isNotBlank() }) { "图片 URI 不能为空" }
        }
    }

    data class RemoteUrl(
        val url: String,
        override val collectionIds: List<String> = emptyList(),
        override val tags: List<String> = emptyList(),
        override val note: String? = null,
        override val visibility: MediaVisibility = MediaVisibility.PRIVATE,
    ) : IngestRequest {
        init {
            val trimmed = url.trim()
            require(trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                "RemoteUrl 必须以 http:// 或 https:// 开头"
            }
        }

        fun toRemoteUrlIngestRequest(): RemoteUrlIngestRequest =
            RemoteUrlIngestRequest(
                url = url.trim(),
                collectionIds = collectionIds.takeIf { it.isNotEmpty() },
                tags = tags.takeIf { it.isNotEmpty() },
                visibility = visibility.wireValue,
                note = note?.trim()?.takeIf { it.isNotEmpty() },
            )
    }
}

object IngestRequestMapper {
    private val stringListSerializer = ListSerializer(String.serializer())

    fun encodeStringList(values: List<String>): String {
        val cleaned = values.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        return ShizukuJson.encodeToString(stringListSerializer, cleaned)
    }

    fun decodeStringList(json: String): List<String> {
        if (json.isBlank()) {
            return emptyList()
        }
        return try {
            ShizukuJson.decodeFromString(stringListSerializer, json)
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun toPendingEntities(
        request: IngestRequest,
        nowMs: Long = System.currentTimeMillis(),
        idFactory: () -> String = { UUID.randomUUID().toString() },
    ): List<PendingUploadEntity> {
        val encodedCollections = encodeStringList(request.collectionIds)
        val encodedTags = encodeStringList(request.tags)
        val normalizedNote = request.note?.trim()?.takeIf { it.isNotEmpty() }

        return when (request) {
            is IngestRequest.LocalImages -> {
                val normalizedSourceUrl = request.sourceUrl?.trim()?.takeIf { it.isNotEmpty() }
                val normalizedSourceApp = request.sourceApp?.trim()?.takeIf { it.isNotEmpty() }
                val normalizedTitle = request.title?.trim()?.takeIf { it.isNotEmpty() }
                request.uris.map { rawUri ->
                    val trimmedUri = rawUri.trim()
                    val perUriOcr = request.ocrByUri[trimmedUri] ?: request.ocrByUri[rawUri]
                    val resolvedMime = request.mimeTypesByUri[trimmedUri] ?: request.mimeTypesByUri[rawUri]
                    PendingUploadEntity(
                        id = idFactory(),
                        ingestKind = UploadQueueKind.LOCAL_IMAGE,
                        localUri = trimmedUri,
                        remoteUrl = null,
                        mimeType = resolvedMime,
                        sourceUrl = normalizedSourceUrl,
                        sourceApp = normalizedSourceApp,
                        title = normalizedTitle,
                        note = normalizedNote,
                        visibility = request.visibility.wireValue,
                        collectionIdsJson = encodedCollections,
                        tagsJson = encodedTags,
                        ocrText = perUriOcr?.first ?: request.ocrText,
                        ocrStatus = perUriOcr?.second ?: request.ocrStatus,
                        status = UploadQueueStatus.PENDING,
                        attemptCount = 0,
                        remoteMediaId = null,
                        lastErrorCode = null,
                        lastErrorMessage = null,
                        createdAt = nowMs,
                        updatedAt = nowMs,
                    )
                }
            }

            is IngestRequest.RemoteUrl -> {
                listOf(
                    PendingUploadEntity(
                        id = idFactory(),
                        ingestKind = UploadQueueKind.REMOTE_URL,
                        localUri = null,
                        remoteUrl = request.url.trim(),
                        mimeType = null,
                        sourceUrl = request.url.trim(),
                        sourceApp = null,
                        title = null,
                        note = normalizedNote,
                        visibility = request.visibility.wireValue,
                        collectionIdsJson = encodedCollections,
                        tagsJson = encodedTags,
                        ocrText = null,
                        ocrStatus = null,
                        status = UploadQueueStatus.PENDING,
                        attemptCount = 0,
                        remoteMediaId = null,
                        lastErrorCode = null,
                        lastErrorMessage = null,
                        createdAt = nowMs,
                        updatedAt = nowMs,
                    ),
                )
            }
        }
    }
}
