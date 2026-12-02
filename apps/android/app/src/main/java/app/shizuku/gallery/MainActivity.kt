package app.shizuku.gallery

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import app.shizuku.gallery.ui.preview.T13GalleryFoundationScreen
import app.shizuku.gallery.ui.theme.ShizukuTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.WHITE, Color.WHITE),
            navigationBarStyle = SystemBarStyle.light(Color.WHITE, Color.WHITE),
        )

        val queueRepo = ShizukuApp.resolveContainer(this).uploadQueueRepository

        setContent {
            ShizukuTheme {
                var activeTab by rememberSaveable { mutableIntStateOf(0) }
                val pendingCount by queueRepo.observeActiveCount().collectAsState(initial = 0)
                T13GalleryFoundationScreen(
                    activeTab = activeTab,
                    pendingUploadsCount = pendingCount,
                    onSelectTab = { activeTab = it },
                )
            }
        }
    }
}
