package app.shizuku.gallery.core.config

import android.app.UiModeManager
import android.content.Context
import android.os.Build

/**
 * Appearance preference mirrored from the web theme contract:
 * defaults to following the system, with explicit Light and Dark overrides.
 */
enum class ThemeMode(
    val wireValue: String,
    val label: String,
) {
    SYSTEM(wireValue = "system", label = "跟随系统"),
    LIGHT(wireValue = "light", label = "浅色"),
    DARK(wireValue = "dark", label = "深色"),
    ;

    fun resolvesToDark(systemDark: Boolean): Boolean = when (this) {
        SYSTEM -> systemDark
        LIGHT -> false
        DARK -> true
    }

    /** The per-app night mode Android 12+ keeps for us: AUTO hands the decision back to the system. */
    val applicationNightMode: Int
        get() = when (this) {
            SYSTEM -> UiModeManager.MODE_NIGHT_AUTO
            LIGHT -> UiModeManager.MODE_NIGHT_NO
            DARK -> UiModeManager.MODE_NIGHT_YES
        }

    companion object {
        fun fromWireValue(raw: String?): ThemeMode = when (raw?.trim()?.lowercase()) {
            LIGHT.wireValue -> LIGHT
            DARK.wireValue -> DARK
            else -> SYSTEM
        }
    }
}

/**
 * Tells the system which canvas to open the app on. Android 12+ draws the starting window from
 * `values-night` before any of our code runs, so this is the only way an explicit Dark never opens white.
 * Older systems keep relying on the window background painted in `onCreate`.
 */
fun applyApplicationNightMode(context: Context, mode: ThemeMode) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        return
    }
    context.getSystemService(UiModeManager::class.java).setApplicationNightMode(mode.applicationNightMode)
}
