package app.shizuku.gallery.ui.components

import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.mandatorySystemGestures
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.unit.dp

/** Some phones draw the gesture bar over the app and report a navigation bar of 0, so there is a floor of 24dp. */
internal val bottomSafeInsets: WindowInsets
    @Composable get() = WindowInsets.navigationBars
        .union(WindowInsets.mandatorySystemGestures.only(WindowInsetsSides.Bottom))
        .union(WindowInsets(bottom = 24.dp))

/** Keeps anything that can be tapped clear of the system gesture bar. */
fun Modifier.bottomSafePadding(): Modifier = composed { windowInsetsPadding(bottomSafeInsets) }
