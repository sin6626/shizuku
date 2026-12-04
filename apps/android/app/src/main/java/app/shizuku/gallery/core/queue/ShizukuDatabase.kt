package app.shizuku.gallery.core.queue

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import app.shizuku.gallery.core.cache.CachedMediaEntity
import app.shizuku.gallery.core.cache.MediaCacheDao

@Database(
    entities = [PendingUploadEntity::class, CachedMediaEntity::class],
    version = 2,
    exportSchema = true,
)
abstract class ShizukuDatabase : RoomDatabase() {
    abstract fun pendingUploadDao(): PendingUploadDao

    abstract fun mediaCacheDao(): MediaCacheDao

    companion object {
        internal const val DATABASE_NAME = "shizuku_offline_queue.db"

        /** Never destructive: the queue may hold pictures that exist nowhere else yet. */
        private val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE `pending_uploads` ADD COLUMN `ocr_reason` TEXT")
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `media_cache` " +
                        "(`position` INTEGER NOT NULL, `server` TEXT NOT NULL, `json` TEXT NOT NULL, PRIMARY KEY(`position`))",
                )
            }
        }

        fun create(context: Context): ShizukuDatabase =
            Room.databaseBuilder(
                context.applicationContext,
                ShizukuDatabase::class.java,
                DATABASE_NAME,
            ).addMigrations(MIGRATION_1_2).build()
    }
}
