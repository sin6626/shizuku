package app.shizuku.gallery.core.update

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.FileProvider
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.network.Sha256Hasher
import app.shizuku.gallery.core.network.ShizukuJson
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException

const val LATEST_RELEASE_URL = "https://api.github.com/repos/sin6626/shizuku/releases/latest"

@Serializable
data class LatestRelease(
    @SerialName("tag_name") val tagName: String,
    val assets: List<ReleaseAsset> = emptyList(),
) {
    val version: String get() = tagName.removePrefix("v")

    /** The one file a phone installs; the release also carries its checksums. */
    val apk: ReleaseAsset? get() = assets.firstOrNull { it.name.endsWith(".apk") }
}

@Serializable
data class ReleaseAsset(
    val name: String,
    @SerialName("browser_download_url") val url: String,
    val size: Long,
    /** `sha256:<hex>`, worked out by GitHub when the file was uploaded. */
    val digest: String,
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
    val apk = requireNotNull(release.apk) { "发布 ${release.tagName} 里没有安装包" }
    require(apk.url.startsWith("https://github.com/")) { "安装包地址不是 GitHub: '${apk.url}'" }
    return release
}

/**
 * Downloads the release's APK into [dir] and checks it against GitHub's own SHA-256, so a cut-off or altered file
 * never reaches the installer. One already there and whole is used as it is.
 */
suspend fun downloadReleaseApk(
    httpClient: OkHttpClient,
    release: LatestRelease,
    dir: File,
    onPercent: (Int) -> Unit,
): File = withContext(Dispatchers.IO) {
    val apk = requireNotNull(release.apk) { "发布 ${release.tagName} 里没有安装包" }
    val expected = apk.digest.removePrefix("sha256:")
    val file = File(dir, "shizuku-${release.version}.apk")
    if (file.length() > 0 && file.sha256() == expected) return@withContext file

    if (!dir.isDirectory && !dir.mkdirs()) throw IOException("建不了更新文件夹")
    val request = Request.Builder().url(apk.url).header("User-Agent", "Shizuku-Android").build()
    httpClient.newCall(request).execute().use { response ->
        if (!response.isSuccessful) throw IOException("下载安装包返回 HTTP ${response.code}")
        val source = response.body?.byteStream() ?: throw IOException("下载安装包没有内容")
        file.outputStream().use { sink ->
            val buffer = ByteArray(64 * 1024)
            var written = 0L
            while (true) {
                ensureActive()
                val read = source.read(buffer)
                if (read < 0) break
                sink.write(buffer, 0, read)
                written += read
                if (apk.size > 0) onPercent((written * 100 / apk.size).toInt().coerceIn(0, 100))
            }
        }
    }
    if (file.length() == 0L || file.sha256() != expected) {
        file.delete()
        throw IOException("安装包不完整，校验没通过")
    }
    file
}

private fun File.sha256(): String = Sha256Hasher.compute(inputStream(), maxBytes = Long.MAX_VALUE).sha256Hex

/** Hands the APK to Android's installer, which asks the person itself and refuses one signed by anybody else. */
private fun installApk(context: Context, apk: File) {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apk)
    context.startActivity(
        Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
    )
}

/** What [UpdateReminder] needs from outside: where releases come from and how one gets onto the phone. */
class ReleaseSource(
    val latest: suspend () -> LatestRelease,
    val download: suspend (release: LatestRelease, onPercent: (Int) -> Unit) -> File,
    val install: (File) -> Unit,
    /** Called when nothing newer is out: a downloaded APK has done its job. */
    val clear: suspend () -> Unit = {},
)

fun gitHubReleases(context: Context, httpClient: OkHttpClient): ReleaseSource {
    val dir = File(context.cacheDir, "updates")
    return ReleaseSource(
        latest = { fetchLatestRelease(httpClient) },
        download = { release, onPercent -> downloadReleaseApk(httpClient, release, dir, onPercent) },
        install = { apk -> installApk(context, apk) },
        clear = { withContext(Dispatchers.IO) { dir.listFiles()?.forEach { it.delete() } } },
    )
}

enum class UpdateStep { IDLE, CHECKING, CURRENT, AVAILABLE, DOWNLOADING, READY }

