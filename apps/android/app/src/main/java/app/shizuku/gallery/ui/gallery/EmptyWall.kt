package app.shizuku.gallery.ui.gallery

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.components.ActionButton
import app.shizuku.gallery.ui.components.BlankPrint
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens

/**
 * The wall with nothing on it. The notice stands a little above the middle of what is left between the
 * opening and the dock, and moves up with the keyboard. It scrolls so that pull-to-refresh keeps working.
 */
@Composable
internal fun EmptyWall(opening: @Composable () -> Unit, notice: @Composable () -> Unit) {
    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .navigationBarsPadding()
            .imePadding(),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .heightIn(min = maxHeight)
                .padding(start = ShizukuTokens.WallGap, end = ShizukuTokens.WallGap, bottom = 80.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            opening()
            Spacer(modifier = Modifier.weight(0.44f))
            notice()
            Spacer(modifier = Modifier.weight(0.56f))
        }
    }
}

@Composable
internal fun WallNoticeContent(
    notice: WallNotice,
    onOpenSettings: () -> Unit,
    onRetry: () -> Unit,
    onQuickAddClick: () -> Unit,
    onCloseSearch: () -> Unit,
) {
    when (notice) {
        WallNotice.Unconnected -> NoticeLayout(
            icon = ShizukuIcons.Settings,
            title = "连接你的图库",
            hint = "填写服务端地址与 Token",
            action = "填写服务端",
            primary = true,
            onAction = onOpenSettings,
        )

        is WallNotice.Failed -> NoticeLayout(
            icon = ShizukuIcons.Retry,
            title = notice.message,
            action = "重试",
            onAction = onRetry,
        )

        is WallNotice.NoMatch -> NoticeLayout(
            icon = ShizukuIcons.Search,
            title = "没有找到「${notice.query}」",
            action = "清空搜索",
            onAction = onCloseSearch,
        )

        WallNotice.EmptyCollection -> NoticeLayout(
            icon = ShizukuIcons.Picture,
            title = "这个合集还没有图片",
            action = "选择图片",
            onAction = onQuickAddClick,
        )

        WallNotice.EmptyGallery -> NoticeLayout(
            icon = ShizukuIcons.Picture,
            title = "还没有图片",
            action = "选择图片",
            onAction = onQuickAddClick,
        )
    }
}

@Composable
private fun NoticeLayout(
    icon: ImageVector,
    title: String,
    action: String,
    onAction: () -> Unit,
    hint: String? = null,
    primary: Boolean = false,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = ShizukuTokens.Space32, vertical = ShizukuTokens.Space24),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        BlankPrint(icon = icon)
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            textAlign = TextAlign.Center,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = ShizukuTokens.Space20),
        )
        if (hint != null) {
            Text(
                text = hint,
                style = MaterialTheme.typography.bodyMedium,
                color = ShizukuColors.InkTertiary,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = ShizukuTokens.Space4),
            )
        }
        ActionButton(
            label = action,
            primary = primary,
            onClick = onAction,
            modifier = Modifier
                .padding(top = ShizukuTokens.Space24)
                .widthIn(min = 144.dp),
        )
    }
}
