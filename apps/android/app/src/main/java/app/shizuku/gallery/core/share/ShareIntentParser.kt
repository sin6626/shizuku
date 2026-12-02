package app.shizuku.gallery.core.share

import android.content.Intent
import android.net.Uri
import androidx.core.content.IntentCompat

data class ParsedShareIntent(
    val uris: List<Uri>,
    val sourceUrl: String?,
    val sourceApp: String?,
) {
    val hasImages: Boolean
        get() = uris.isNotEmpty()
}

object ShareIntentParser {
    private val ALLOWED_URI_SCHEMES = setOf("content", "file")
    private val HTTP_URL_REGEX = Regex(
        """https?://[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+""",
        RegexOption.IGNORE_CASE,
    )
    private val TRAILING_PUNCTUATION = charArrayOf('.', ',', ';', ':', '!', '?', '"', '\'', ']', '}', '>')

    fun parse(intent: Intent?, callingPackage: String? = null): ParsedShareIntent {
        if (intent == null) {
            return ParsedShareIntent(emptyList(), null, callingPackage)
        }

        val collected = LinkedHashMap<String, Uri>()
        when (intent.action) {
            Intent.ACTION_SEND -> {
                IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
                    ?.let { addIfValidLocalUri(collected, it) }
            }

            Intent.ACTION_SEND_MULTIPLE -> {
                IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
                    ?.forEach { addIfValidLocalUri(collected, it) }
            }
        }

        // Fallback: some sharing apps deliver URIs exclusively through ClipData
        val clipData = intent.clipData
        if (clipData != null) {
            for (i in 0 until clipData.itemCount) {
                clipData.getItemAt(i)?.uri?.let { addIfValidLocalUri(collected, it) }
            }
        }

        val rawText = intent.getStringExtra(Intent.EXTRA_TEXT)
            ?: intent.getStringExtra(Intent.EXTRA_HTML_TEXT)
        val extractedUrl = extractFirstHttpUrl(rawText)

        return ParsedShareIntent(
            uris = collected.values.toList(),
            sourceUrl = extractedUrl,
            sourceApp = callingPackage?.trim()?.takeIf { it.isNotEmpty() },
        )
    }

    /**
     * Extracts the first valid http(s) URL from shared text while stripping trailing punctuation.
     */
    fun extractFirstHttpUrl(rawText: String?): String? {
        if (rawText.isNullOrBlank()) {
            return null
        }
        for (match in HTTP_URL_REGEX.findAll(rawText)) {
            val cleaned = cleanCandidateUrl(match.value)
            if (isValidHttpUrl(cleaned)) {
                return cleaned
            }
        }
        return null
    }

    /**
     * Splits user-entered tag text by spaces/commas, strips leading `#`, and deduplicates.
     */
    fun parseTagDraft(raw: String): List<String> {
        if (raw.isBlank()) {
            return emptyList()
        }
        val seen = LinkedHashSet<String>()
        raw.split(Regex("""[\s,，]+""")).forEach { token ->
            val cleaned = token.trim().trimStart('#').trim()
            if (cleaned.isNotEmpty()) {
                seen.add(cleaned)
            }
        }
        return seen.toList()
    }

    private fun addIfValidLocalUri(target: LinkedHashMap<String, Uri>, uri: Uri) {
        val scheme = uri.scheme?.lowercase() ?: return
        if (scheme !in ALLOWED_URI_SCHEMES) {
            return
        }
        val raw = uri.toString().trim()
        if (raw.isEmpty()) {
            return
        }
        target.putIfAbsent(raw, uri)
    }

    private fun cleanCandidateUrl(raw: String): String {
        var current = raw.trim()
        while (current.isNotEmpty()) {
            val last = current.last()
            if (last in TRAILING_PUNCTUATION) {
                current = current.dropLast(1)
            } else if (last == ')' && current.count { it == ')' } > current.count { it == '(' }) {
                current = current.dropLast(1)
            } else {
                break
            }
        }
        return current
    }

    private fun isValidHttpUrl(url: String): Boolean {
        return try {
            val uri = java.net.URI(url)
            val scheme = uri.scheme?.lowercase()
            (scheme == "http" || scheme == "https") && !uri.host.isNullOrBlank()
        } catch (_: Exception) {
            false
        }
    }
}
