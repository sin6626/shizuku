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

    val Globe: ImageVector by lazy {
        linearIcon("ShizukuGlobe") {
            strokePath {
                moveTo(20f, 12f)
                arcTo(8f, 8f, 0f, true, true, 4f, 12f)
                arcTo(8f, 8f, 0f, true, true, 20f, 12f)
                close()
                moveTo(4.2f, 12f)
                lineTo(19.8f, 12f)
                moveTo(12f, 4f)
                curveTo(14.5f, 6.4f, 15.6f, 9.2f, 15.6f, 12f)
                curveTo(15.6f, 14.8f, 14.5f, 17.6f, 12f, 20f)
                curveTo(9.5f, 17.6f, 8.4f, 14.8f, 8.4f, 12f)
                curveTo(8.4f, 9.2f, 9.5f, 6.4f, 12f, 4f)
            }
        }
    }

    val Tag: ImageVector by lazy {
        linearIcon("ShizukuTag") {
            strokePath {
                moveTo(9f, 5f)
                lineTo(7f, 19f)
                moveTo(17f, 5f)
                lineTo(15f, 19f)
                moveTo(5f, 9.5f)
                lineTo(19f, 9.5f)
                moveTo(4.5f, 14.5f)
                lineTo(18.5f, 14.5f)
            }
        }
    }

    val Link: ImageVector by lazy {
        linearIcon("ShizukuLink") {
            strokePath {
                moveTo(10.2f, 13.8f)
                lineTo(13.8f, 10.2f)
                moveTo(8.8f, 16.2f)
                lineTo(7.4f, 17.6f)
                arcTo(3.2f, 3.2f, 0f, false, true, 2.9f, 13.1f)
                lineTo(5.6f, 10.4f)
                arcTo(3.2f, 3.2f, 0f, false, true, 10.1f, 10.4f)
                moveTo(15.2f, 7.8f)
                lineTo(16.6f, 6.4f)
                arcTo(3.2f, 3.2f, 0f, false, true, 21.1f, 10.9f)
                lineTo(18.4f, 13.6f)
                arcTo(3.2f, 3.2f, 0f, false, true, 13.9f, 13.6f)
            }
        }
    }

    val Note: ImageVector by lazy {
        linearIcon("ShizukuNote") {
            strokePath {
                moveTo(6f, 4.5f)
                lineTo(18f, 4.5f)
                arcTo(1.5f, 1.5f, 0f, false, true, 19.5f, 6f)
                lineTo(19.5f, 18f)
                arcTo(1.5f, 1.5f, 0f, false, true, 18f, 19.5f)
                lineTo(6f, 19.5f)
                arcTo(1.5f, 1.5f, 0f, false, true, 4.5f, 18f)
                lineTo(4.5f, 6f)
                arcTo(1.5f, 1.5f, 0f, false, true, 6f, 4.5f)
                close()
                moveTo(8f, 9f)
                lineTo(16f, 9f)
                moveTo(8f, 12.5f)
                lineTo(16f, 12.5f)
                moveTo(8f, 16f)
                lineTo(13f, 16f)
            }
        }
    }

    val Settings: ImageVector by lazy {
        linearIcon("ShizukuSettings") {
            strokePath {
                // Six-tooth gear: tooth tips on r=8.6 (18dp glyph incl. stroke), roots on r=6.4.
                val teeth = 6
                val tipR = 8.6f
                val rootR = 6.4f
                val tipHalf = 11f
                val rootHalf = 20f
                for (i in 0 until teeth) {
                    val c = i * 360f / teeth - 90f
                    val p1 = gearPoint(rootR, c - rootHalf)
                    val p2 = gearPoint(tipR, c - tipHalf)
                    val p3 = gearPoint(tipR, c + tipHalf)
                    val p4 = gearPoint(rootR, c + rootHalf)
                    if (i == 0) moveTo(p1.first, p1.second) else lineTo(p1.first, p1.second)
                    lineTo(p2.first, p2.second)
                    lineTo(p3.first, p3.second)
                    lineTo(p4.first, p4.second)
                }
                close()
                moveTo(14.75f, 12f)
                arcTo(2.75f, 2.75f, 0f, isMoreThanHalf = true, isPositiveArc = true, 9.25f, 12f)
                arcTo(2.75f, 2.75f, 0f, isMoreThanHalf = true, isPositiveArc = true, 14.75f, 12f)
                close()
            }
        }
    }

    private fun gearPoint(radius: Float, degrees: Float): Pair<Float, Float> {
        val rad = Math.toRadians(degrees.toDouble())
        return Pair(
            12f + radius * kotlin.math.cos(rad).toFloat(),
            12f + radius * kotlin.math.sin(rad).toFloat(),
        )
    }

    val ArrowLeft: ImageVector by lazy {
        linearIcon("ShizukuArrowLeft") {
            strokePath {
                moveTo(19f, 12f)
                lineTo(5.5f, 12f)
                moveTo(11f, 6.5f)
                lineTo(5.5f, 12f)
                lineTo(11f, 17.5f)
            }
        }
    }

    val Close: ImageVector by lazy {
        linearIcon("ShizukuClose") {
            strokePath {
                moveTo(6.5f, 6.5f)
                lineTo(17.5f, 17.5f)
                moveTo(17.5f, 6.5f)
                lineTo(6.5f, 17.5f)
            }
        }
    }

    val Share: ImageVector by lazy {
        linearIcon("ShizukuShare") {
            strokePath {
                moveTo(12f, 15f)
                lineTo(12f, 4.5f)
                moveTo(8f, 8.5f)
                lineTo(12f, 4.5f)
                lineTo(16f, 8.5f)
                moveTo(5.5f, 13.5f)
                lineTo(5.5f, 18f)
                arcTo(1.5f, 1.5f, 0f, false, false, 7f, 19.5f)
                lineTo(17f, 19.5f)
                arcTo(1.5f, 1.5f, 0f, false, false, 18.5f, 18f)
                lineTo(18.5f, 13.5f)
            }
        }
    }

    val Copy: ImageVector by lazy {
        linearIcon("ShizukuCopy") {
            strokePath {
                moveTo(9.5f, 9f)
                lineTo(18f, 9f)
                arcTo(1.5f, 1.5f, 0f, false, true, 19.5f, 10.5f)
                lineTo(19.5f, 18f)
                arcTo(1.5f, 1.5f, 0f, false, true, 18f, 19.5f)
                lineTo(9.5f, 19.5f)
                arcTo(1.5f, 1.5f, 0f, false, true, 8f, 18f)
                lineTo(8f, 10.5f)
                arcTo(1.5f, 1.5f, 0f, false, true, 9.5f, 9f)
                close()
                moveTo(16f, 9f)
                lineTo(16f, 6f)
                arcTo(1.5f, 1.5f, 0f, false, false, 14.5f, 4.5f)
                lineTo(6f, 4.5f)
                arcTo(1.5f, 1.5f, 0f, false, false, 4.5f, 6f)
                lineTo(4.5f, 14.5f)
                arcTo(1.5f, 1.5f, 0f, false, false, 6f, 16f)
                lineTo(8f, 16f)
            }
        }
    }

    val Trash: ImageVector by lazy {
        linearIcon("ShizukuTrash") {
            strokePath {
                moveTo(5f, 7f)
                lineTo(19f, 7f)
                moveTo(9.5f, 4.5f)
                lineTo(14.5f, 4.5f)
                moveTo(7f, 7f)
                lineTo(7.8f, 18.2f)
                arcTo(1.5f, 1.5f, 0f, false, false, 9.3f, 19.5f)
                lineTo(14.7f, 19.5f)
                arcTo(1.5f, 1.5f, 0f, false, false, 16.2f, 18.2f)
                lineTo(17f, 7f)
                moveTo(10.5f, 10.5f)
                lineTo(10.5f, 16f)
                moveTo(13.5f, 10.5f)
                lineTo(13.5f, 16f)
            }
        }
    }

    val Refresh: ImageVector by lazy {
        linearIcon("ShizukuRefresh") {
            strokePath {
                moveTo(18.5f, 10f)
                arcTo(7f, 7f, 0f, true, false, 17.6f, 16.2f)
                moveTo(18.5f, 5.5f)
                lineTo(18.5f, 10f)
                lineTo(14f, 10f)
            }
        }
    }

    val Edit: ImageVector by lazy {
        linearIcon("ShizukuEdit") {
            strokePath {
                moveTo(15.2f, 5.4f)
                lineTo(18.6f, 8.8f)
                lineTo(9.2f, 18.2f)
                lineTo(5f, 19f)
                lineTo(5.8f, 14.8f)
                close()
            }
        }
    }

    val ChevronUp: ImageVector by lazy {
        linearIcon("ShizukuChevronUp") {
            strokePath {
                moveTo(6.5f, 14.5f)
                lineTo(12f, 9f)
                lineTo(17.5f, 14.5f)
            }
        }
    }

    val ChevronDown: ImageVector by lazy {
        linearIcon("ShizukuChevronDown") {
            strokePath {
                moveTo(6.5f, 9.5f)
                lineTo(12f, 15f)
                lineTo(17.5f, 9.5f)
            }
        }
    }

    val FolderPlus: ImageVector by lazy {
        linearIcon("ShizukuFolderPlus") {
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
                moveTo(12f, 10.8f)
                lineTo(12f, 16.2f)
                moveTo(9.3f, 13.5f)
                lineTo(14.7f, 13.5f)
            }
        }
    }

    val Eye: ImageVector by lazy {
        linearIcon("ShizukuEye") {
            strokePath {
                moveTo(3.5f, 12f)
                curveTo(5.5f, 8.2f, 8.5f, 6.5f, 12f, 6.5f)
                curveTo(15.5f, 6.5f, 18.5f, 8.2f, 20.5f, 12f)
                curveTo(18.5f, 15.8f, 15.5f, 17.5f, 12f, 17.5f)
                curveTo(8.5f, 17.5f, 5.5f, 15.8f, 3.5f, 12f)
                close()
                moveTo(14.5f, 12f)
                arcTo(2.5f, 2.5f, 0f, true, true, 9.5f, 12f)
                arcTo(2.5f, 2.5f, 0f, true, true, 14.5f, 12f)
                close()
            }
        }
    }

    val EyeOff: ImageVector by lazy {
        linearIcon("ShizukuEyeOff") {
            strokePath {
                moveTo(4.5f, 4.5f)
                lineTo(19.5f, 19.5f)
                moveTo(10.2f, 6.7f)
                curveTo(10.8f, 6.6f, 11.4f, 6.5f, 12f, 6.5f)
                curveTo(15.5f, 6.5f, 18.5f, 8.2f, 20.5f, 12f)
                curveTo(19.7f, 13.5f, 18.6f, 14.8f, 17.4f, 15.7f)
                moveTo(14.2f, 17.1f)
                curveTo(13.5f, 17.4f, 12.8f, 17.5f, 12f, 17.5f)
                curveTo(8.5f, 17.5f, 5.5f, 15.8f, 3.5f, 12f)
                curveTo(4.4f, 10.3f, 5.6f, 9f, 7f, 8f)
            }
        }
    }
}
