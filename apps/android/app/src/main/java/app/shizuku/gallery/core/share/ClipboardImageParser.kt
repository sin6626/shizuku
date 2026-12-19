package app.shizuku.gallery.core.share

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.os.PersistableBundle
import app.shizuku.gallery.ui.share.LocalIngestSourceItem
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class ClipboardMetadata(
    val mimeTypes: List<String>,
    val timestamp: Long,
    val label: String?,
    val isSelfCopied: Boolean = false,
)

data class ClipboardRawItem(
    val uri: Uri?,
    val text: String? = null,
    val htmlText: String? = null,
)

data class ClipboardRawClip(
    val metadata: ClipboardMetadata,
    val items: List<ClipboardRawItem>,
)

data class ClipboardSnapshotSignature(
    val value: String,
    val timestamp: Long,
) {
    /**
     * Only snapshots with a real OS timestamp (> 0) may be persisted to DataStore.
     * Degenerate timestamp <= 0 snapshots must stay memory-only so they never permanently suppress future copies.
     */
    val isPersistable: Boolean
        get() = timestamp > 0L
}

data class ClipboardBannerCandidate(
    val signature: ClipboardSnapshotSignature,
    val imageMimeTypes: List<String>,
)

interface ClipboardGateway {
    /**
     * Inspects only `hasPrimaryClip()` and `primaryClipDescription`.
     * Never calls `getPrimaryClip()`, preventing Android 12+ system paste toasts during foreground checks.
     */
    fun peekMetadata(): ClipboardMetadata?

    /**
     * Reads `primaryClip` once when the user explicitly taps paste.
     */
    fun readPrimaryClip(): ClipboardRawClip?

    /**
     * Writes an image content URI into the system clipboard via `ClipData.newUri`, marks it as
     * self-copied in ClipDescription extras so foreground preflight never re-ingests it, and
     * returns the written metadata via [peekMetadata] (never calling `getPrimaryClip()`).
     */
    fun writeImageUri(
        uri: Uri,
        mimeType: String,
        label: String = SELF_COPIED_IMAGE_LABEL,
    ): ClipboardMetadata? = null

    companion object {
        const val SELF_COPIED_IMAGE_LABEL = "Shizuku 图片"
        const val EXTRA_SELF_COPIED_IMAGE = "app.shizuku.gallery.extra.SELF_COPIED_IMAGE"
    }
}

object NoOpClipboardGateway : ClipboardGateway {
    override fun peekMetadata(): ClipboardMetadata? = null
    override fun readPrimaryClip(): ClipboardRawClip? = null
    override fun writeImageUri(uri: Uri, mimeType: String, label: String): ClipboardMetadata? = null
}

class AndroidClipboardGateway internal constructor(
    context: Context,
    private val setPrimaryClipAction: (ClipboardManager, ClipData) -> Unit,
) : ClipboardGateway {
    constructor(context: Context) : this(
        context = context,
        setPrimaryClipAction = { manager, clip -> manager.setPrimaryClip(clip) },
    )

    private val appContext: Context = context.applicationContext
    private val clipboardManager: ClipboardManager? =
        appContext.getSystemService(ClipboardManager::class.java)

    override fun peekMetadata(): ClipboardMetadata? {
        val manager = clipboardManager ?: return null
        return try {
            if (!manager.hasPrimaryClip()) {
                return null
            }
            val description = manager.primaryClipDescription ?: return null
            extractMetadata(description)
        } catch (_: SecurityException) {
            null
        }
    }

    override fun readPrimaryClip(): ClipboardRawClip? {
        val manager = clipboardManager ?: return null
        return try {
            val clip = manager.primaryClip ?: return null
            val metadata = clip.description?.let(::extractMetadata)
                ?: ClipboardMetadata(mimeTypes = emptyList(), timestamp = 0L, label = null)
            val items = buildList(clip.itemCount) {
                for (index in 0 until clip.itemCount) {
                    val item = clip.getItemAt(index) ?: continue
                    add(
                        ClipboardRawItem(
                            uri = item.uri,
                            text = item.text?.toString(),
                            htmlText = item.htmlText,
                        ),
                    )
                }
            }
            ClipboardRawClip(metadata = metadata, items = items)
        } catch (_: SecurityException) {
            null
        }
    }

    override fun writeImageUri(
        uri: Uri,
        mimeType: String,
        label: String,
    ): ClipboardMetadata? {
        val manager = clipboardManager
            ?: throw IllegalStateException("系统剪贴板暂不可用")
        val resolver = appContext.contentResolver
        val normalizedMime = StagedIngestStorage.specificImageMime(mimeType) ?: "image/jpeg"
        val baseClip = ClipData.newUri(resolver, label, uri)
        val hasConcreteImageMime = (0 until baseClip.description.mimeTypeCount).any { idx ->
            StagedIngestStorage.specificImageMime(baseClip.description.getMimeType(idx)) != null
        }
        val clip = if (hasConcreteImageMime) {
            baseClip
        } else {
            val mergedMimes = buildList(baseClip.description.mimeTypeCount + 1) {
                add(normalizedMime)
                for (index in 0 until baseClip.description.mimeTypeCount) {
                    val existing = baseClip.description.getMimeType(index)
                    if (existing != null && existing !in this) {
                        add(existing)
                    }
                }
            }
            ClipData(
                ClipDescription(label, mergedMimes.toTypedArray()),
                ClipData.Item(uri),
            )
        }
        val extras = PersistableBundle().apply {
            clip.description.extras?.let(::putAll)
            putBoolean(ClipboardGateway.EXTRA_SELF_COPIED_IMAGE, true)
        }
        clip.description.extras = extras
        try {
            setPrimaryClipAction(manager, clip)
        } catch (err: SecurityException) {
            throw IllegalStateException("写入系统剪贴板失败，请保持应用在前台重试", err)
        }
        return peekMetadata() ?: extractMetadata(clip.description).copy(isSelfCopied = true)
    }

    private fun extractMetadata(description: ClipDescription): ClipboardMetadata {
        val mimeTypes = buildList(description.mimeTypeCount) {
            for (index in 0 until description.mimeTypeCount) {
                description.getMimeType(index)?.let(::add)
            }
        }
        return ClipboardMetadata(
            mimeTypes = mimeTypes,
            timestamp = description.timestamp,
            label = description.label?.toString(),
            isSelfCopied = description.extras?.getBoolean(ClipboardGateway.EXTRA_SELF_COPIED_IMAGE, false) == true,
        )
    }
}

