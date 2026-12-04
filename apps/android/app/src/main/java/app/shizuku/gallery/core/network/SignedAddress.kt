package app.shizuku.gallery.core.network

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.time.Instant
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException

private val SIGNED_AT: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmssX")

/** Enough to finish a download that starts now. */
private const val SPARE_SECONDS = 60L

private fun HttpUrl.signedAt(): Instant? = try {
    queryParameter("X-Amz-Date")?.let { OffsetDateTime.parse(it, SIGNED_AT).toInstant() }
} catch (_: DateTimeParseException) {
    null
}

/**
 * The server signs every address anew, and a changed address makes a picture load again. So an address that still
 * works is kept, and an expired one is not. Both times come from the server, so the phone's clock does not matter.
 */
internal fun steadyAddress(known: String, fresh: String): String {
    val old = known.toHttpUrlOrNull() ?: return fresh
    val new = fresh.toHttpUrlOrNull() ?: return fresh
    val signedAt = old.signedAt() ?: return fresh
    val now = new.signedAt() ?: return fresh
    val holdsFor = old.queryParameter("X-Amz-Expires")?.toLongOrNull() ?: return fresh
    val sameFile = old.host == new.host && old.encodedPath == new.encodedPath
    return if (sameFile && now.plusSeconds(SPARE_SECONDS) < signedAt.plusSeconds(holdsFor)) known else fresh
}

/** This answer about a picture, without moving the files the phone may be showing or loading right now. */
internal fun AdminMediaDto.keepingAddressesOf(known: AdminMediaDto?): AdminMediaDto =
    if (known == null) {
        this
    } else {
        copy(
            thumbUrl = steadyAddress(known.thumbUrl, thumbUrl),
            displayUrl = steadyAddress(known.displayUrl, displayUrl),
            // Only the detail answer carries this one.
            originalUrl = originalUrl ?: known.originalUrl,
        )
    }
