package app.shizuku.gallery.core.queue

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

object UploadQueueKind {
    const val LOCAL_IMAGE = "local_image"
    const val REMOTE_URL = "remote_url"
}

object UploadQueueStatus {
    const val PENDING = "pending"
    const val UPLOADING = "uploading"
    const val COMPLETED = "completed"
    const val DEDUPLICATED = "deduplicated"
    const val RESTORED = "restored"
    const val FAILED = "failed"

    val ACTIVE_STATUSES: Set<String> = setOf(PENDING, UPLOADING)
    val TERMINAL_SUCCESS_STATUSES: Set<String> = setOf(COMPLETED, DEDUPLICATED, RESTORED)
}

@Entity(
    tableName = "pending_uploads",
    indices = [
        Index(value = ["status", "created_at"]),
    ],
)
data class PendingUploadEntity(
    @PrimaryKey
    val id: String,
    @ColumnInfo(name = "ingest_kind")
    val ingestKind: String,
    @ColumnInfo(name = "local_uri")
    val localUri: String?,
    @ColumnInfo(name = "remote_url")
    val remoteUrl: String?,
    @ColumnInfo(name = "mime_type")
    val mimeType: String?,
    @ColumnInfo(name = "source_url")
    val sourceUrl: String?,
    @ColumnInfo(name = "source_app")
    val sourceApp: String?,
    val title: String?,
    val note: String?,
    val visibility: String,
    @ColumnInfo(name = "collection_ids_json")
    val collectionIdsJson: String,
    @ColumnInfo(name = "tags_json")
    val tagsJson: String,
    @ColumnInfo(name = "ocr_text")
    val ocrText: String?,
    @ColumnInfo(name = "ocr_status")
    val ocrStatus: String?,
    val status: String,
    @ColumnInfo(name = "attempt_count")
    val attemptCount: Int,
    @ColumnInfo(name = "remote_media_id")
    val remoteMediaId: String?,
    @ColumnInfo(name = "last_error_code")
    val lastErrorCode: String?,
    @ColumnInfo(name = "last_error_message")
    val lastErrorMessage: String?,
    @ColumnInfo(name = "created_at")
    val createdAt: Long,
    @ColumnInfo(name = "updated_at")
    val updatedAt: Long,
    /** Why the text in the picture is not read yet, as the recognizer put it. */
    @ColumnInfo(name = "ocr_reason")
    val ocrReason: String? = null,
)
