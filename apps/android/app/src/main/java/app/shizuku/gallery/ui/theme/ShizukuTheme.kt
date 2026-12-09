package app.shizuku.gallery.ui.theme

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
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.R
import app.shizuku.gallery.core.config.ThemeMode

/** Latin and digits in Geist; Chinese falls through to the system face. */
val Geist = FontFamily(
    Font(R.font.geist_regular, FontWeight.Normal),
    Font(R.font.geist_medium, FontWeight.Medium),
    Font(R.font.geist_semibold, FontWeight.SemiBold),
)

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
    fontFamily = Geist,
    fontWeight = weight,
    fontSize = size.sp,
    lineHeight = line.sp,
    fontFeatureSettings = if (tabular) "tnum" else null,
    color = ink,
)

private fun shizukuTypography(ink: Color): Typography = Typography(
    /** Collection names only; the opening scales this up to fill the line. */
    displayLarge = TextStyle(
        fontFamily = FontFamily.Serif,
        fontWeight = FontWeight.Medium,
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

val ShizukuTypography = shizukuTypography(ShizukuLightColors.ink)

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
    val typography = remember(palette.ink) { shizukuTypography(palette.ink) }

    CompositionLocalProvider(LocalShizukuColors provides palette) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = typography,
            shapes = ShizukuShapes,
            content = content,
        )
    }
}
