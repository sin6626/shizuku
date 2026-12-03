package app.shizuku.gallery

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.ViewModelProvider
import app.shizuku.gallery.ui.gallery.GalleryController
import app.shizuku.gallery.ui.gallery.ShizukuMainShell
import app.shizuku.gallery.ui.theme.ShizukuTheme

class MainActivity : ComponentActivity() {
    private val galleryController: GalleryController by lazy {
        ViewModelProvider(
            this,
            GalleryController.Factory(ShizukuApp.resolveContainer(this)),
        )[GalleryController::class.java]
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.WHITE, Color.WHITE),
            navigationBarStyle = SystemBarStyle.light(Color.WHITE, Color.WHITE),
        )

        val container = ShizukuApp.resolveContainer(this)
        val controller = galleryController

        setContent {
            ShizukuTheme {
                ShizukuMainShell(
                    container = container,
                    controller = controller,
                )
            }
        }
    }
}
