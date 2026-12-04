package app.shizuku.gallery.ui.gallery

import android.content.Context
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import coil3.request.ImageRequest

/*
 * The server signs every address anew, so an address says nothing about whether a picture is already here.
 * The picture does: one id, one thumbnail, one display file.
 */

internal fun thumbRequest(context: Context, serverBaseUrl: String, media: AdminMediaDto): ImageRequest =
    printRequest(context, thumbKey(media.id), serverBaseUrl, media.thumbUrl).build()

/** Starts as the thumbnail that is already on the wall. */
internal fun displayRequest(context: Context, serverBaseUrl: String, media: AdminMediaDto): ImageRequest =
    printRequest(context, "display:${media.id}", serverBaseUrl, media.displayUrl)
        .placeholderMemoryCacheKey(thumbKey(media.id))
        .build()

private fun thumbKey(mediaId: String) = "thumb:$mediaId"

private fun printRequest(context: Context, key: String, serverBaseUrl: String, url: String) =
    ImageRequest.Builder(context)
        .data(ShizukuApiClient.resolveUrl(serverBaseUrl, url))
        .memoryCacheKey(key)
        .diskCacheKey(key)
