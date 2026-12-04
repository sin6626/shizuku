package app.shizuku.gallery.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.R

/** Latin and digits in Geist; Chinese falls through to the system face. */
val Geist = FontFamily(
    Font(R.font.geist_regular, FontWeight.Normal),
    Font(R.font.geist_medium, FontWeight.Medium),
    Font(R.font.geist_semibold, FontWeight.SemiBold),
)

val ShizukuLightColorScheme = lightColorScheme(
    primary = ShizukuColors.Accent,
    onPrimary = ShizukuColors.OnAccent,
    primaryContainer = ShizukuColors.Ice,
    onPrimaryContainer = ShizukuColors.Accent,
    secondary = ShizukuColors.InkSecondary,
    onSecondary = ShizukuColors.OnAccent,
    secondaryContainer = ShizukuColors.Fill,
    onSecondaryContainer = ShizukuColors.Ink,
    background = ShizukuColors.Wall,
    onBackground = ShizukuColors.Ink,
    surface = ShizukuColors.Wall,
    onSurface = ShizukuColors.Ink,
    surfaceVariant = ShizukuColors.Mist,
    onSurfaceVariant = ShizukuColors.InkSecondary,
    surfaceContainerLowest = ShizukuColors.Wall,
    surfaceContainerLow = ShizukuColors.Wall,
    surfaceContainer = ShizukuColors.Wall,
    surfaceContainerHigh = ShizukuColors.Wall,
    surfaceContainerHighest = ShizukuColors.Mist,
    outline = ShizukuColors.Edge,
    outlineVariant = ShizukuColors.Separator,
    error = ShizukuColors.Danger,
    onError = ShizukuColors.OnAccent,
)

private fun type(size: Int, line: Int, weight: FontWeight, tabular: Boolean = false) = TextStyle(
    fontFamily = Geist,
    fontWeight = weight,
    fontSize = size.sp,
    lineHeight = line.sp,
    fontFeatureSettings = if (tabular) "tnum" else null,
    color = ShizukuColors.Ink,
)

val ShizukuTypography = Typography(
    /** Collection names only; the opening scales this up to fill the line. */
    displayLarge = TextStyle(
        fontFamily = FontFamily.Serif,
        fontWeight = FontWeight.Medium,
        fontSize = 40.sp,
        color = ShizukuColors.Ink,
    ),
    headlineSmall = type(22, 30, FontWeight.SemiBold),
    titleLarge = type(19, 24, FontWeight.SemiBold),
    titleMedium = type(16, 24, FontWeight.Medium),
    bodyLarge = type(16, 24, FontWeight.Normal),
    bodyMedium = type(14, 22, FontWeight.Normal),
    labelLarge = type(14, 20, FontWeight.Medium, tabular = true),
    labelMedium = type(13, 20, FontWeight.Medium, tabular = true),
    labelSmall = type(11, 16, FontWeight.SemiBold, tabular = true),
)

val ShizukuShapes = Shapes(
    extraSmall = ShizukuTokens.ShapeControl,
    small = ShizukuTokens.ShapeControl,
    medium = ShizukuTokens.ShapeMenu,
    large = ShizukuTokens.ShapeDock,
    extraLarge = ShizukuTokens.ShapeDock,
)

/** Light-only on purpose: the system dark theme is ignored (DESIGN.md). */
@Composable
fun ShizukuTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = ShizukuLightColorScheme,
        typography = ShizukuTypography,
        shapes = ShizukuShapes,
        content = content,
    )
}
