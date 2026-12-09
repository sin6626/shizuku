package app.shizuku.gallery.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens

/** Two sheets of photo paper with nothing on them yet: the app icon before its picture arrives. */
@Composable
fun BlankPrint(icon: ImageVector, modifier: Modifier = Modifier) {
    val colors = ShizukuTheme.colors
    val hairline = if (colors.isDark) Modifier.border(1.dp, colors.separator, ShizukuTokens.ShapePrint) else Modifier
    Box(modifier = modifier.padding(ShizukuTokens.Space8), contentAlignment = Alignment.Center) {
        Box(
            modifier = Modifier
                .rotate(-9f)
                .size(width = 72.dp, height = 92.dp)
                .background(colors.fill, ShizukuTokens.ShapePrint)
                .then(hairline),
        )
        Box(
            modifier = Modifier
                .size(width = 72.dp, height = 92.dp)
                .background(colors.ice, ShizukuTokens.ShapePrint)
                .then(hairline),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = colors.accentInk,
                modifier = Modifier.size(ShizukuTokens.IconBoxSize),
            )
        }
    }
}
