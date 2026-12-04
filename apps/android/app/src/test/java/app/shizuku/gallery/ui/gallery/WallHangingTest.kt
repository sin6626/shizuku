package app.shizuku.gallery.ui.gallery

import org.junit.Assert.assertEquals
import org.junit.Test

class WallHangingTest {
    @Test
    fun aRowFillsTheWallWithTwoWholePicturesOfTheSameHeight() {
        val ratios = listOf(0.75f, 1.5f, 1f, 1f, 0.5f)
        val hung = hangPictures(ratios, wall = 348f, gap = 6f)
        assertEquals(ratios.size, hung.size)
        hung.forEachIndexed { index, place ->
            assertEquals("Not cropped", ratios[index], place.width / place.height, 0.001f)
        }
        listOf(0, 2).forEach { left ->
            assertEquals(hung[left].height, hung[left + 1].height, 0.001f)
            assertEquals(348f, hung[left].width + 6f + hung[left + 1].width, 0.001f)
        }
        assertEquals("The last odd one takes half the wall", 171f, hung.last().width, 0.001f)
    }
}
