package app.shizuku.gallery.ui.theme

import android.os.Build
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.font.Typeface
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.R
import app.shizuku.gallery.core.config.ThemeMode

/** The data voice: drop numbers, sizes, dates and counts. Xanh Mono has no №, so the system face draws that one. */
val ShizukuDataFont = FontFamily(Font(R.font.data_mono))

/** Counts set as figures: EB Garamond's digits, with [FIGURES_FEATURES] turning them oldstyle. */
val ShizukuFiguresFont = FontFamily(Font(R.font.figures))
const val FIGURES_FEATURES = "onum, pnum"

/**
 * The display voice, for names, collection names, the line and titles, never for buttons, menus or forms: Latin in
 * Instrument Serif's italic, hanzi in LXGW WenKai GB Screen (the 3,755 of GB 2312 level 1), anything else in the system
 * face. Android 9 cannot chain fonts, so there the Latin is WenKai's own.
 */
@Composable
fun rememberDisplayFont(): FontFamily {
    val resources = LocalResources.current
    return remember(resources) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return@remember FontFamily(Font(R.font.display_han))
        fun family(id: Int) = android.graphics.fonts.FontFamily.Builder(
            android.graphics.fonts.Font.Builder(resources, id).build(),
        ).build()
        val chained = android.graphics.Typeface.CustomFallbackBuilder(family(R.font.display_latin))
            .addCustomFallback(family(R.font.display_han))
            .setSystemFallback("sans-serif")
            .build()
        FontFamily(Typeface(chained))
    }
}

val ShizukuLightColorScheme = lightColorScheme(
    primary = ShizukuLightColors.accent,
    onPrimary = ShizukuLightColors.onAccent,
    primaryContainer = ShizukuLightColors.ice,
    onPrimaryContainer = ShizukuLightColors.accentInk,
    secondary = ShizukuLightColors.inkSecondary,
    onSecondary = ShizukuLightColors.onAccent,
    secondaryContainer = ShizukuLightColors.fill,
    onSecondaryContainer = ShizukuLightColors.ink,
    background = ShizukuLightColors.wall,
    onBackground = ShizukuLightColors.ink,
    surface = ShizukuLightColors.surface,
    onSurface = ShizukuLightColors.ink,
    surfaceVariant = ShizukuLightColors.mist,
    onSurfaceVariant = ShizukuLightColors.inkSecondary,
    surfaceContainerLowest = ShizukuLightColors.wall,
    surfaceContainerLow = ShizukuLightColors.wall,
    surfaceContainer = ShizukuLightColors.surface,
    surfaceContainerHigh = ShizukuLightColors.surface,
    surfaceContainerHighest = ShizukuLightColors.mist,
    outline = ShizukuLightColors.edge,
    outlineVariant = ShizukuLightColors.separator,
    error = ShizukuLightColors.dangerFill,
    onError = ShizukuLightColors.onAccent,
)

val ShizukuDarkColorScheme = darkColorScheme(
    primary = ShizukuDarkColors.accent,
    onPrimary = ShizukuDarkColors.onAccent,
    primaryContainer = ShizukuDarkColors.chipSelected,
    onPrimaryContainer = ShizukuDarkColors.accentInk,
    secondary = ShizukuDarkColors.inkSecondary,
    onSecondary = ShizukuDarkColors.wall,
    secondaryContainer = ShizukuDarkColors.fill,
    onSecondaryContainer = ShizukuDarkColors.ink,
    background = ShizukuDarkColors.wall,
    onBackground = ShizukuDarkColors.ink,
    surface = ShizukuDarkColors.surface,
    onSurface = ShizukuDarkColors.ink,
    surfaceVariant = ShizukuDarkColors.mist,
    onSurfaceVariant = ShizukuDarkColors.inkSecondary,
    surfaceContainerLowest = ShizukuDarkColors.wall,
    surfaceContainerLow = ShizukuDarkColors.mist,
    surfaceContainer = ShizukuDarkColors.surface,
    surfaceContainerHigh = ShizukuDarkColors.surface,
    surfaceContainerHighest = ShizukuDarkColors.fill,
    outline = ShizukuDarkColors.edge,
    outlineVariant = ShizukuDarkColors.separator,
    error = ShizukuDarkColors.dangerFill,
    onError = ShizukuDarkColors.onAccent,
)

private fun type(
    size: Int,
    line: Int,
    weight: FontWeight,
    ink: Color,
    tabular: Boolean = false,
) = TextStyle(
    fontWeight = weight,
    fontSize = size.sp,
    lineHeight = line.sp,
    fontFeatureSettings = if (tabular) "tnum" else null,
    color = ink,
)

private fun shizukuTypography(ink: Color, display: FontFamily): Typography = Typography(
    /** Collection names only; the opening scales this up to fill the line. */
    displayLarge = TextStyle(
        fontFamily = display,
        fontWeight = FontWeight.Normal,
        fontSize = 40.sp,
        color = ink,
    ),
    headlineSmall = type(22, 30, FontWeight.SemiBold, ink),
    titleLarge = type(19, 24, FontWeight.SemiBold, ink),
    titleMedium = type(16, 24, FontWeight.Medium, ink),
    bodyLarge = type(16, 24, FontWeight.Normal, ink),
    bodyMedium = type(14, 22, FontWeight.Normal, ink),
    labelLarge = type(14, 20, FontWeight.Medium, ink, tabular = true),
    labelMedium = type(13, 20, FontWeight.Medium, ink, tabular = true),
    labelSmall = type(11, 16, FontWeight.SemiBold, ink, tabular = true),
)

val ShizukuShapes = Shapes(
    extraSmall = ShizukuTokens.ShapeControl,
    small = ShizukuTokens.ShapeControl,
    medium = ShizukuTokens.ShapeMenu,
    large = ShizukuTokens.ShapeDock,
    extraLarge = ShizukuTokens.ShapeDock,
)

object ShizukuTheme {
    val colors: ShizukuPalette
        @Composable
        @ReadOnlyComposable
        get() = LocalShizukuColors.current
}

@Composable
fun ShizukuTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    darkTheme: Boolean = themeMode.resolvesToDark(isSystemInDarkTheme()),
    content: @Composable () -> Unit,
) {
    val palette = if (darkTheme) ShizukuDarkColors else ShizukuLightColors
    val colorScheme = if (darkTheme) ShizukuDarkColorScheme else ShizukuLightColorScheme
    val display = rememberDisplayFont()
    val typography = remember(palette.ink, display) { shizukuTypography(palette.ink, display) }

    CompositionLocalProvider(LocalShizukuColors provides palette) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = typography,
            shapes = ShizukuShapes,
        ) {
            // Inside MaterialTheme, which provides its ripple.
            CompositionLocalProvider(LocalIndication provides pressOnWords(), content = content)
        }
    }
}
