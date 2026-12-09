package app.shizuku.gallery.ui.theme

import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.ui.graphics.toArgb

internal fun ComponentActivity.isSystemNightMode(): Boolean =
    (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

/**
 * Aligns edge-to-edge system bars (transparent bar chrome + crisp light/dark icons) and the
 * underlying window canvas with the resolved Shizuku theme so cold starts, theme toggles and
 * transparent share sheets never flash a bright white frame or navigation strip.
 */
internal fun ComponentActivity.applyShizukuSystemBars(
    darkTheme: Boolean,
    paintWindowBackground: Boolean,
) {
    val barStyle = if (darkTheme) {
        SystemBarStyle.dark(Color.TRANSPARENT)
    } else {
        SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
    }
    enableEdgeToEdge(
        statusBarStyle = barStyle,
        navigationBarStyle = barStyle,
    )
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        window.isNavigationBarContrastEnforced = false
    }
    if (paintWindowBackground) {
        val canvas = if (darkTheme) ShizukuDarkColors.wall else ShizukuLightColors.wall
        window.decorView.setBackgroundColor(canvas.toArgb())
    }
}
