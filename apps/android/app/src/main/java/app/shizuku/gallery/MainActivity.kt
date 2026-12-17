package app.shizuku.gallery

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.work.WorkManager
import app.shizuku.gallery.core.update.UpdateCheckWorker
import app.shizuku.gallery.ui.gallery.GalleryController
import app.shizuku.gallery.ui.gallery.ShizukuMainShell
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.applyShizukuSystemBars
import app.shizuku.gallery.ui.theme.isSystemNightMode
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val galleryController: GalleryController by lazy {
        ViewModelProvider(
            this,
            GalleryController.Factory(ShizukuApp.resolveContainer(this)),
        )[GalleryController::class.java]
    }

    // Denied is fine: the update worker just stays quiet.
    private val notificationPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val container = ShizukuApp.resolveContainer(this)
        UpdateCheckWorker.schedule(WorkManager.getInstance(this))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            lifecycleScope.launch {
                if (container.configStore.claimNotificationPermissionAsk()) {
                    notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            }
        }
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
