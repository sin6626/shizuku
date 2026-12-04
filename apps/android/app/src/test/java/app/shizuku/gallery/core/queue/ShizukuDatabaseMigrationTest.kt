package app.shizuku.gallery.core.queue

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.test.core.app.ApplicationProvider
import app.shizuku.gallery.core.cache.WallCache
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ShizukuDatabaseMigrationTest {
    /** The tables exactly as version 0.1.0 left them on the phone, with one picture still waiting. */
    @Test
    fun aPictureWaitingInTheOldQueueIsStillThereAfterTheUpdate() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val path = context.getDatabasePath(ShizukuDatabase.DATABASE_NAME)
        path.parentFile!!.mkdirs()
        SQLiteDatabase.openOrCreateDatabase(path, null).use { old ->
            old.execSQL(
                "CREATE TABLE `pending_uploads` (`id` TEXT NOT NULL, `ingest_kind` TEXT NOT NULL, `local_uri` TEXT, " +
                    "`remote_url` TEXT, `mime_type` TEXT, `source_url` TEXT, `source_app` TEXT, `title` TEXT, `note` TEXT, " +
                    "`visibility` TEXT NOT NULL, `collection_ids_json` TEXT NOT NULL, `tags_json` TEXT NOT NULL, " +
                    "`ocr_text` TEXT, `ocr_status` TEXT, `status` TEXT NOT NULL, `attempt_count` INTEGER NOT NULL, " +
                    "`remote_media_id` TEXT, `last_error_code` TEXT, `last_error_message` TEXT, " +
                    "`created_at` INTEGER NOT NULL, `updated_at` INTEGER NOT NULL, PRIMARY KEY(`id`))",
            )
            old.execSQL("CREATE INDEX `index_pending_uploads_status_created_at` ON `pending_uploads` (`status`, `created_at`)")
            old.execSQL(
                "INSERT INTO pending_uploads (id, ingest_kind, visibility, collection_ids_json, tags_json, status, " +
                    "attempt_count, created_at, updated_at) VALUES ('waiting', 'local_image', 'private', '[]', '[]', 'pending', 0, 1, 1)",
            )
            old.version = 1
        }

        val database = ShizukuDatabase.create(context)
        assertEquals("pending", database.pendingUploadDao().getById("waiting")?.status)
        database.pendingUploadDao().updateOcrReason("waiting", "ocr_timeout")
        assertEquals("ocr_timeout", database.pendingUploadDao().getById("waiting")?.ocrReason)
        assertEquals(0, WallCache(database.mediaCacheDao()).read("https://gallery.example.com").size)
        database.close()
    }
}
