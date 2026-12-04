package app.shizuku.gallery.core.queue

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface PendingUploadDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAll(entities: List<PendingUploadEntity>)

    @Query("SELECT * FROM pending_uploads WHERE id = :id LIMIT 1")
    suspend fun getById(id: String): PendingUploadEntity?

    @Query("SELECT * FROM pending_uploads ORDER BY created_at DESC")
    fun observeAll(): Flow<List<PendingUploadEntity>>

    @Query("SELECT COUNT(*) FROM pending_uploads WHERE status IN ('pending', 'uploading')")
    fun observeActiveCount(): Flow<Int>

    @Query(
        """
        UPDATE pending_uploads
        SET status = :status,
            attempt_count = :attemptCount,
            last_error_code = :errorCode,
            last_error_message = :errorMessage,
            updated_at = :updatedAt
        WHERE id = :id
        """,
    )
    suspend fun updateProgress(
        id: String,
        status: String,
        attemptCount: Int,
        errorCode: String?,
        errorMessage: String?,
        updatedAt: Long,
    )

    @Query(
        """
        UPDATE pending_uploads
        SET status = :status,
            remote_media_id = :remoteMediaId,
            last_error_code = NULL,
            last_error_message = NULL,
            updated_at = :updatedAt
        WHERE id = :id
        """,
    )
    suspend fun markSuccess(
        id: String,
        status: String,
        remoteMediaId: String,
        updatedAt: Long,
    )

    @Query("UPDATE pending_uploads SET ocr_reason = :reason WHERE id = :id")
    suspend fun updateOcrReason(id: String, reason: String?)

    @Query("DELETE FROM pending_uploads WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query(
        """
        DELETE FROM pending_uploads
        WHERE status IN ('completed', 'deduplicated', 'restored')
          AND updated_at < :cutoffEpochMs
        """,
    )
    suspend fun deleteCompletedBefore(cutoffEpochMs: Long)
}
