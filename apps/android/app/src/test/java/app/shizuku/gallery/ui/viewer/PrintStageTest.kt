package app.shizuku.gallery.ui.viewer

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PrintStageTest {
    private val room = Size(1000f, 2000f)
    private val stage = PrintStage(room, top = 150f, bottom = 50f, ratio = 1f)

    @Test
    fun aRestingPictureIsWholeAndAsLargeAsTheRoomAllows() {
        val bounds = stage.bounds(PrintView())
        assertEquals(1000f, bounds.width, 0.01f)
        assertEquals(1050f, bounds.center.y, 0.01f)
        val tall = PrintStage(room, top = 150f, bottom = 50f, ratio = 0.25f).bounds(PrintView())
        assertEquals(1800f, tall.height, 0.01f)
        assertEquals(450f, tall.width, 0.01f)
    }

    @Test
    fun theTappedSpotStaysUnderTheFingerWhileZooming() {
        val spot = Offset(300f, 1100f)
        val start = stage.bounds(PrintView())
        val end = stage.look(PrintView(), VIEWER_DOUBLE_TAP_ZOOM, about = spot)
        val inPicture = (spot - start.topLeft) / start.width
        listOf(0.25f, 0.5f, 1f).forEach { step ->
            val now = stage.bounds(PrintView().towards(end, step))
            val found = now.topLeft + inPicture * now.width
            assertEquals("x at $step", spot.x, found.x, 0.5f)
            assertEquals("y at $step", spot.y, found.y, 0.5f)
        }
    }

    @Test
    fun noEdgeOfAZoomedPictureComesIntoView() {
        val zoomed = stage.look(PrintView(), 4f)
        listOf(Offset(9000f, 9000f), Offset(-9000f, -9000f)).forEach { push ->
            val bounds = stage.bounds(stage.look(zoomed, 4f, moved = push))
            assertTrue("$bounds", bounds.left <= 0.5f && bounds.right >= room.width - 0.5f)
            assertTrue("$bounds", bounds.top <= 0.5f && bounds.bottom >= room.height - 0.5f)
        }
    }

    @Test
    fun zoomingAllTheWayOutPutsThePictureBack() {
        val away = stage.look(stage.look(PrintView(), 3f, about = Offset.Zero), 1f, about = room.let { Offset(it.width, 0f) })
        assertEquals(stage.bounds(PrintView()).left, stage.bounds(away).left, 0.5f)
        assertEquals(stage.bounds(PrintView()).top, stage.bounds(away).top, 0.5f)
    }

    @Test
    fun aPulledPictureMovesByAsMuchAsTheFinger() {
        val rest = stage.bounds(PrintView())
        val pulled = stage.bounds(PrintView(), pulled = 320f, scale = computeViewerPullScale(0.5f))
        assertEquals(320f, pulled.center.y - rest.center.y, 0.01f)
        assertEquals(rest.width * 0.91f, pulled.width, 0.01f)
    }

    @Test
    fun theViewersWordsAreGoneBeforeTheWallShowsThrough() {
        (0..100).map { it / 100f }.forEach { progress ->
            assertTrue(
                "Two top bars at $progress",
                computeViewerChromeAlpha(progress) < 0.01f || computeViewerBackdropAlpha(progress) > 0.99f,
            )
        }
    }
}
