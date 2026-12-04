package app.shizuku.gallery.ui.gallery

/** A picture's size on the wall, in whatever unit the wall was measured in. */
internal data class Hung(val width: Float, val height: Float)

/**
 * Two to a row, in reading order. A row shares the width by proportion, so both pictures are whole and equally tall.
 * A last odd one stands on the left at half the width, instead of in whichever column happens to be shorter.
 */
internal fun hangPictures(ratios: List<Float>, wall: Float, gap: Float): List<Hung> =
    ratios.chunked(2).flatMap { row ->
        val height = (wall - gap) / (row[0] + (row.getOrNull(1) ?: row[0]))
        row.map { ratio -> Hung(width = ratio * height, height = height) }
    }
