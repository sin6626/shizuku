package app.shizuku.gallery.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.waterLevel
import coil3.compose.AsyncImage

/** A picture being taken in: blue and white, with colour risen to [level]. */
@Composable
fun RisingPicture(
    model: Any?,
    previewBitmap: ImageBitmap?,
    level: Float,
    contentScale: ContentScale,
    modifier: Modifier = Modifier,
    contentDescription: String? = null,
) {
    val water = animateFloatAsState(
        targetValue = level,
        animationSpec = tween(
            durationMillis = ShizukuTokens.motion(ShizukuTokens.MOTION_DEVELOP_MS, rememberReducedMotion()),
            easing = ShizukuTokens.ContinuityEasing,
        ),
        label = "water",
    )
    val picture = modifier.waterLevel { water.value }
    if (previewBitmap != null) {
        Image(
            bitmap = previewBitmap,
            contentDescription = contentDescription,
            contentScale = contentScale,
            modifier = picture,
        )
    } else {
        AsyncImage(
            model = model,
            contentDescription = contentDescription,
            contentScale = contentScale,
            modifier = picture,
        )
    }
}
