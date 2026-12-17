package app.shizuku.gallery.core.config

import android.content.Context
import android.content.SharedPreferences
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import app.shizuku.gallery.core.share.ClipboardSnapshotSignature
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.net.URI

private val Context.shizukuConfigDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "shizuku_config",
)

data class ShizukuConfig(
    val serverBaseUrl: String = "",
    val apiToken: String = "",
) {
    val isConfigured: Boolean
        get() = serverBaseUrl.isNotBlank() && apiToken.isNotBlank()
}

object ServerUrlNormalizer {
    /**
     * Trims whitespace, validates http/https scheme and host, and strips trailing slashes.
     */
    fun normalize(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        require(trimmed.isNotEmpty()) { "服务端地址不能为空" }

        val parsed = try {
            URI(trimmed)
        } catch (err: Exception) {
            throw IllegalArgumentException("服务端地址格式无效", err)
        }

        val scheme = parsed.scheme?.lowercase()
        require(scheme == "http" || scheme == "https") {
            "服务端地址必须以 http:// 或 https:// 开头"
        }
        require(!parsed.host.isNullOrBlank()) {
            "服务端地址缺少有效主机名"
        }
        require(parsed.rawQuery == null && parsed.rawFragment == null) {
            "服务端地址不应包含查询参数或锚点"
        }
        return trimmed
    }
}

class ShizukuConfigStore(
    private val dataStore: DataStore<Preferences>,
    private val bootThemePrefs: SharedPreferences? = null,
    /** Hands the choice to the system as well, which paints the next cold start before any of our code runs. */
    private val applySystemThemeMode: (ThemeMode) -> Unit = {},
) {
    constructor(context: Context) : this(
        dataStore = context.applicationContext.shizukuConfigDataStore,
        bootThemePrefs = context.applicationContext.getSharedPreferences(
            BOOT_THEME_PREFS_NAME,
            Context.MODE_PRIVATE,
        ),
        applySystemThemeMode = { mode -> applyApplicationNightMode(context.applicationContext, mode) },
    )

    val configFlow: Flow<ShizukuConfig> = dataStore.data
        .map { prefs ->
            ShizukuConfig(
                serverBaseUrl = prefs[KEY_SERVER_BASE_URL].orEmpty(),
                apiToken = prefs[KEY_API_TOKEN].orEmpty(),
            )
        }
        .distinctUntilChanged()

    val themeModeFlow: Flow<ThemeMode> = dataStore.data
        .map { prefs -> ThemeMode.fromWireValue(prefs[KEY_THEME_MODE]) }
        .distinctUntilChanged()

    val lastHandledClipboardSignatureFlow: Flow<String?> = dataStore.data
        .map { prefs -> prefs[KEY_LAST_HANDLED_CLIPBOARD_SIGNATURE]?.takeIf { it.isNotBlank() } }
        .distinctUntilChanged()

    suspend fun currentConfig(): ShizukuConfig = configFlow.first()

    suspend fun currentThemeMode(): ThemeMode = themeModeFlow.first()

    suspend fun currentLastHandledClipboardSignature(): String? = lastHandledClipboardSignatureFlow.first()

    /**
     * Persists a handled clipboard snapshot signature only when it carries a real OS timestamp (> 0).
     * Degenerate timestamp <= 0 signatures are refused here and must stay memory-only.
     */
    suspend fun setLastHandledClipboardSignature(signature: ClipboardSnapshotSignature): Boolean {
        if (!signature.isPersistable || signature.value.isBlank()) {
            return false
        }
        dataStore.edit { prefs ->
            prefs[KEY_LAST_HANDLED_CLIPBOARD_SIGNATURE] = signature.value
        }
        return true
    }

    /**
     * Synchronous boot-time hint used before the first Compose frame so an explicit Dark or Light
     * override never flashes the wrong window background during cold start.
     */
    fun peekCachedThemeMode(): ThemeMode =
        ThemeMode.fromWireValue(bootThemePrefs?.getString(KEY_THEME_MODE_RAW, null))

    suspend fun setThemeMode(mode: ThemeMode): ThemeMode {
        mirrorBootThemeMode(mode)
        applySystemThemeMode(mode)
        dataStore.edit { prefs ->
            if (mode == ThemeMode.SYSTEM) {
                prefs.remove(KEY_THEME_MODE)
            } else {
                prefs[KEY_THEME_MODE] = mode.wireValue
            }
        }
        return mode
    }

    suspend fun save(serverBaseUrl: String, apiToken: String): ShizukuConfig {
        val normalizedUrl = ServerUrlNormalizer.normalize(serverBaseUrl)
        val trimmedToken = apiToken.trim()
        require(trimmedToken.isNotEmpty()) { "API Token 不能为空" }

        dataStore.edit { prefs ->
            prefs[KEY_SERVER_BASE_URL] = normalizedUrl
            prefs[KEY_API_TOKEN] = trimmedToken
        }
        return ShizukuConfig(serverBaseUrl = normalizedUrl, apiToken = trimmedToken)
    }

    suspend fun currentLastNotifiedReleaseTag(): String? = dataStore.data.first()[KEY_LAST_NOTIFIED_RELEASE_TAG]

    suspend fun setLastNotifiedReleaseTag(tag: String) {
        dataStore.edit { prefs -> prefs[KEY_LAST_NOTIFIED_RELEASE_TAG] = tag }
    }

    /** True only on the very first call, so the notification permission is asked for once and never again. */
    suspend fun claimNotificationPermissionAsk(): Boolean {
        var firstAsk = false
        dataStore.edit { prefs ->
            firstAsk = prefs[KEY_NOTIFICATION_PERMISSION_ASKED] != true
            prefs[KEY_NOTIFICATION_PERMISSION_ASKED] = true
        }
        return firstAsk
    }

    /** Clears only server credentials; the user's appearance preference stays intact. */
    suspend fun clear() {
        dataStore.edit { prefs ->
            prefs.remove(KEY_SERVER_BASE_URL)
            prefs.remove(KEY_API_TOKEN)
        }
    }

    private fun mirrorBootThemeMode(mode: ThemeMode) {
        val prefs = bootThemePrefs ?: return
        prefs.edit().apply {
            if (mode == ThemeMode.SYSTEM) {
                remove(KEY_THEME_MODE_RAW)
            } else {
                putString(KEY_THEME_MODE_RAW, mode.wireValue)
            }
        }.apply()
    }

    companion object {
        private const val BOOT_THEME_PREFS_NAME = "shizuku_theme_boot"
        private const val KEY_THEME_MODE_RAW = "theme_mode"
        private val KEY_SERVER_BASE_URL = stringPreferencesKey("server_base_url")
        private val KEY_API_TOKEN = stringPreferencesKey("api_token")
        private val KEY_THEME_MODE = stringPreferencesKey(KEY_THEME_MODE_RAW)
        private val KEY_LAST_HANDLED_CLIPBOARD_SIGNATURE =
            stringPreferencesKey("last_handled_clipboard_signature")
        private val KEY_LAST_NOTIFIED_RELEASE_TAG = stringPreferencesKey("last_notified_release_tag")
        private val KEY_NOTIFICATION_PERMISSION_ASKED = booleanPreferencesKey("notification_permission_asked")

        /** The same boot hint as [peekCachedThemeMode], for the application before any store exists. */
        fun peekBootThemeMode(context: Context): ThemeMode = ThemeMode.fromWireValue(
            context.getSharedPreferences(BOOT_THEME_PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_THEME_MODE_RAW, null),
        )
    }
}
