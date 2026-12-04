package app.shizuku.gallery.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.components.ActionButton
import app.shizuku.gallery.ui.components.LineField
import app.shizuku.gallery.ui.components.NameChip
import app.shizuku.gallery.ui.components.VisibilityToggle
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.cyanotype
import app.shizuku.gallery.ui.theme.developMatrix
import app.shizuku.gallery.ui.theme.waterLevel
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class ShizukuThemeScreenshotTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun theme() {
        composeRule.setContent { ShizukuTheme { Specimen() } }
        composeRule.onRoot().captureRoboImage()
    }

    @Test
    fun aPictureNotInHandIsBlueAndWhiteAndOneInHandIsItself() {
        fun develop(colour: Float, r: Float, g: Float, b: Float): FloatArray {
            val m = developMatrix(colour)
            return FloatArray(3) { row ->
                (m[row, 0] * r + m[row, 1] * g + m[row, 2] * b + m[row, 4]).coerceIn(0f, 255f)
            }
        }
        assertArrayEquals(floatArrayOf(200f, 40f, 90f), develop(1f, 200f, 40f, 90f), 0.01f)
        assertArrayEquals(floatArrayOf(255f, 255f, 255f), develop(0f, 255f, 255f, 255f), 0.01f)

        val black = develop(0f, 0f, 0f, 0f)
        assertEquals(ShizukuColors.Cyan.blue * 255f, black[2], 8f)
        assert(black[0] < black[1] && black[1] < black[2]) { "Shadows must turn blue, got ${black.toList()}" }
    }
}

@Composable
private fun Specimen() {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ShizukuColors.Wall)
            .padding(ShizukuTokens.Space20),
        verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space20),
    ) {
        Text(text = "蓝白显色", style = MaterialTheme.typography.displayLarge)

        Row(horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.WallGap)) {
            val states = listOf(
                Modifier.cyanotype { 0f },
                Modifier.cyanotype { 0.5f },
                Modifier.waterLevel { 0.5f },
                Modifier,
            )
            states.forEach { look ->
                Image(
                    bitmap = SampleWall.print("flowers"),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .weight(1f)
                        .aspectRatio(900f / 1208f)
                        .clip(ShizukuTokens.ShapePrint)
                        .then(look),
                )
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.WallGap)) {
            with(ShizukuColors) {
                listOf(Mist, Fill, Ice, Edge, Accent, Cyan, Ink, Danger).forEach { color ->
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(40.dp)
                            .clip(ShizukuTokens.ShapePrint)
                            .background(color),
                    )
                }
            }
        }

        Column {
            with(MaterialTheme.typography) {
                Text(text = "图的标题 Title 22", style = headlineSmall)
                Text(text = "合集导航 Collection 19", style = titleLarge)
                Text(text = "正文 1200 × 1560 · WebP", style = bodyMedium, color = ShizukuColors.InkSecondary)
                Text(text = "计数 18 / 42", style = labelMedium, color = ShizukuColors.InkTertiary)
            }
        }

        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            with(ShizukuIcons) {
                listOf(Search, Plus, Settings, Link, Info, FolderPlus, Eye, Lock, Trash, Drop).forEach { icon ->
                    Icon(imageVector = icon, contentDescription = null, tint = ShizukuColors.Ink)
                }
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8)) {
            NameChip(name = "浮世绘", selected = true, onClick = {})
            NameChip(name = "海边", selected = false, onClick = {})
        }
        Row {
            VisibilityToggle(isPublic = true, onToggle = {}, modifier = Modifier.weight(1f))
            VisibilityToggle(isPublic = false, onToggle = {}, modifier = Modifier.weight(1f))
        }
        LineField(label = "标签", value = "静物 花", onValueChange = {})
        Row(horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8)) {
            ActionButton(label = "测试连接", primary = false, onClick = {}, modifier = Modifier.weight(1f))
            ActionButton(label = "保存", onClick = {}, modifier = Modifier.weight(1f))
        }
    }
}
