package app.shizuku.gallery.ui.gallery

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** A row of the wall: [count] pictures from [start] on, all [height] tall. */
internal data class WallRow(val start: Int, val count: Int, val height: Float)

/**
 * Rows as a photo book lays them: whole pictures in reading order, each row exactly as wide as the wall. A row is closed
 * at whichever height is nearer [target], with the picture that would make it too short or without it. A short last
 * row keeps the height it would fill the wall at, unless that is far taller than [target]: then it stays at [target]
 * and leaves the rest of the line empty.
 */
internal fun justifyRows(ratios: List<Float>, wall: Float, target: Float, gap: Float): List<WallRow> {
    val rows = mutableListOf<WallRow>()
    fun filled(count: Int, sum: Float) = (wall - gap * (count - 1)) / sum
    fun off(height: Float) = kotlin.math.abs(kotlin.math.ln(height / target))
    var start = 0
    var sum = 0f
    var index = 0
    while (index < ratios.size) {
        val count = index - start + 1
        val before = if (count > 1) filled(count - 1, sum) else Float.POSITIVE_INFINITY
        sum += ratios[index]
        val height = filled(count, sum)
        if (height <= target) {
            if (count > 1 && off(before) < off(height)) {
                rows += WallRow(start, count - 1, before)
                start = index
                sum = ratios[index]
            } else {
                rows += WallRow(start, count, height)
                start = index + 1
                sum = 0f
            }
        }
        index++
    }
    if (start < ratios.size) {
        val height = filled(ratios.size - start, sum)
        rows += WallRow(start, ratios.size - start, if (height <= target * 1.8f) height else target)
    }
    return rows
}

/** The pictures of one day, in the wall's order. */
internal data class WallDay(val date: LocalDate, val start: Int, val count: Int)

/** Consecutive pictures taken in on the same local day share a heading. */
internal fun wallDays(createdAt: List<Long>, zone: ZoneId = ZoneId.systemDefault()): List<WallDay> {
    val days = mutableListOf<WallDay>()
    createdAt.forEachIndexed { index, at ->
        val date = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
        val last = days.lastOrNull()
        if (last != null && last.date == date) {
            days[days.lastIndex] = last.copy(count = last.count + 1)
        } else {
            days += WallDay(date, index, 1)
        }
    }
    return days
}
