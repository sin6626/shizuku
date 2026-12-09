package app.shizuku.gallery.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import app.shizuku.gallery.ui.theme.ShizukuTokens

/** One question, two answers. Putting the sheet away without answering changes nothing. */
@Composable
fun ChoiceSheet(
    title: String,
    primary: String,
    onPrimary: () -> Unit,
    onClosed: () -> Unit,
    secondary: String = "取消",
    onSecondary: () -> Unit = {},
    danger: Boolean = false,
) {
    var answer by remember { mutableStateOf<(() -> Unit)?>(null) }
    ShizukuBottomSheet(
        onDismiss = {
            onClosed()
            answer?.invoke()
        },
        header = {
            Text(
                text = title,
                style = MaterialTheme.typography.titleLarge,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = ShizukuTokens.Space20, vertical = ShizukuTokens.Space8),
            )
        },
        body = { requestDismiss ->
            Row(
                modifier = Modifier.padding(horizontal = ShizukuTokens.Space20, vertical = ShizukuTokens.Space16),
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
            ) {
                ActionButton(
                    label = secondary,
                    primary = false,
                    onClick = {
                        answer = onSecondary
                        requestDismiss()
                    },
                    modifier = Modifier.weight(1f),
                )
                ActionButton(
                    label = primary,
                    danger = danger,
                    onClick = {
                        answer = onPrimary
                        requestDismiss()
                    },
                    modifier = Modifier.weight(1f),
                )
            }
        },
    )
}
