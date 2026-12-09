package app.shizuku.gallery.core.config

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

    companion object {
        fun fromWireValue(raw: String?): ThemeMode = when (raw?.trim()?.lowercase()) {
            LIGHT.wireValue -> LIGHT
            DARK.wireValue -> DARK
            else -> SYSTEM
        }
    }
}