data class UpdateState(
    val step: UpdateStep = UpdateStep.IDLE,
    /** The newer release, once one is known. */
    val release: LatestRelease? = null,
    val percent: Int = 0,
    /** Whether the dock says so too; settings always does. */
    val showsRow: Boolean = false,
) {
    val busy: Boolean get() = step == UpdateStep.CHECKING || step == UpdateStep.DOWNLOADING

    /** The word on the one control that moves the update on, in the dock and in settings alike. */
    val action: String
        get() = when (step) {
            UpdateStep.IDLE -> "检查更新"
            UpdateStep.CHECKING -> "正在检查"
            UpdateStep.CURRENT -> "已是最新"
            UpdateStep.AVAILABLE -> "下载"
            UpdateStep.DOWNLOADING -> "$percent%"
            UpdateStep.READY -> "安装"
        }
}

/**
 * The app's own update: looks at GitHub once per start and whenever asked, downloads inside the app, then opens the
 * installer. A version closed in the dock stays out of the dock but not out of settings. The look at the start keeps
 * its failures to the log; anything the person asked for says what went wrong.
 */
class UpdateReminder(
    private val configStore: ShizukuConfigStore,
    private val scope: CoroutineScope,
    private val source: ReleaseSource?,
    private val installedVersion: String,
    private val onProblem: (String) -> Unit,
) {
    private val _state = MutableStateFlow(UpdateState())
    val state: StateFlow<UpdateState> = _state.asStateFlow()

    fun checkQuietly(): Job? = check(asked = false)

    /** The next step, whichever it is: look, download, or install. */
    fun proceed(): Job? {
        val current = _state.value
        return when {
            current.busy -> null
            current.release == null -> check(asked = true)
            else -> downloadAndInstall(current.release)
        }
    }

    private fun check(asked: Boolean): Job? {
        val source = source ?: return null
        if (_state.value.busy) return null
        _state.value = UpdateState(UpdateStep.CHECKING)
        return scope.launch {
            _state.value = try {
                val latest = source.latest()
                if (isNewerRelease(latest.tagName, installedVersion)) {
                    val closed = configStore.currentDismissedReleaseTag() == latest.tagName
                    UpdateState(UpdateStep.AVAILABLE, latest, showsRow = !closed)
                } else {
                    source.clear()
                    UpdateState(UpdateStep.CURRENT)
                }
            } catch (err: IOException) {
                Log.w(TAG, "检查新版本时网络失败", err)
                if (asked) onProblem("连不上 GitHub，没查到新版本")
                UpdateState()
            } catch (err: IllegalArgumentException) {
                // Includes kotlinx SerializationException and an unreadable tag: GitHub answered something we cannot read.
                Log.e(TAG, "检查新版本时无法解析发布信息", err)
                if (asked) onProblem("GitHub 的发布信息读不懂")
                UpdateState()
            }
        }
    }

    /** Also the way back in when the installer was closed: a whole APK is not downloaded twice. */
    private fun downloadAndInstall(release: LatestRelease): Job? {
        val source = source ?: return null
        _state.update { it.copy(step = UpdateStep.DOWNLOADING, percent = 0) }
        return scope.launch {
            try {
                val apk = source.download(release) { percent -> _state.update { it.copy(percent = percent) } }
                _state.update { it.copy(step = UpdateStep.READY) }
                source.install(apk)
            } catch (err: IOException) {
                Log.w(TAG, "下载新版本失败", err)
                _state.update { it.copy(step = UpdateStep.AVAILABLE) }
                onProblem("新版本没下载成，再点一次重试")
            } catch (err: ActivityNotFoundException) {
                Log.e(TAG, "打不开系统安装器", err)
                onProblem("打不开系统安装器")
            }
        }
    }

    /** Hides the row at once; the returned job is the tag being written down. */
    fun dismiss(): Job? {
        val shown = _state.value.takeIf { it.showsRow }?.release ?: return null
        _state.update { it.copy(showsRow = false) }
        return scope.launch { configStore.setDismissedReleaseTag(shown.tagName) }
    }

    private companion object {
        const val TAG = "UpdateReminder"
    }
}