sealed interface ClipboardParseResult {
    data class Ready(
        val items: List<LocalIngestSourceItem>,
        val sourceUrl: String?,
        val signature: ClipboardSnapshotSignature,
    ) : ClipboardParseResult

    data class Empty(
        val signature: ClipboardSnapshotSignature?,
    ) : ClipboardParseResult

    data class Rejected(
        val reason: RejectionReason,
        val message: String,
        val signature: ClipboardSnapshotSignature?,
    ) : ClipboardParseResult

    enum class RejectionReason {
        NOT_IMAGE,
        UNSAFE_FILE_URI,
        SELF_FILE_PROVIDER,
        PERMISSION_DENIED,
    }
}

object ClipboardImageParser {
    private val GENERIC_PASSTHROUGH_MIMES = setOf(
        "text/uri-list",
        "application/octet-stream",
        "*/*",
    )

    fun buildSignature(metadata: ClipboardMetadata): ClipboardSnapshotSignature {
        val specificImageMimes = extractSpecificImageMimes(metadata.mimeTypes)
        val keyMimes = if (specificImageMimes.isNotEmpty()) {
            specificImageMimes
        } else {
            metadata.mimeTypes.mapNotNull(::normalizeMime).distinct().sorted()
        }
        val normalizedLabel = metadata.label?.trim().orEmpty()
        val value = "v1|ts=${metadata.timestamp}|mimes=${keyMimes.joinToString(",")}|label=${normalizedLabel.length}:$normalizedLabel"
        return ClipboardSnapshotSignature(
            value = value,
            timestamp = metadata.timestamp,
        )
    }

