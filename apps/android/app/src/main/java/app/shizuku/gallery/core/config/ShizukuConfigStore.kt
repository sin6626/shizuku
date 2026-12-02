package app.shizuku.gallery.core.config

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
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
) {
    constructor(context: Context) : this(context.applicationContext.shizukuConfigDataStore)

    val configFlow: Flow<ShizukuConfig> = dataStore.data.map { prefs ->
        ShizukuConfig(
            serverBaseUrl = prefs[KEY_SERVER_BASE_URL].orEmpty(),
            apiToken = prefs[KEY_API_TOKEN].orEmpty(),
        )
    }

    suspend fun currentConfig(): ShizukuConfig = configFlow.first()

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

    suspend fun clear() {
        dataStore.edit { prefs ->
            prefs.remove(KEY_SERVER_BASE_URL)
            prefs.remove(KEY_API_TOKEN)
        }
    }

    private companion object {
        val KEY_SERVER_BASE_URL = stringPreferencesKey("server_base_url")
        val KEY_API_TOKEN = stringPreferencesKey("api_token")
    }
}
