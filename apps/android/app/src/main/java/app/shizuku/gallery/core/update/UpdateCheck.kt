package app.shizuku.gallery.core.update

import android.util.Log
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.network.ShizukuJson
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException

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

/**
 * The in-app "有新版本" row: one GitHub look per [check], and a tag the user closed or downloaded never shows again.
 * A failed look is only logged; nothing shows and nothing breaks.
 */
class UpdateReminder(
    private val configStore: ShizukuConfigStore,
    private val scope: CoroutineScope,
) {
    private val _release = MutableStateFlow<LatestRelease?>(null)
    val release: StateFlow<LatestRelease?> = _release.asStateFlow()

    suspend fun check(fetchLatest: suspend () -> LatestRelease, installedVersion: String) {
        val latest = try {
            fetchLatest().takeIf { isNewerRelease(it.tagName, installedVersion) }
        } catch (err: IOException) {
            Log.w(TAG, "检查新版本时网络失败", err)
            return
        } catch (err: IllegalArgumentException) {
            // Includes kotlinx SerializationException and an unreadable tag: GitHub answered something we cannot read.
            Log.w(TAG, "检查新版本时无法解析发布信息", err)
            return
        }
        if (latest != null && configStore.currentDismissedReleaseTag() != latest.tagName) {
            _release.value = latest
        }
    }

    /** Hides the row at once; the returned job is the tag being written down. */
    fun dismiss(): Job? {
        val shown = _release.value ?: return null
        _release.value = null
        return scope.launch { configStore.setDismissedReleaseTag(shown.tagName) }
    }

    private companion object {
        const val TAG = "UpdateReminder"
    }
}
