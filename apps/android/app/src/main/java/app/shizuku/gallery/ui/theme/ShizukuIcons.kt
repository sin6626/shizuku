package app.shizuku.gallery.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathBuilder
import androidx.compose.ui.graphics.vector.path

/**
 * Custom 1.5dp linear stroke icons inside a 24dp transparent box (18dp optical glyph bounds).
 * Keeps APK size lean without pulling in material-icons-extended.
 */
object ShizukuIcons {
    private fun linearIcon(
        name: String,
        block: ImageVector.Builder.() -> Unit,
    ): ImageVector =
        ImageVector.Builder(
            name = name,
            defaultWidth = ShizukuTokens.IconBoxSize,
            defaultHeight = ShizukuTokens.IconBoxSize,
            viewportWidth = 24f,
            viewportHeight = 24f,
        ).apply(block).build()

    private fun ImageVector.Builder.strokePath(block: PathBuilder.() -> Unit) {
        path(
            fill = null,
            stroke = SolidColor(Color.Black),
            strokeLineWidth = ShizukuTokens.ICON_STROKE_WIDTH,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
            pathBuilder = block,
        )
    }

    val Search: ImageVector by lazy {
        linearIcon("ShizukuSearch") {
            strokePath {
                moveTo(17.5f, 11f)
                arcTo(6.5f, 6.5f, 0f, isMoreThanHalf = true, isPositiveArc = true, 4.5f, 11f)
                arcTo(6.5f, 6.5f, 0f, isMoreThanHalf = true, isPositiveArc = true, 17.5f, 11f)
                close()
                moveTo(20f, 20f)
                lineTo(15.8f, 15.8f)
            }
        }
    }

    val Plus: ImageVector by lazy {
        linearIcon("ShizukuPlus") {
            strokePath {
                moveTo(12f, 5f)
                lineTo(12f, 19f)
                moveTo(5f, 12f)
                lineTo(19f, 12f)
            }
        }
    }

    val Gallery: ImageVector by lazy {
        linearIcon("ShizukuGallery") {
            strokePath {
                moveTo(5.5f, 4f)
                lineTo(18.5f, 4f)
                arcTo(1.5f, 1.5f, 0f, false, true, 20f, 5.5f)
                lineTo(20f, 18.5f)
                arcTo(1.5f, 1.5f, 0f, false, true, 18.5f, 20f)
                lineTo(5.5f, 20f)
                arcTo(1.5f, 1.5f, 0f, false, true, 4f, 18.5f)
                lineTo(4f, 5.5f)
                arcTo(1.5f, 1.5f, 0f, false, true, 5.5f, 4f)
                close()
                moveTo(4.5f, 16.5f)
                lineTo(9.2f, 11.8f)
                lineTo(13.2f, 15.8f)
                lineTo(16f, 13f)
                lineTo(19.5f, 16.5f)
                moveTo(9.2f, 8.6f)
                arcTo(0.8f, 0.8f, 0f, true, true, 7.6f, 8.6f)
                arcTo(0.8f, 0.8f, 0f, true, true, 9.2f, 8.6f)
            }
        }
    }

    val Collections: ImageVector by lazy {
        linearIcon("ShizukuCollections") {
            strokePath {
                moveTo(4f, 7f)
                arcTo(1.5f, 1.5f, 0f, false, true, 5.5f, 5.5f)
                lineTo(9.4f, 5.5f)
                lineTo(11f, 7.5f)
                lineTo(18.5f, 7.5f)
                arcTo(1.5f, 1.5f, 0f, false, true, 20f, 9f)
                lineTo(20f, 17.5f)
                arcTo(1.5f, 1.5f, 0f, false, true, 18.5f, 19f)
                lineTo(5.5f, 19f)
                arcTo(1.5f, 1.5f, 0f, false, true, 4f, 17.5f)
                close()
            }
        }
    }

    val Lock: ImageVector by lazy {
        linearIcon("ShizukuLock") {
            strokePath {
                moveTo(6.5f, 11f)
                lineTo(17.5f, 11f)
                arcTo(1.5f, 1.5f, 0f, false, true, 19f, 12.5f)
                lineTo(19f, 18.5f)
                arcTo(1.5f, 1.5f, 0f, false, true, 17.5f, 20f)
                lineTo(6.5f, 20f)
                arcTo(1.5f, 1.5f, 0f, false, true, 5f, 18.5f)
                lineTo(5f, 12.5f)
                arcTo(1.5f, 1.5f, 0f, false, true, 6.5f, 11f)
                close()
                moveTo(8.5f, 11f)
                lineTo(8.5f, 8f)
                arcTo(3.5f, 3.5f, 0f, false, true, 15.5f, 8f)
                lineTo(15.5f, 11f)
            }
        }
    }

    val Upload: ImageVector by lazy {
        linearIcon("ShizukuUpload") {
            strokePath {
                moveTo(12f, 15.5f)
                lineTo(12f, 5f)
                moveTo(8f, 9f)
                lineTo(12f, 5f)
                lineTo(16f, 9f)
                moveTo(5f, 16.5f)
                lineTo(5f, 18f)
                arcTo(1.5f, 1.5f, 0f, false, false, 6.5f, 19.5f)
                lineTo(17.5f, 19.5f)
                arcTo(1.5f, 1.5f, 0f, false, false, 19f, 18f)
                lineTo(19f, 16.5f)
            }
        }
    }

    val Check: ImageVector by lazy {
        linearIcon("ShizukuCheck") {
            strokePath {
                moveTo(5.5f, 12.5f)
                lineTo(9.8f, 16.8f)
                lineTo(18.5f, 8f)
            }
        }
    }
}
