package app.shizuku.gallery.core.share

import android.Manifest
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import java.io.File
import java.io.IOException

/** Where saved originals go: the phone's Pictures, in a folder of their own. */
const val ALBUM_FOLDER = "Shizuku"

/** Android 9 still asks before an app may write to shared storage; 10 and later let it add its own pictures. */
fun needsStoragePermission(context: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED

/**
 * Puts a prepared original into the phone's album under Pictures/Shizuku, the one place the app ever writes to
 * MediaStore: forwarding and copying stay in its private cache. A half-written entry is removed again.
 */
fun saveToAlbum(context: Context, prepared: PreparedForwardMedia) {
    val name = "Shizuku_${prepared.file.name.removePrefix("shizuku_")}"
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        @Suppress("DEPRECATION")
        val folder = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), ALBUM_FOLDER)
        if (!folder.isDirectory && !folder.mkdirs()) throw IOException("建不了相册文件夹")
        val target = File(folder, name)
        prepared.file.copyTo(target, overwrite = true)
        MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf(prepared.mimeType), null)
        return
    }
    val resolver = context.contentResolver
    val values = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, name)
        put(MediaStore.MediaColumns.MIME_TYPE, prepared.mimeType)
        put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/$ALBUM_FOLDER")
        put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val uri = resolver.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
        ?: throw IOException("相册不让写入")
    try {
        val out = resolver.openOutputStream(uri) ?: throw IOException("相册不让写入")
        out.use { sink -> prepared.file.inputStream().use { it.copyTo(sink) } }
        resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
    } catch (err: Exception) {
        resolver.delete(uri, null, null)
        throw err
    }
}