    /**
     * Auto-banner preflight strictly accepts concrete `image/*` declarations only.
     * Generic declarations (`text/uri-list`, `application/octet-stream`, `*/*`) never trigger the banner.
     */
    fun inspectForAutoBanner(metadata: ClipboardMetadata?): ClipboardBannerCandidate? {
        if (metadata == null || metadata.isSelfCopied) {
            return null
        }
        val specificImageMimes = extractSpecificImageMimes(metadata.mimeTypes)
        if (specificImageMimes.isEmpty()) {
            return null
        }
        return ClipboardBannerCandidate(
            signature = buildSignature(metadata),
            imageMimeTypes = specificImageMimes,
        )
    }

    suspend fun parseClip(
        clip: ClipboardRawClip?,
        resolveUriMime: (Uri) -> String?,
        selfPackageName: String = ShareIntentParser.DEFAULT_SELF_PACKAGE_NAME,
        ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    ): ClipboardParseResult = withContext(ioDispatcher) {
        if (clip == null || clip.items.isEmpty()) {
            return@withContext ClipboardParseResult.Empty(
                signature = clip?.metadata?.let(::buildSignature),
            )
        }

        val signature = buildSignature(clip.metadata)
        val sourceUrl = extractSourceUrl(clip.items)
        val uniqueUris = LinkedHashMap<String, Uri>()
        for (item in clip.items) {
            val uri = item.uri ?: continue
            val key = uri.toString().trim()
            if (key.isNotEmpty()) {
                uniqueUris.putIfAbsent(key, uri)
            }
        }

        if (uniqueUris.isEmpty()) {
            return@withContext ClipboardParseResult.Rejected(
                reason = ClipboardParseResult.RejectionReason.NOT_IMAGE,
                message = "剪贴板里的内容不是图片",
                signature = signature,
            )
        }

        val specificClipMime = extractSpecificImageMimes(clip.metadata.mimeTypes).firstOrNull()
        val clipAllowsGenericFallback = clip.metadata.mimeTypes.isEmpty() ||
            clip.metadata.mimeTypes.any { raw ->
                val normalized = normalizeMime(raw)
                normalized != null && (normalized in GENERIC_PASSTHROUGH_MIMES || normalized == "image/*")
            }

        val accepted = mutableListOf<LocalIngestSourceItem>()
        var sawPermissionDenied = false
        var sawSelfProvider = false
        var sawFileUri = false

        for (uri in uniqueUris.values) {
            if (!ShareIntentParser.isSafeExternalContentUri(uri, selfPackageName)) {
                when {
                    uri.scheme.equals("file", ignoreCase = true) -> sawFileUri = true
                    isSelfContentAuthority(uri, selfPackageName) -> sawSelfProvider = true
                }
                continue
            }

            val resolvedRaw = try {
                resolveUriMime(uri)
            } catch (_: SecurityException) {
                sawPermissionDenied = true
                continue
            } catch (_: Exception) {
                null
            }

            val resolvedMime = normalizeMime(resolvedRaw)
            val specificResolved = StagedIngestStorage.specificImageMime(resolvedMime)
            if (specificResolved != null) {
                accepted.add(
                    LocalIngestSourceItem(
                        uri = uri,
                        fallbackMimeType = specificResolved,
                        requireDecodableImage = false,
                    ),
                )
                continue
            }

            if (resolvedMime != null && isExplicitNonImageMime(resolvedMime)) {
                continue
            }

            val hintMime = StagedIngestStorage.guessMimeFromPath(uri.lastPathSegment)
                ?: StagedIngestStorage.guessMimeFromPath(uri.path)
                ?: specificClipMime
            if (hintMime != null) {
                accepted.add(
                    LocalIngestSourceItem(
                        uri = uri,
                        fallbackMimeType = hintMime,
                        requireDecodableImage = false,
                    ),
                )
                continue
            }

            val resolvedIsGeneric = resolvedMime != null &&
                (resolvedMime in GENERIC_PASSTHROUGH_MIMES || resolvedMime == "image/*")
            if (resolvedIsGeneric || clipAllowsGenericFallback) {
                accepted.add(
                    LocalIngestSourceItem(
                        uri = uri,
                        fallbackMimeType = null,
                        requireDecodableImage = true,
                    ),
                )
            }
        }

        if (accepted.isNotEmpty()) {
            return@withContext ClipboardParseResult.Ready(
                items = accepted,
                sourceUrl = sourceUrl,
                signature = signature,
            )
        }

        val (reason, message) = when {
            sawPermissionDenied -> ClipboardParseResult.RejectionReason.PERMISSION_DENIED to
                "读不到这张图，回到原来的 App 再复制一次"

            sawSelfProvider -> ClipboardParseResult.RejectionReason.SELF_FILE_PROVIDER to
                "这张图来自 Shizuku 自身，无需重复收图"

            sawFileUri -> ClipboardParseResult.RejectionReason.UNSAFE_FILE_URI to
                "不支持直接粘贴本地文件路径，请从原 App 重新复制图片"

            else -> ClipboardParseResult.RejectionReason.NOT_IMAGE to
                "剪贴板里的内容不是图片"
        }

        ClipboardParseResult.Rejected(
            reason = reason,
            message = message,
            signature = signature,
        )
    }

    private fun extractSpecificImageMimes(mimeTypes: List<String>): List<String> =
        mimeTypes.mapNotNull(StagedIngestStorage::specificImageMime).distinct().sorted()

    private fun extractSourceUrl(items: List<ClipboardRawItem>): String? {
        for (item in items) {
            ShareIntentParser.extractFirstHttpUrl(item.text)?.let { return it }
            ShareIntentParser.extractFirstHttpUrl(item.htmlText)?.let { return it }
        }
        return null
    }

    private fun normalizeMime(raw: String?): String? =
        raw?.trim()?.lowercase()?.substringBefore(';')?.trim()?.takeIf { it.isNotEmpty() }

    private fun isExplicitNonImageMime(normalizedMime: String): Boolean {
        if (normalizedMime.startsWith("image/")) {
            return false
        }
        if (normalizedMime in GENERIC_PASSTHROUGH_MIMES) {
            return false
        }
        return '/' in normalizedMime
    }

    private fun isSelfContentAuthority(uri: Uri, selfPackageName: String): Boolean {
        if (!uri.scheme.equals("content", ignoreCase = true)) {
            return false
        }
        val rawAuthority = uri.authority?.trim()?.lowercase().orEmpty()
        if (rawAuthority.isEmpty()) {
            return false
        }
        val normalizedAuthority = rawAuthority.substringAfterLast('@')
        val normalizedSelf = selfPackageName.trim().lowercase()
        return normalizedSelf.isNotEmpty() && normalizedAuthority.startsWith(normalizedSelf)
    }
}
