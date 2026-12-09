package app.shizuku.gallery.ui.gallery

import android.content.Context
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import coil3.SingletonImageLoader
import coil3.memory.MemoryCache
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import coil3.request.crossfade

/*
 * The server signs every address anew, so an address says nothing about whether a picture is already here.
 * The picture does: one stable cache key per (server, mediaId, variant), completely independent of
 * presigned URL query parameters so switching tabs, collections or reopening hits cache without flicker.
 */

enum class PrintVariant(val prefix: String) {
    THUMB("thumb"),
    DISPLAY("display"),
}

internal fun stableMediaCacheKey(
    mediaId: String,
    variant: PrintVariant,
    serverBaseUrl: String = "",
): String {
    val scope = serverBaseUrl.trim().trimEnd('/').lowercase()
    return if (scope.isEmpty()) {
        "${variant.prefix}:$mediaId"
    } else {
        "${variant.prefix}:$scope:$mediaId"
    }
}

internal fun thumbCacheKey(mediaId: String, serverBaseUrl: String = ""): String =
    stableMediaCacheKey(mediaId = mediaId, variant = PrintVariant.THUMB, serverBaseUrl = serverBaseUrl)

internal fun displayCacheKey(mediaId: String, serverBaseUrl: String = ""): String =
    stableMediaCacheKey(mediaId = mediaId, variant = PrintVariant.DISPLAY, serverBaseUrl = serverBaseUrl)

internal fun thumbRequest(context: Context, serverBaseUrl: String, media: AdminMediaDto): ImageRequest =
    printRequest(
        context = context,
        key = thumbCacheKey(media.id, serverBaseUrl),
        serverBaseUrl = serverBaseUrl,
        url = media.thumbUrl,
    ).build()

/** Starts seamlessly from the wall thumbnail already in memory while the full display print loads. */
internal fun displayRequest(context: Context, serverBaseUrl: String, media: AdminMediaDto): ImageRequest =
    printRequest(
        context = context,
        key = displayCacheKey(media.id, serverBaseUrl),
        serverBaseUrl = serverBaseUrl,
        url = media.displayUrl,
    )
        .placeholderMemoryCacheKey(thumbCacheKey(media.id, serverBaseUrl))
        .build()

/**
 * Checks whether a print is already resident in Coil's memory cache so recomposed grid tiles
 * after switching collections or returning from another view render immediately with zero blue flash.
 */
internal fun isPrintInMemoryCache(context: Context, key: String): Boolean =
    runCatching {
        SingletonImageLoader.get(context).memoryCache?.get(MemoryCache.Key(key)) != null
    }.getOrDefault(false)

private fun printRequest(context: Context, key: String, serverBaseUrl: String, url: String) =
    ImageRequest.Builder(context)
        .data(ShizukuApiClient.resolveUrl(serverBaseUrl, url))
        .memoryCacheKey(key)
        .diskCacheKey(key)
        .memoryCachePolicy(CachePolicy.ENABLED)
        .diskCachePolicy(CachePolicy.ENABLED)
        // Cyanotype handles the first-load reveal; disabling Coil crossfade prevents disk-cache flicker.
        .crossfade(false)
