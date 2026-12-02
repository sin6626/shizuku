package app.shizuku.gallery.core.queue

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [PendingUploadEntity::class],
    version = 1,
    exportSchema = true,
)
abstract class ShizukuDatabase : RoomDatabase() {
    abstract fun pendingUploadDao(): PendingUploadDao

    companion object {
        private const val DATABASE_NAME = "shizuku_offline_queue.db"

        fun create(context: Context): ShizukuDatabase =
            Room.databaseBuilder(
                context.applicationContext,
                ShizukuDatabase::class.java,
                DATABASE_NAME,
            ).build()
    }
}
