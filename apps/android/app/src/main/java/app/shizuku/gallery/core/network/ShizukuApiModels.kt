package app.shizuku.gallery.core.network

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonObject

object ShizukuApiConstants {
    const val MAX_UPLOAD_BYTES: Long = 25L * 1024L * 1024L

    /** Pictures in one batch request. */
    const val MAX_BATCH_SIZE = 100

    val ALLOWED_MIME_TYPES: Set<String> = setOf(
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif",
    )
}

val ShizukuJson: Json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = false
}

@Serializable
data class ApiErrorPayload(
    val code: String,
    val message: String,
    val details: JsonObject? = null,
)

@Serializable
data class ApiErrorEnvelope(
    val error: ApiErrorPayload,
)

@Serializable
data class AdminMediaDto(
    val id: String,
    val sha256: String,
    val mediaType: String,
    val mimeType: String,
    val sizeBytes: Long,
    val width: Int,
    val height: Int,
    val durationMs: Long? = null,
    val thumbUrl: String,
    val displayUrl: String,
    val originalUrl: String? = null,
    val thumbhash: String,
    val dominantColor: String? = null,
    val title: String? = null,
    val note: String? = null,
    val sourceUrl: String? = null,
    val sourceApp: String? = null,
    val ingestSource: String = "upload",
    val ocrText: String = "",
    val ocrStatus: String = "pending",
    val agentSummary: String = "",
    val visibility: String = "private",
    val publicSynced: Boolean = false,
    val tags: List<String> = emptyList(),
    val collectionIds: List<String> = emptyList(),
    val createdAt: Long,
    val updatedAt: Long,
    val deletedAt: Long? = null,
)

@Serializable
data class AdminCollectionDto(
    val id: String,
    val slug: String,
    val name: String,
    val description: String = "",
    val coverMediaId: String? = null,
    val coverThumbUrl: String? = null,
    val visibility: String = "private",
    val sortOrder: Int = 0,
    val mediaCount: Int = 0,
    val createdAt: Long,
    val updatedAt: Long,
)

@Serializable
data class MediaListResponse(
    val items: List<AdminMediaDto>,
    val nextCursor: String? = null,
)

@Serializable
data class CollectionsListResponse(
    val items: List<AdminCollectionDto>,
)

@Serializable
data class CollectionCreateRequest(
    val name: String,
)

@Serializable
data class CollectionEnvelopeResponse(
    val collection: AdminCollectionDto,
)

@Serializable
data class UploadInitRequest(
    val sha256: String,
    val mimeType: String,
    val sizeBytes: Long,
    val collectionIds: List<String>? = null,
    val tags: List<String>? = null,
    val visibility: String? = null,
    val title: String? = null,
    val note: String? = null,
    val sourceUrl: String? = null,
    val sourceApp: String? = null,
    val ocrText: String? = null,
    val ocrStatus: String? = null,
)

@Serializable
data class RequiredPutHeaders(
    @SerialName("content-type")
    val contentType: String,
    @SerialName("content-length")
    val contentLength: String,
)

@OptIn(ExperimentalSerializationApi::class)
@Serializable
@JsonClassDiscriminator("status")
sealed interface UploadInitResponse {
    @Serializable
    @SerialName("deduplicated")
    data class Deduplicated(
        val media: AdminMediaDto,
    ) : UploadInitResponse

    @Serializable
    @SerialName("restored")
    data class Restored(
        val media: AdminMediaDto,
    ) : UploadInitResponse

    @Serializable
    @SerialName("upload_required")
    data class UploadRequired(
        val uploadId: String,
        val putUrl: String,
        val expiresAt: Long,
        val requiredHeaders: RequiredPutHeaders,
    ) : UploadInitResponse
}

@Serializable
data class UploadCompleteRequest(
    val uploadId: String,
    val collectionIds: List<String>? = null,
    val tags: List<String>? = null,
    val visibility: String? = null,
    val title: String? = null,
    val note: String? = null,
    val sourceUrl: String? = null,
    val sourceApp: String? = null,
    val ocrText: String? = null,
    val ocrStatus: String? = null,
)

@Serializable
data class UploadCompleteResponse(
    val media: AdminMediaDto,
)

@Serializable
data class MediaOcrUpdateRequest(
    val ocrText: String,
    val ocrStatus: String,
)

@Serializable
data class MediaEnvelopeResponse(
    val media: AdminMediaDto,
)

@Serializable
data class MediaDetailResponse(
    val media: AdminMediaDto,
    val collections: List<AdminCollectionDto> = emptyList(),
)

@Serializable
data class MediaBatchResponse(
    val affectedCount: Int,
)

@Serializable
data class DeleteMediaResponse(
    val id: String,
    val deleted: Boolean,
    val permanent: Boolean = false,
    val deletedAt: Long? = null,
)

/**
 * Explicit partial-update descriptor for PATCH /api/v1/media/:id so callers can distinguish
 * "leave field untouched" from "explicitly clear nullable field to null".
 */
data class MediaPatchInput(
    val updateTitle: Boolean = false,
    val title: String? = null,
    val updateNote: Boolean = false,
    val note: String? = null,
    val updateSourceUrl: Boolean = false,
    val sourceUrl: String? = null,
    val tags: List<String>? = null,
    val visibility: String? = null,
    val collectionIds: List<String>? = null,
)

/**
 * V2 reserved payload for POST /api/v1/ingest/url.
 */
@Serializable
data class RemoteUrlIngestRequest(
    val url: String,
    val collectionIds: List<String>? = null,
    val tags: List<String>? = null,
    val visibility: String? = null,
    val note: String? = null,
)
