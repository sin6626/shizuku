package app.shizuku.gallery.ui.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.theme.ShizukuDataFont
import app.shizuku.gallery.ui.theme.ShizukuTheme
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

/** A day's heading over its pictures: the date and weekday on the left, how many on the right. */
@Composable
internal fun DayHeading(day: WallDay) {
    val colors = ShizukuTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(36.dp)
            .padding(start = 6.dp, end = 6.dp, top = 12.dp)
            .semantics { heading() },
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            text = day.date.toString(),
            fontFamily = ShizukuDataFont,
            fontSize = 13.sp,
            letterSpacing = 0.02.em,
            color = colors.inkSecondary,
        )
        Text(
            text = day.date.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.SIMPLIFIED_CHINESE),
            style = MaterialTheme.typography.labelMedium,
            color = colors.inkTertiary,
        )
        Spacer(modifier = Modifier.weight(1f))
        Text(
            text = "${dropNo(day.count)} 张",
            fontFamily = ShizukuDataFont,
            fontSize = 12.sp,
            color = colors.inkTertiary,
        )
    }
}

/**
 * The foot of a wall that is all in: a hairline, "Fin.", the drop numbers from the first picture to the last with
 * their dates, and the way back to the top.
 */
@Composable
internal fun Colophon(state: GalleryUiState, onBackToTop: () -> Unit) {
    val colors = ShizukuTheme.colors
    val total = state.wallTotal ?: state.mediaItems.size
    val zone = ZoneId.systemDefault()
    val first = Instant.ofEpochMilli(state.mediaItems.last().createdAt).atZone(zone).toLocalDate()
    val last = Instant.ofEpochMilli(state.mediaItems.first().createdAt).atZone(zone).toLocalDate()
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 6.dp, end = 6.dp, top = 28.dp, bottom = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(colors.edge),
        )
        Text(
            text = "Fin.",
            style = MaterialTheme.typography.displayLarge.copy(fontSize = 26.sp, lineHeight = 32.sp),
            modifier = Modifier.padding(top = 18.dp),
        )
        Text(
            text = "№ ${dropNo(total - state.mediaItems.size + 1)} — ${dropNo(total)} · ${dateSpan(first, last)}",
            fontFamily = ShizukuDataFont,
            fontSize = 12.sp,
            color = colors.inkTertiary,
            modifier = Modifier.padding(top = 6.dp),
        )
        TextAction(label = "↑ 回到顶部", onClick = onBackToTop, modifier = Modifier.padding(top = 6.dp))
    }
}

/** Drop numbers and counts are three figures: № 007. */
internal fun dropNo(n: Int): String = n.coerceAtLeast(0).toString().padStart(3, '0')

/** One date when it is one day; the second without its year when both are in the same year. */
internal fun dateSpan(first: LocalDate, last: LocalDate): String = when {
    first == last -> "$first"
    first.year == last.year -> "$first — ${last.toString().substring(5)}"
    else -> "$first — $last"
}
