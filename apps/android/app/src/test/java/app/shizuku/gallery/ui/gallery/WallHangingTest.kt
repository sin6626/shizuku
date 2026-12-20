package app.shizuku.gallery.ui.gallery

import java.time.LocalDate
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WallHangingTest {
    private val wall = 378f
    private val gap = 6f

    @Test
    fun everyFullRowFillsTheWallWithWholePicturesOfOneHeight() {
        val ratios = listOf(0.75f, 1.5f, 1f, 1f, 0.5f, 1.33f, 0.8f, 2.4f, 1f, 0.66f)
        val rows = justifyRows(ratios, wall, target = 132f, gap = gap)
        assertEquals("Every picture is on the wall, in order", ratios.indices.toList(), rows.flatMap { r -> (r.start until r.start + r.count) })
        rows.dropLast(1).forEach { row ->
            val width = (row.start until row.start + row.count).sumOf { (ratios[it] * row.height).toDouble() } + gap * (row.count - 1)
            assertEquals(wall.toDouble(), width, 0.01)
            assertTrue("Rows stay near the target", row.height in 66f..264f)
        }
    }

    @Test
    fun aLonelyPanoramaIsNotBlownUp() {
        val rows = justifyRows(listOf(1f, 1f, 1f, 0.4f), wall, target = 132f, gap = gap)
        val last = rows.last()
        assertTrue("A short last row keeps a sensible height", last.height <= 132f * 1.8f)
    }

    @Test
    fun spansAddUpToTheWholeGridForAFullRow() {
        val ratios = listOf(0.75f, 1.5f, 1f)
        val rows = justifyRows(ratios, wall, target = 120f, gap = gap)
        val places = placesOf(rows, ratios, wall, gap, columns = 360)
        assertEquals(1, rows.size)
        assertEquals(360, places.sumOf { it.span })
        assertTrue(places.first().first && places.last().last)
        places.zip(ratios).forEach { (place, ratio) ->
            val width = place.span / 360f * wall - (if (place.first) 0f else gap / 2) - (if (place.last) 0f else gap / 2)
            assertEquals("Shown at its own proportions", ratio, width / place.height, 0.03f)
        }
    }

    @Test
    fun picturesOfOneDayShareAHeading() {
        val day = { d: Int, h: Int -> LocalDate.of(2026, 12, d).atTime(h, 0).toInstant(ZoneOffset.UTC).toEpochMilli() }
        val days = wallDays(listOf(day(20, 9), day(20, 8), day(19, 23), day(18, 1), day(18, 0)), ZoneOffset.UTC)
        assertEquals(listOf(2, 1, 2), days.map { it.count })
        assertEquals(listOf(0, 2, 3), days.map { it.start })
        assertEquals(LocalDate.of(2026, 12, 19), days[1].date)
    }

    @Test
    fun theColophonWritesItsDatesOnce() {
        val a = LocalDate.of(2026, 12, 8)
        assertEquals("2026-12-08", dateSpan(a, a))
        assertEquals("2026-12-08 — 12-20", dateSpan(a, LocalDate.of(2026, 12, 20)))
        assertEquals("2025-12-08 — 2026-01-02", dateSpan(LocalDate.of(2025, 12, 8), LocalDate.of(2026, 1, 2)))
        assertEquals("007", dropNo(7))
    }
}
