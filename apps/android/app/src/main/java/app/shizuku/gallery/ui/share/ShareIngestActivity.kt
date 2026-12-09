package app.shizuku.gallery.ui.share

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import app.shizuku.gallery.ShizukuApp
import app.shizuku.gallery.core.ingest.IngestRequest
import app.shizuku.gallery.core.ingest.MediaVisibility
import app.shizuku.gallery.core.network.ShizukuApiException
import app.shizuku.gallery.core.ocr.OcrResult
import app.shizuku.gallery.core.share.ShareIntentParser
import app.shizuku.gallery.core.share.StagedLocalImage
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.applyShizukuSystemBars
import app.shizuku.gallery.ui.theme.isSystemNightMode
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.launch

/**
 * Transparent host Activity for Android ACTION_SEND / ACTION_SEND_MULTIPLE image capture.
 * Pre-stages incoming `content://` URIs into app-private storage while URI permissions are valid
 * so clicking "存入 Shizuku" enqueues into Room + WorkManager and dismisses in <= 100ms.
 */
class ShareIngestActivity : ComponentActivity() {

    private var uiState by mutableStateOf(ShareIngestUiState())
    private var stagingJob: Deferred<List<StagedLocalImage>>? = null
    private var ocrPreviewJob: Job? = null
    private var collectionsJob: Job? = null
    private val stagedImages = mutableListOf<StagedLocalImage>()
    private val ocrResultsByFileUri = linkedMapOf<String, Pair<String?, String?>>()
    private var parsedSourceApp: String? = null
    private var committedToQueue = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val container = ShizukuApp.resolveContainer(this)
        val initialThemeMode = container.configStore.peekCachedThemeMode()
        applyShizukuSystemBars(
            darkTheme = initialThemeMode.resolvesToDark(isSystemNightMode()),
            paintWindowBackground = false,
        )

        if (!initializeFromIntent(intent)) {
            finish()
            return
        }

