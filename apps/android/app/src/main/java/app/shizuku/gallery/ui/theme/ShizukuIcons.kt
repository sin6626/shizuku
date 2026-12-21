package app.shizuku.gallery.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.graphics.vector.group
import androidx.compose.ui.unit.dp

/** Lucide (ISC) outlines, the set the web uses: an 18dp glyph with a 1.5dp stroke in a 24dp box. */
object ShizukuIcons {
    val Search = line(
        "M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0",
        "m21 21-4.3-4.3",
    )
    val Plus = line(
        "M5 12h14",
        "M12 5v14",
    )
    val Settings = line(
        "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z",
        "M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0",
    )
    val ArrowLeft = line(
        "m12 19-7-7 7-7",
        "M19 12H5",
    )
    val Right = line("m9 18 6-6-6-6")
    val ChevronUp = line("m18 15-6-6-6 6")
    val ArrowUpRight = line(
        "M7 7h10v10",
        "M7 17 17 7",
    )
    val Close = line(
        "M18 6 6 18",
        "m6 6 12 12",
    )
    val Link = line(
        "M9 17H7A5 5 0 0 1 7 7h2",
        "M15 7h2a5 5 0 1 1 0 10h-2",
        "M8 12L16 12",
    )
    val Download = line(
        "M12 15V3",
        "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",
        "m7 10 5 5 5-5",
    )
    val Info = line(
        "M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0",
        "M12 16v-4",
        "M12 8h.01",
    )
    val Trash = line(
        "M3 6h18",
        "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6",
        "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2",
        "M10 11L10 17",
        "M14 11L14 17",
    )
    val Retry = line(
        "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8",
        "M21 3v5h-5",
    )
    val FolderPlus = line(
        "M12 10v6",
        "M9 13h6",
        "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
    )
    val Lock = line(
        "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-7a2 2 0 0 1 2 -2z",
        "M7 11V7a5 5 0 0 1 10 0v4",
    )
    val Eye = line(
        "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",
        "M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0",
    )
    val EyeOff = line(
        "M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49",
        "M14.084 14.158a3 3 0 0 1-4.242-4.242",
        "M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143",
        "m2 2 20 20",
    )
    val ScanText = line(
        "M3 7V5a2 2 0 0 1 2-2h2",
        "M17 3h2a2 2 0 0 1 2 2v2",
        "M21 17v2a2 2 0 0 1-2 2h-2",
        "M7 21H5a2 2 0 0 1-2-2v-2",
        "M7 8h8",
        "M7 12h10",
        "M7 16h6",
    )
    val Picture = line(
        "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2z",
        "M7 9a2 2 0 1 0 4 0a2 2 0 1 0 -4 0",
        "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21",
    )
    val Check = line(
        "M20 6 9 17l-5-5",
    )
    val ClipboardPaste = line(
        "M15 2H9a1 1 0 0 0-1 1v2c0 0.6 0.4 1 1 1h6c0.6 0 1-0.4 1-1V3c0-0.6-0.4-1-1-1Z",
        "M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2",
        "M16 4h2a2 2 0 0 1 2 2v2",
        "M11 14h10",
        "m17 10 4 4-4 4",
    )

    /** Two blank prints, one laid over the other: pictures nobody has looked at yet. Not Lucide, drawn to its grid. */
    val BlankPrints = line(
        "M10 2h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z",
        "M17 22H6a2 2 0 0 1-2-2V6",
    )

    /** Means "on public display" and nothing else. */
    val Drop = ImageVector.Builder(
        name = "Drop",
        defaultWidth = 8.dp,
        defaultHeight = 10.dp,
        viewportWidth = 8f,
        viewportHeight = 10f,
    ).addPath(
        pathData = addPathNodes("M4 0C4 0 8 4 8 6.4A3.8 3.8 0 0 1 4 10 3.8 3.8 0 0 1 0 6.4C0 4 4 0 4 0Z"),
        fill = SolidColor(Color.Black),
    ).build()

    private fun line(vararg paths: String): ImageVector =
        ImageVector.Builder(
            defaultWidth = ShizukuTokens.IconBoxSize,
            defaultHeight = ShizukuTokens.IconBoxSize,
            viewportWidth = 24f,
            viewportHeight = 24f,
        ).apply {
            group(scaleX = GLYPH_SCALE, scaleY = GLYPH_SCALE, pivotX = 12f, pivotY = 12f) {
                paths.forEach { path ->
                    addPath(
                        pathData = addPathNodes(path),
                        stroke = SolidColor(Color.Black),
                        strokeLineWidth = ShizukuTokens.ICON_STROKE_WIDTH / GLYPH_SCALE,
                        strokeLineCap = StrokeCap.Round,
                        strokeLineJoin = StrokeJoin.Round,
                    )
                }
            }
        }.build()

    private const val GLYPH_SCALE = 18f / 24f
}
