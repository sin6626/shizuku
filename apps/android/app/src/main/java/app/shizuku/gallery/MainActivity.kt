package app.shizuku.gallery

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.ViewModelProvider
import app.shizuku.gallery.ui.gallery.GalleryController
import app.shizuku.gallery.ui.gallery.ShizukuMainShell
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.applyShizukuSystemBars
import app.shizuku.gallery.ui.theme.isSystemNightMode

class MainActivity : ComponentActivity() {
    private val galleryController: GalleryController by lazy {
        ViewModelProvider(
            this,
            GalleryController.Factory(ShizukuApp.resolveContainer(this)),
        )[GalleryController::class.java]
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val container = ShizukuApp.resolveContainer(this)
        val initialThemeMode = container.configStore.peekCachedThemeMode()
        applyShizukuSystemBars(
            darkTheme = initialThemeMode.resolvesToDark(isSystemNightMode()),
            paintWindowBackground = true,
        )

        val controller = galleryController

        setContent {
            val themeMode by container.configStore.themeModeFlow.collectAsState(initial = initialThemeMode)
            val darkTheme = themeMode.resolvesToDark(isSystemInDarkTheme())

            DisposableEffect(darkTheme) {
                applyShizukuSystemBars(
                    darkTheme = darkTheme,
                    paintWindowBackground = true,
                )
                onDispose {}
            }

            ShizukuTheme(themeMode = themeMode, darkTheme = darkTheme) {
                ShizukuMainShell(
                    container = container,
                    controller = controller,
                )
            }
        }
    }
}
