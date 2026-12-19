package app.shizuku.gallery.core.share

import androidx.core.content.FileProvider

/**
 * Robolectric gives each test method its own temporary `cacheDir`, while AndroidX `FileProvider`
 * keeps a process-wide static `sCache` keyed by authority. Clearing it between tests keeps
 * `FileProvider.getUriForFile` bound to the active test's `cacheDir`.
 */
internal fun clearRobolectricFileProviderCache() {
    val field = FileProvider::class.java.getDeclaredField("sCache")
    field.isAccessible = true
    (field.get(null) as? MutableMap<*, *>)?.clear()
}
