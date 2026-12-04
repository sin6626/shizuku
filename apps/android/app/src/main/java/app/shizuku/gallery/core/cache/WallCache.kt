package app.shizuku.gallery.core.cache

import android.util.Log
import androidx.room.Dao
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Transaction
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException

/** One picture of the wall as it was last seen. */
@Entity(tableName = "media_cache")
data class CachedMediaEntity(
    @PrimaryKey
    val position: Int,
    val server: String,
    val json: String,
)

@Dao
interface MediaCacheDao {
    @Query("SELECT json FROM media_cache WHERE server = :server ORDER BY position")
    suspend fun read(server: String): List<String>

    @Query("DELETE FROM media_cache")
    suspend fun clear()

    @Insert
    suspend fun insertAll(items: List<CachedMediaEntity>)

    @Transaction
    suspend fun replaceAll(items: List<CachedMediaEntity>) {
        clear()
        insertAll(items)
    }
}

/** The first screenful, kept so that the next start has pictures on the wall before the server has answered. */
class WallCache(private val dao: MediaCacheDao) {
    suspend fun read(server: String): List<AdminMediaDto> = withContext(Dispatchers.Default) {
        try {
            dao.read(server).map { ShizukuJson.decodeFromString(AdminMediaDto.serializer(), it) }
        } catch (err: SerializationException) {
            Log.w("ShizukuWallCache", "Written by another version, starting empty", err)
            emptyList()
        }
    }

    suspend fun write(server: String, items: List<AdminMediaDto>) = withContext(Dispatchers.Default) {
        dao.replaceAll(
            items.take(MAX_ITEMS).mapIndexed { position, media ->
                // The original's address is short-lived and only needed for forwarding.
                val json = ShizukuJson.encodeToString(AdminMediaDto.serializer(), media.copy(originalUrl = null))
                CachedMediaEntity(position, server, json)
            },
        )
    }

    private companion object {
        const val MAX_ITEMS = 40
    }
}
