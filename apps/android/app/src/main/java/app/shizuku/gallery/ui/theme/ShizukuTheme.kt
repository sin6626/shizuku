package app.shizuku.gallery.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val ShizukuLightColorScheme = lightColorScheme(
    primary = ShizukuColors.Primary,
    onPrimary = ShizukuColors.OnPrimary,
    primaryContainer = ShizukuColors.PrimarySoft,
    onPrimaryContainer = ShizukuColors.Primary,
    secondary = ShizukuColors.TextSecondary,
    onSecondary = ShizukuColors.OnPrimary,
    secondaryContainer = ShizukuColors.SurfaceSubtle,
    onSecondaryContainer = ShizukuColors.TextPrimary,
    background = ShizukuColors.Background,
    onBackground = ShizukuColors.TextPrimary,
    surface = ShizukuColors.Surface,
    onSurface = ShizukuColors.TextPrimary,
    surfaceVariant = ShizukuColors.SurfaceSubtle,
    onSurfaceVariant = ShizukuColors.TextSecondary,
    outline = ShizukuColors.Separator,
    outlineVariant = ShizukuColors.Separator,
    error = ShizukuColors.Danger,
    onError = ShizukuColors.OnPrimary,
)

val ShizukuTypography = Typography(
    titleLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 18.sp,
        lineHeight = 24.sp,
        letterSpacing = (-0.25).sp,
        color = ShizukuColors.TextPrimary,
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 22.sp,
        letterSpacing = (-0.15).sp,
        color = ShizukuColors.TextPrimary,
    ),
    bodyLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 24.sp,
        color = ShizukuColors.TextPrimary,
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = ShizukuColors.TextPrimary,
    ),
    labelLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontFeatureSettings = "tnum",
        color = ShizukuColors.TextPrimary,
    ),
    labelMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        fontFeatureSettings = "tnum",
        color = ShizukuColors.TextSecondary,
    ),
)

val ShizukuShapes = Shapes(
    extraSmall = ShizukuTokens.ShapeControl,
    small = ShizukuTokens.ShapeControl,
    medium = ShizukuTokens.ShapeTile,
    large = ShizukuTokens.ShapePanel,
    extraLarge = ShizukuTokens.ShapeDialog,
)

/**
 * Light-only Shizuku Material 3 theme (intentionally ignores system dark theme per DESIGN.md).
 */
@Composable
fun ShizukuTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = ShizukuLightColorScheme,
        typography = ShizukuTypography,
        shapes = ShizukuShapes,
        content = content,
    )
}
