package app.shizuku.gallery.ui.share

import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.lifecycleScope
import app.shizuku.gallery.ShizukuApp
import app.shizuku.gallery.core.share.ShareIntentParser
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.applyShizukuSystemBars
import app.shizuku.gallery.ui.theme.isSystemNightMode

/**
 * Transparent host Activity for Android ACTION_SEND / ACTION_SEND_MULTIPLE image capture.
 * Delegates staging, preview OCR, queue submission and cleanup to [LocalImageIngestSession].
 */
class ShareIngestActivity : ComponentActivity() {
    private lateinit var ingestSession: LocalImageIngestSession

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val container = ShizukuApp.resolveContainer(this)
        ingestSession = LocalImageIngestSession(
            applicationContext = applicationContext,
            apiClient = container.apiClient,
            stagedStorage = container.stagedStorage,
            ocrEngine = container.ocrEngine,
            uploadQueueRepository = container.uploadQueueRepository,
            parentScope = lifecycleScope,
        )

        val initialThemeMode = container.configStore.peekCachedThemeMode()
        applyShizukuSystemBars(
            darkTheme = initialThemeMode.resolvesToDark(isSystemNightMode()),
            paintWindowBackground = false,
        )

        if (!initializeFromIntent(intent, replaceExisting = true)) {
            finish()
            return
        }

        setContent {
            val themeMode by container.configStore.themeModeFlow.collectAsState(initial = initialThemeMode)
            val darkTheme = themeMode.resolvesToDark(isSystemInDarkTheme())
            val uiState by ingestSession.state.collectAsState()

            DisposableEffect(darkTheme) {
                applyShizukuSystemBars(
                    darkTheme = darkTheme,
                    paintWindowBackground = false,
                )
                onDispose {}
            }

            ShizukuTheme(themeMode = themeMode, darkTheme = darkTheme) {
                uiState?.let { state ->
                    ShareIngestSheet(
                        state = state,
                        onDismiss = ::dismissWithoutSaving,
                        onToggleVisibility = ingestSession::toggleVisibility,
                        onToggleCollection = ingestSession::toggleCollection,
                        onSelectUnorganized = ingestSession::selectUnorganized,
                        onCreateCollection = ingestSession::createCollection,
                        onTagsChange = ingestSession::updateTags,
                        onSourceUrlChange = ingestSession::updateSourceUrl,
                        onNoteChange = ingestSession::updateNote,
                        onSubmit = {
                            ingestSession.submit {
                                finish()
                            }
                        },
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (!initializeFromIntent(intent, replaceExisting = true)) {
            finish()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        if (::ingestSession.isInitialized) {
            ingestSession.cancelAndCleanup()
        }
    }

    private fun initializeFromIntent(targetIntent: Intent?, replaceExisting: Boolean): Boolean {
        val parsed = ShareIntentParser.parse(
            intent = targetIntent,
            callingPackage = callingPackage ?: referrer?.host,
            selfPackageName = packageName,
        )
        if (!parsed.hasImages) {
            ingestSession.cancelAndCleanup()
            return false
        }

        return ingestSession.start(
            request = LocalIngestStartRequest(
                items = parsed.uris.map { LocalIngestSourceItem(uri = it) },
                sourceUrl = parsed.sourceUrl,
                sourceApp = parsed.sourceApp,
                errorStyle = IngestErrorStyle.SYSTEM_SHARE,
            ),
            replaceExisting = replaceExisting,
        )
    }

    /** Called once the sheet's own exit animation has settled, so skip the system close transition. */
    private fun dismissWithoutSaving() {
        ingestSession.dismiss()
        finish()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
    }
}
