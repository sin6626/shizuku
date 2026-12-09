package app.shizuku.gallery.ui.theme

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.pow

class ThemeContractTest {
    private fun relativeLuminance(color: Color): Double {
        fun channel(v: Float): Double =
            if (v <= 0.03928f) v / 12.92 else ((v + 0.055) / 1.055).pow(2.4)
        return 0.2126 * channel(color.red) + 0.7152 * channel(color.green) + 0.0722 * channel(color.blue)
    }

    private fun contrastRatio(foreground: Color, background: Color): Double {
        val l1 = relativeLuminance(foreground)
        val l2 = relativeLuminance(background)
        val lighter = maxOf(l1, l2)
        val darker = minOf(l1, l2)
        return (lighter + 0.05) / (darker + 0.05)
    }

    @Test
    fun darkPaletteStaysRestrainedSlateWithWcagContrastAndZeroPureBlackCanvas() {
        val dark = ShizukuDarkColors
        assertTrue(dark.isDark)
        assertFalse(ShizukuLightColors.isDark)

        // Quiet night slate canvas — never pure #000000 black or glaring white.
        assertEquals(Color(0xFF0F1318), dark.wall)
        assertNotEquals(Color.Black, dark.wall)
        assertTrue("Elevated surface must step up above wall", relativeLuminance(dark.surface) > relativeLuminance(dark.wall))

        // Contrast guarantees across wall, elevated surfaces, chips and primary/danger buttons.
        assertTrue("ink on wall >= 12:1", contrastRatio(dark.ink, dark.wall) >= 12.0)
        assertTrue("ink on surface >= 11:1", contrastRatio(dark.ink, dark.surface) >= 11.0)
        assertTrue("inkSecondary on wall >= 7:1", contrastRatio(dark.inkSecondary, dark.wall) >= 7.0)
        assertTrue("inkTertiary on surface >= 4.5:1", contrastRatio(dark.inkTertiary, dark.surface) >= 4.5)
        assertTrue("onAccent on accent >= 5:1", contrastRatio(dark.onAccent, dark.accent) >= 5.0)
        assertTrue("accentInk on wall >= 7:1", contrastRatio(dark.accentInk, dark.wall) >= 7.0)
        assertTrue("accentInk on chipSelected >= 5:1", contrastRatio(dark.accentInk, dark.chipSelected) >= 5.0)
        assertTrue("danger on wall >= 7:1", contrastRatio(dark.danger, dark.wall) >= 7.0)
        assertTrue("onAccent on dangerFill >= 5:1", contrastRatio(dark.onAccent, dark.dangerFill) >= 5.0)
    }

    @Test
    fun darkCyanotypeDevelopsFromDeepInkBlueWithoutGlareAndRestoresTrueColoursAtOne() {
        fun apply(colour: Float, r: Float, g: Float, b: Float): FloatArray {
            val m = developMatrix(colour = colour, cyan = ShizukuDarkColors.cyan, dark = true)
            return FloatArray(3) { row ->
                (m[row, 0] * r + m[row, 1] * g + m[row, 2] * b + m[row, 4]).coerceIn(0f, 255f)
            }
        }

        // At 1f the print renders untouched.
        assertArrayEquals(floatArrayOf(210f, 75f, 120f), apply(1f, 210f, 75f, 120f), 0.01f)

        // At 0f highlights are dimmed into cool slate mist (never glaring 255 white), shadows stay ink blue.
        val white = apply(0f, 255f, 255f, 255f)
        assertTrue("Dark cyanotype highlights must stay muted, got ${white.toList()}", white[0] < 185f && white[2] < 205f)
        val black = apply(0f, 0f, 0f, 0f)
        assertTrue("Dark cyanotype shadows must be deep ink blue, got ${black.toList()}", black[0] < black[1] && black[1] < black[2])
    }

    @Test
    fun uiScreensUseSemanticThemeTokensWithZeroHardcodedColors() {
        val candidates = listOf(
            File("src/main/java/app/shizuku/gallery/ui"),
            File("apps/android/app/src/main/java/app/shizuku/gallery/ui"),
        )
        val uiDir = candidates.firstOrNull { it.isDirectory }
            ?: error("Unable to locate Android ui source directory from ${File(".").absolutePath}")

        val forbidden = listOf(
            Regex("""\bShizukuColors\."""),
            Regex("""\bColor\.White\b"""),
            Regex("""\bColor\(0x"""),
        )
        val offenders = mutableListOf<String>()

        uiDir.walkTopDown()
            .filter { it.isFile && it.extension == "kt" }
            .filterNot { it.parentFile?.name == "theme" }
            .forEach { file ->
                file.readLines().forEachIndexed { idx, line ->
                    val trimmed = line.trim()
                    if (trimmed.startsWith("//") || trimmed.startsWith("*")) {
                        return@forEachIndexed
                    }
                    for (pattern in forbidden) {
                        if (pattern.containsMatchIn(line)) {
                            offenders.add("${file.name}:${idx + 1}: $trimmed")
                            break
                        }
                    }
                }
            }

        assertEquals("Found hardcoded colours bypassing ShizukuTheme.colors", emptyList<String>(), offenders)
    }
}
