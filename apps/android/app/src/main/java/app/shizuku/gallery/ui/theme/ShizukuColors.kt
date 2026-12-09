package app.shizuku.gallery.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/**
 * Semantic palette mirrored from the web `@theme` and `styles/dark.css` (DESIGN.md part 3 & 4).
 * Dark is the same quiet room at night: slate blue-greys step up from the wall, hairlines stand
 * in for shadows, and blue lifts only where it is ink. Pictures stay untouched (zero glow/halo).
 */
@Immutable
data class ShizukuPalette(
    val wall: Color,
    val surface: Color,
    val mist: Color,
    val fill: Color,
    val ice: Color,
    val chip: Color,
    val chipSelected: Color,
    val chipSelectedBorder: Color,
    val ink: Color,
    val inkSecondary: Color,
    val inkTertiary: Color,
    /** Filled blue for primary actions (keeps white text >= 5:1 in both themes). */
    val accent: Color,
    /** Blue used as text, icon, focus rule or selection ring; lifted in dark mode for crisp legibility. */
    val accentInk: Color,
    val onAccent: Color,
    /** Cyanotype base blue under developing prints (deep ink blue in dark mode). */
    val cyan: Color,
    /** Danger colour for text, icons and error notices. */
    val danger: Color,
    /** Danger fill under white button labels. */
    val dangerFill: Color,
    val separator: Color,
    val printEdge: Color,
    val edge: Color,
    val switchThumb: Color,
    val scrim: Color,
    val shadow: Color,
    val badgeSurface: Color,
    val isDark: Boolean,
)

val ShizukuLightColors = ShizukuPalette(
    wall = Color(0xFFFFFFFF),
    surface = Color(0xFFFFFFFF),
    mist = Color(0xFFF2F7FC),
    fill = Color(0xFFE9F1F9),
    ice = Color(0xFFDCEAF8),
    chip = Color(0xFFF2F7FC),
    chipSelected = Color(0xFFDCEAF8),
    chipSelectedBorder = Color.Transparent,
    ink = Color(0xFF0A1F3A),
    inkSecondary = Color(0xFF3F5670),
    inkTertiary = Color(0xFF5A7089),
    accent = Color(0xFF0A53BE),
    accentInk = Color(0xFF0A53BE),
    onAccent = Color(0xFFFFFFFF),
    cyan = Color(0xFF0B4F9E),
    danger = Color(0xFFB4233F),
    dangerFill = Color(0xFFB4233F),
    separator = Color(0x1A08305C),
    printEdge = Color(0x1208305C),
    edge = Color(0xFFBFD0E0),
    switchThumb = Color(0xFFFFFFFF),
    scrim = Color(0x2E08305C),
    shadow = Color(0xFF08305C),
    badgeSurface = Color(0xFFFFFFFF),
    isDark = false,
)

val ShizukuDarkColors = ShizukuPalette(
    wall = Color(0xFF0F1318),
    surface = Color(0xFF171C23),
    mist = Color(0xFF141920),
    fill = Color(0xFF1D242E),
    ice = Color(0xFF1A212B),
    chip = Color(0xFF1D242E),
    chipSelected = Color(0xFF1E2D45),
    chipSelectedBorder = Color(0x5284ACF2),
    ink = Color(0xFFE4E9F0),
    inkSecondary = Color(0xFFAAB5C3),
    inkTertiary = Color(0xFF808C9D),
    accent = Color(0xFF2E6AD1),
    accentInk = Color(0xFF84ACF2),
    onAccent = Color(0xFFFFFFFF),
    cyan = Color(0xFF0D2D57),
    danger = Color(0xFFF08A9B),
    dangerFill = Color(0xFFB8324C),
    separator = Color(0x1AFFFFFF),
    printEdge = Color(0x12FFFFFF),
    edge = Color(0xFF364152),
    switchThumb = Color(0xFFE4E9F0),
    scrim = Color(0x9E03060A),
    shadow = Color(0xFF000000),
    badgeSurface = Color(0xE6171C23),
    isDark = true,
)

val LocalShizukuColors = staticCompositionLocalOf { ShizukuLightColors }

/** Light baseline constants kept for reference and tests; UI components must read [ShizukuTheme.colors]. */
object ShizukuColors {
    val Wall = ShizukuLightColors.wall
    val Mist = ShizukuLightColors.mist
    val Fill = ShizukuLightColors.fill
    val Ice = ShizukuLightColors.ice

    val Ink = ShizukuLightColors.ink
    val InkSecondary = ShizukuLightColors.inkSecondary
    val InkTertiary = ShizukuLightColors.inkTertiary

    /** The one blue for the main action and the current item. */
    val Accent = ShizukuLightColors.accent
    val OnAccent = ShizukuLightColors.onAccent

    /** The blue under a picture that is not in hand yet. */
    val Cyan = ShizukuLightColors.cyan

    val Danger = ShizukuLightColors.danger

    val Separator = ShizukuLightColors.separator
    val PrintEdge = ShizukuLightColors.printEdge
    val Edge = ShizukuLightColors.edge
    val Scrim = ShizukuLightColors.scrim
    val Shadow = ShizukuLightColors.shadow
}
