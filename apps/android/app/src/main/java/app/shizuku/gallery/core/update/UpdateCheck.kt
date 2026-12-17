package app.shizuku.gallery.core.update

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.shizuku.gallery.BuildConfig
import app.shizuku.gallery.R
import app.shizuku.gallery.ShizukuApp
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.network.ShizukuJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.TimeUnit

const val LATEST_RELEASE_URL = "https://api.github.com/repos/sin6626/shizuku/releases/latest"

@Serializable
data class LatestRelease(
    @SerialName("tag_name") val tagName: String,
    @SerialName("html_url") val htmlUrl: String,
)

private val VERSION_PATTERN = Regex("""\d+(\.\d+)*""")

private fun versionParts(raw: String): List<Int> {
    require(VERSION_PATTERN.matches(raw)) { "版本号无法解析: '$raw'" }
    return raw.split('.').map { it.toInt() }
}

/** `v0.1.10` against `0.1.9-debug`: the tag drops its `v`, the installed name drops its `-suffix`, then dotted parts compare as numbers. */
fun isNewerRelease(tag: String, installedVersion: String): Boolean {
    val release = versionParts(tag.removePrefix("v"))
    val installed = versionParts(installedVersion.substringBefore('-'))
    for (i in 0 until maxOf(release.size, installed.size)) {
        val diff = release.getOrElse(i) { 0 }.compareTo(installed.getOrElse(i) { 0 })
        if (diff != 0) return diff > 0
    }
    return false
}

/** Network or HTTP trouble throws [IOException]; a body we cannot read throws [IllegalArgumentException]. */
suspend fun fetchLatestRelease(httpClient: OkHttpClient, url: String = LATEST_RELEASE_URL): LatestRelease {
    val request = Request.Builder()
        .url(url)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "Shizuku-Android")
        .build()
    val body = withContext(Dispatchers.IO) {
        httpClient.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw IOException("GitHub releases/latest 返回 HTTP ${response.code}")
            response.body?.string().orEmpty()
        }
    }
    val release = ShizukuJson.decodeFromString(LatestRelease.serializer(), body)
    require(release.htmlUrl.startsWith("https://github.com/")) { "发布页地址不是 GitHub: '${release.htmlUrl}'" }
    return release
}

/** Tells the user about a newer release once per tag. Returns the release it told them about, or null. */
suspend fun checkForUpdate(
    fetchLatest: suspend () -> LatestRelease,
    installedVersion: String,
    configStore: ShizukuConfigStore,
    notify: (LatestRelease) -> Boolean,
): LatestRelease? {
    val release = fetchLatest()
    if (!isNewerRelease(release.tagName, installedVersion)) return null
    if (configStore.currentLastNotifiedReleaseTag() == release.tagName) return null
    if (!notify(release)) return null
    configStore.setLastNotifiedReleaseTag(release.tagName)
    return release
}

/** Returns false when the user has not let us post notifications. */
fun postUpdateNotification(context: Context, release: LatestRelease): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
        PackageManager.PERMISSION_GRANTED
    ) {
        return false
    }
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return false

    manager.createNotificationChannel(
        NotificationChannelCompat.Builder(UPDATE_CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_DEFAULT)
            .setName("应用更新")
            .build(),
    )
    val openRelease = PendingIntent.getActivity(
        context,
        0,
        Intent(Intent.ACTION_VIEW, Uri.parse(release.htmlUrl)),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val notification = NotificationCompat.Builder(context, UPDATE_CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_launcher_monochrome)
        .setContentTitle("Shizuku 有新版本 ${release.tagName.removePrefix("v")}")
        .setContentText("点开去下载")
        .setContentIntent(openRelease)
        .setAutoCancel(true)
        .build()
    manager.notify(UPDATE_NOTIFICATION_ID, notification)
    return true
}

private const val UPDATE_CHANNEL_ID = "app_update"
private const val UPDATE_NOTIFICATION_ID = 1001

class UpdateCheckWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val container = ShizukuApp.resolveContainer(applicationContext)
        return try {
            checkForUpdate(
                fetchLatest = { fetchLatestRelease(container.apiClient.httpClient) },
                installedVersion = BuildConfig.VERSION_NAME,
                configStore = container.configStore,
                notify = { postUpdateNotification(applicationContext, it) },
            )
            Result.success()
        } catch (err: IOException) {
            Log.w(TAG, "检查新版本时网络失败，稍后重试", err)
            Result.retry()
        } catch (err: IllegalArgumentException) {
            // Includes kotlinx SerializationException: GitHub answered something we cannot read.
            Log.e(TAG, "检查新版本时无法解析发布信息", err)
            Result.failure()
        }
    }

    companion object {
        private const val TAG = "UpdateCheckWorker"
        private const val UNIQUE_WORK_NAME = "shizuku_update_check"

        fun schedule(workManager: WorkManager) {
            val request = PeriodicWorkRequestBuilder<UpdateCheckWorker>(1, TimeUnit.DAYS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            workManager.enqueueUniquePeriodicWork(UNIQUE_WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
        }
    }
}
