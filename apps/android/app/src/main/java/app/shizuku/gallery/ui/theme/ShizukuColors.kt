package app.shizuku.gallery.ui.theme

import androidx.compose.ui.graphics.Color

/** Light-only tokens, same names and values as the web `@theme` (DESIGN.md part 3). */
object ShizukuColors {
    val Wall = Color(0xFFFFFFFF)
    val Mist = Color(0xFFF2F7FC)
    val Fill = Color(0xFFE9F1F9)
    val Ice = Color(0xFFDCEAF8)

    val Ink = Color(0xFF0A1F3A)
    val InkSecondary = Color(0xFF3F5670)
    val InkTertiary = Color(0xFF5A7089)

    /** The one blue for the main action and the current item. */
    val Accent = Color(0xFF0A53BE)
    val OnAccent = Color(0xFFFFFFFF)

    /** The blue under a picture that is not in hand yet. */
    val Cyan = Color(0xFF0B4F9E)

    val Danger = Color(0xFFB4233F)
    val Success = Color(0xFF14724A)

    val Separator = Color(0x1A08305C)
    val PrintEdge = Color(0x1208305C)
    val Edge = Color(0xFFBFD0E0)
    val Scrim = Color(0x2E08305C)
    val Shadow = Color(0xFF08305C)
}