        setContent {
            val themeMode by container.configStore.themeModeFlow.collectAsState(initial = initialThemeMode)
            val darkTheme = themeMode.resolvesToDark(isSystemInDarkTheme())

            DisposableEffect(darkTheme) {
                applyShizukuSystemBars(
                    darkTheme = darkTheme,
                    paintWindowBackground = false,
                )
                onDispose {}
            }

            ShizukuTheme(themeMode = themeMode, darkTheme = darkTheme) {
                ShareIngestSheet(
                    state = uiState,
                    onDismiss = { dismissWithoutSaving() },
                    onToggleVisibility = {
                        val next = if (uiState.visibility == MediaVisibility.PRIVATE) {
                            MediaVisibility.PUBLIC
                        } else {
                            MediaVisibility.PRIVATE
                        }
                        uiState = uiState.copy(visibility = next)
                    },
                    onToggleCollection = { colId ->
                        val next = uiState.selectedCollectionIds.toMutableSet()
                        if (!next.add(colId)) {
                            next.remove(colId)
                        }
                        uiState = uiState.copy(selectedCollectionIds = next)
                    },
                    onSelectUnorganized = {
                        uiState = uiState.copy(selectedCollectionIds = emptySet())
                    },
                    onCreateCollection = ::createCollection,
                    onTagsChange = { uiState = uiState.copy(tagsDraft = it) },
                    onSourceUrlChange = { uiState = uiState.copy(sourceUrlDraft = it) },
                    onNoteChange = { uiState = uiState.copy(noteDraft = it) },
                    onSubmit = { submitAndClose() },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (!initializeFromIntent(intent)) {
            finish()
        }
    }

    private fun initializeFromIntent(targetIntent: Intent?): Boolean {
        stagingJob?.cancel()
        ocrPreviewJob?.cancel()
        collectionsJob?.cancel()
        if (!committedToQueue) {
            cleanupUncommittedStagedFiles()
        }
        ocrResultsByFileUri.clear()
        committedToQueue = false

        val parsed = ShareIntentParser.parse(
            intent = targetIntent,
            callingPackage = callingPackage ?: referrer?.host,
            selfPackageName = packageName,
        )
        if (!parsed.hasImages) {
            return false
        }

        parsedSourceApp = parsed.sourceApp
        uiState = ShareIngestUiState(
            images = parsed.uris.mapIndexed { idx, uri ->
                ShareImagePreviewItem(
                    id = "share_$idx",
                    previewUri = uri.toString(),
                    mimeType = contentResolver.getType(uri).orEmpty().ifBlank { "image/jpeg" },
                )
            },
            ocrBadge = ShareOcrBadgeState.Scanning,
            sourceUrlDraft = parsed.sourceUrl.orEmpty(),
            stagingInProgress = true,
        )

        startPreStagingAndMetadataLoad(parsed.uris)
        return true
    }

    override fun onDestroy() {
        super.onDestroy()
        if (!committedToQueue) {
            cleanupUncommittedStagedFiles()
        }
    }

    private fun startPreStagingAndMetadataLoad(uris: List<Uri>) {
        val container = ShizukuApp.resolveContainer(this)

        // Load collections in background without ever blocking capture
        collectionsJob = lifecycleScope.launch {
            try {
                val cols = container.apiClient.listCollections()
                uiState = uiState.copy(
                    collections = cols.map { ShareCollectionOption(id = it.id, name = it.name) },
                )
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Offline or unconfigured token: keep "未整理" ready without blocking
            }
        }

        // Copy content:// streams into app-private staged_ingest/ while temporary read grants are active
        stagingJob = lifecycleScope.async {
            val copied = mutableListOf<StagedLocalImage>()
            var firstError: String? = null

            for (uri in uris) {
                try {
                    val staged = container.stagedStorage.stageFromUri(this@ShareIngestActivity, uri)
                    copied.add(staged)
                    stagedImages.add(staged)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (err: ShizukuApiException) {
                    if (firstError == null) {
                        firstError = err.message
                    }
                } catch (_: SecurityException) {
                    // The app it came from has taken its permission back.
                    if (firstError == null) {
                        firstError = "读不到这张图，回到原来的 App 再分享一次"
                    }
                } catch (err: Exception) {
                    if (firstError == null) {
                        firstError = err.message ?: "读取分享图片失败"
                    }
                }
            }

            uiState = uiState.copy(
                images = copied.mapIndexed { idx, item ->
                    ShareImagePreviewItem(
                        id = "staged_$idx",
                        previewUri = item.fileUri,
                        mimeType = item.mimeType,
                        width = item.width,
                        height = item.height,
                        sizeBytes = item.sizeBytes,
                    )
                },
                stagingInProgress = false,
                errorMessage = firstError,
            )

            if (copied.isNotEmpty()) {
                launchPreviewOcr(copied)
            } else {
                uiState = uiState.copy(ocrBadge = ShareOcrBadgeState.PendingFallback)
            }

            copied
        }
    }

    private fun launchPreviewOcr(items: List<StagedLocalImage>) {
        val container = ShizukuApp.resolveContainer(this)
        ocrPreviewJob = lifecycleScope.launch {
            var totalChars = 0
            var anyPending = false
            for (item in items) {
                when (val result = container.ocrEngine.recognize(item.stagedFile, item.mimeType)) {
                    is OcrResult.Completed -> {
                        ocrResultsByFileUri[item.fileUri] = result.text to "done"
                        totalChars += result.charCount
                    }

                    is OcrResult.Pending -> {
                        Log.w("ShizukuOcr", "pending: ${result.reason}")
                        ocrResultsByFileUri[item.fileUri] = null to "pending"
                        anyPending = true
                    }

                    OcrResult.Skipped -> {
                        ocrResultsByFileUri[item.fileUri] = "" to "skipped"
                    }
                }
            }
            uiState = uiState.copy(
                ocrBadge = if (totalChars > 0) {
                    ShareOcrBadgeState.Recognized(totalChars)
                } else if (anyPending) {
                    ShareOcrBadgeState.PendingFallback
                } else {
                    ShareOcrBadgeState.Recognized(0)
                },
            )
        }
    }

    private fun createCollection(name: String) {
        lifecycleScope.launch {
            try {
                val known = uiState.collections.firstOrNull { it.name.equals(name, ignoreCase = true) }
                val picked = known ?: ShizukuApp.resolveContainer(this@ShareIngestActivity).apiClient
                    .createCollection(name)
                    .let { ShareCollectionOption(id = it.id, name = it.name) }
                uiState = uiState.copy(
                    collections = if (known == null) uiState.collections + picked else uiState.collections,
                    selectedCollectionIds = uiState.selectedCollectionIds + picked.id,
                    errorMessage = null,
                )
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                uiState = uiState.copy(errorMessage = err.message ?: "新建合集失败")
            }
        }
    }

    private fun submitAndClose() {
        if (uiState.submitting) {
            return
        }
        uiState = uiState.copy(submitting = true, errorMessage = null)

        lifecycleScope.launch {
            try {
                val readyItems = stagingJob?.await().orEmpty()
                if (readyItems.isEmpty()) {
                    uiState = uiState.copy(
                        submitting = false,
                        errorMessage = uiState.errorMessage ?: "没有可存入的有效图片",
                    )
                    return@launch
                }

                val container = ShizukuApp.resolveContainer(this@ShareIngestActivity)
                val request = IngestRequest.LocalImages(
                    uris = readyItems.map { it.fileUri },
                    sourceUrl = uiState.sourceUrlDraft.trim().takeIf { it.isNotEmpty() },
                    sourceApp = parsedSourceApp,
                    collectionIds = uiState.selectedCollectionIds.toList(),
                    tags = ShareIntentParser.parseTagDraft(uiState.tagsDraft),
                    note = uiState.noteDraft.trim().takeIf { it.isNotEmpty() },
                    visibility = uiState.visibility,
                    mimeTypesByUri = readyItems.associate { it.fileUri to it.mimeType },
                    ocrByUri = ocrResultsByFileUri.toMap(),
                )

                container.uploadQueueRepository.enqueue(request)
                committedToQueue = true
                finish()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                committedToQueue = false
                uiState = uiState.copy(
                    submitting = false,
                    errorMessage = err.message ?: "加入上传队列失败，请重试",
                )
            }
        }
    }

    /** Called once the sheet's own exit animation has settled, so skip the system close transition. */
    private fun dismissWithoutSaving() {
        cleanupUncommittedStagedFiles()
        finish()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
    }

    private fun cleanupUncommittedStagedFiles() {
        val storage = ShizukuApp.resolveContainer(this).stagedStorage
        for (item in stagedImages) {
            storage.deleteIfOwned(item.fileUri)
        }
        stagedImages.clear()
    }
}
