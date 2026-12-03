package app.shizuku.gallery.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.queue.PendingUploadEntity
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.ui.components.ShizukuBottomSheet
import app.shizuku.gallery.ui.gallery.ConnectionTestState
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens

@Composable
fun ShizukuSettingsScreen(
    config: ShizukuConfig,
    connectionTest: ConnectionTestState,
    onBack: () -> Unit,
    onTestConnection: (serverBaseUrl: String, apiToken: String) -> Unit,
    onSave: (serverBaseUrl: String, apiToken: String) -> Unit,
    onClearForwardCache: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var serverUrlDraft by rememberSaveable(config.serverBaseUrl) { mutableStateOf(config.serverBaseUrl) }
    var apiTokenDraft by rememberSaveable(config.apiToken) { mutableStateOf(config.apiToken) }
    var showToken by rememberSaveable { mutableStateOf(false) }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(ShizukuColors.Background)
            .statusBarsPadding()
            .imePadding()
            .navigationBarsPadding(),
    ) {
        // Minimal 56dp pure white top bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp)
                .padding(horizontal = ShizukuTokens.ScreenHorizontalPadding),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(ShizukuTokens.ShapeControl)
                    .background(ShizukuColors.SurfaceSubtle)
                    .clickable(role = Role.Button, onClick = onBack),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = ShizukuIcons.ArrowLeft,
                    contentDescription = "返回",
                    tint = ShizukuColors.TextPrimary,
                    modifier = Modifier.size(ShizukuTokens.IconBoxSize),
                )
            }
            Text(
                text = "服务端设置",
                style = MaterialTheme.typography.titleLarge,
                color = ShizukuColors.TextPrimary,
            )
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = ShizukuTokens.Space24, vertical = ShizukuTokens.Space20),
            verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space20),
        ) {
            SettingsField(
                label = "服务端地址",
                value = serverUrlDraft,
                onValueChange = { serverUrlDraft = it },
                placeholder = "https://gallery.example.com",
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Uri,
                    autoCorrectEnabled = false,
                    imeAction = ImeAction.Next,
                ),
            )

            SettingsField(
                label = "API Token",
                value = apiTokenDraft,
                onValueChange = { apiTokenDraft = it },
                placeholder = "shz_...",
                isSecret = !showToken,
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Password,
                    autoCorrectEnabled = false,
                    imeAction = ImeAction.Done,
                ),
                trailingContent = {
                    Icon(
                        imageVector = if (showToken) ShizukuIcons.EyeOff else ShizukuIcons.Eye,
                        contentDescription = if (showToken) "隐藏 Token" else "显示 Token",
                        tint = ShizukuColors.TextSecondary,
                        modifier = Modifier
                            .size(20.dp)
                            .clickable(onClick = { showToken = !showToken }),
                    )
                },
            )

            when (connectionTest) {
                ConnectionTestState.Idle -> Unit
                ConnectionTestState.Testing -> {
                    SettingsStatusBanner(
                        text = "正在校验连接…",
                        bgColor = ShizukuColors.SurfaceSubtle,
                        textColor = ShizukuColors.TextSecondary,
                    )
                }

                is ConnectionTestState.Success -> {
                    SettingsStatusBanner(
                        text = connectionTest.message,
                        bgColor = ShizukuColors.Success.copy(alpha = 0.1f),
                        textColor = ShizukuColors.Success,
                    )
                }

                is ConnectionTestState.Failure -> {
                    SettingsStatusBanner(
                        text = connectionTest.message,
                        bgColor = ShizukuColors.Danger.copy(alpha = 0.1f),
                        textColor = ShizukuColors.Danger,
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
            ) {
                val testing = connectionTest is ConnectionTestState.Testing
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(48.dp)
                        .clip(ShizukuTokens.ShapePanel)
                        .background(ShizukuColors.PrimarySoft)
                        .clickable(
                            enabled = !testing,
                            role = Role.Button,
                            onClick = { onTestConnection(serverUrlDraft, apiTokenDraft) },
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = if (testing) "测试中…" else "测试连接",
                        style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                        color = ShizukuColors.Primary,
                    )
                }

                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(48.dp)
                        .clip(ShizukuTokens.ShapePanel)
                        .background(ShizukuColors.Primary)
                        .clickable(
                            enabled = !testing,
                            role = Role.Button,
                            onClick = { onSave(serverUrlDraft, apiTokenDraft) },
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "保存配置",
                        style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                        color = ShizukuColors.OnPrimary,
                    )
                }
            }

            Spacer(modifier = Modifier.height(ShizukuTokens.Space12))

            // Lightweight local cache cleanup row
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(ShizukuTokens.ShapeTile)
                    .background(ShizukuColors.SurfaceSubtle)
                    .clickable(role = Role.Button, onClick = onClearForwardCache)
                    .padding(horizontal = ShizukuTokens.Space16, vertical = ShizukuTokens.Space16),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = "清理转发临时缓存",
                    style = MaterialTheme.typography.bodyMedium,
                    color = ShizukuColors.TextPrimary,
                )
                Text(
                    text = "立即清理",
                    style = MaterialTheme.typography.labelLarge,
                    color = ShizukuColors.Primary,
                )
            }
        }
    }
}

@Composable
private fun SettingsField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    keyboardOptions: KeyboardOptions,
    isSecret: Boolean = false,
    trailingContent: (@Composable () -> Unit)? = null,
) {
    Column(verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8)) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = ShizukuColors.TextSecondary,
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(ShizukuColors.SurfaceSubtle)
                .padding(horizontal = ShizukuTokens.Space16),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
        ) {
            Box(modifier = Modifier.weight(1f)) {
                if (value.isEmpty()) {
                    Text(
                        text = placeholder,
                        style = MaterialTheme.typography.bodyMedium,
                        color = ShizukuColors.TextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    singleLine = true,
                    keyboardOptions = keyboardOptions,
                    visualTransformation = if (isSecret) PasswordVisualTransformation() else VisualTransformation.None,
                    textStyle = MaterialTheme.typography.bodyMedium.copy(color = ShizukuColors.TextPrimary),
                    cursorBrush = SolidColor(ShizukuColors.Primary),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            trailingContent?.invoke()
        }
    }
}

@Composable
private fun SettingsStatusBanner(
    text: String,
    bgColor: Color,
    textColor: Color,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(ShizukuTokens.ShapeControl)
            .background(bgColor)
            .padding(horizontal = ShizukuTokens.Space16, vertical = ShizukuTokens.Space12),
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.bodyMedium,
            color = textColor,
        )
    }
}

@Composable
fun UploadQueueSheet(
    items: List<PendingUploadEntity>,
    reducedMotion: Boolean,
    onDismiss: () -> Unit,
    onRetryItem: (String) -> Unit,
    onRetryAllFailed: () -> Unit,
    onRemoveItem: (String) -> Unit,
) {
    val failedCount = items.count { it.status == UploadQueueStatus.FAILED }
    ShizukuBottomSheet(
        reducedMotion = reducedMotion,
        onDismiss = onDismiss,
        headerContent = {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = "上传队列",
                    style = MaterialTheme.typography.titleLarge,
                    color = ShizukuColors.TextPrimary,
                )
                if (failedCount > 0) {
                    Box(
                        modifier = Modifier
                            .height(34.dp)
                            .clip(ShizukuTokens.ShapePill)
                            .background(ShizukuColors.PrimarySoft)
                            .clickable(role = Role.Button, onClick = onRetryAllFailed)
                            .padding(horizontal = ShizukuTokens.Space12),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "全部重试",
                            style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp),
                            color = ShizukuColors.Primary,
                        )
                    }
                }
            }
        },
        bodyContent = {
            Spacer(modifier = Modifier.height(ShizukuTokens.Space16))

            if (items.isEmpty()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = ShizukuTokens.Space32),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "全部图片已同步完成",
                        style = MaterialTheme.typography.bodyMedium,
                        color = ShizukuColors.TextSecondary,
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
                ) {
                    items(items, key = { it.id }) { item ->
                        UploadQueueRow(
                            item = item,
                            onRetry = { onRetryItem(item.id) },
                            onRemove = { onRemoveItem(item.id) },
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(ShizukuTokens.Space24))
        },
    )
}

@Composable
private fun UploadQueueRow(
    item: PendingUploadEntity,
    onRetry: () -> Unit,
    onRemove: () -> Unit,
) {
    val isFailed = item.status == UploadQueueStatus.FAILED
    val statusText = when (item.status) {
        UploadQueueStatus.UPLOADING -> "上传中…"
        UploadQueueStatus.PENDING -> "等待同步"
        UploadQueueStatus.FAILED -> item.lastErrorMessage?.takeIf { it.isNotBlank() } ?: "上传失败"
        else -> "已完成"
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(ShizukuTokens.ShapeTile)
            .background(ShizukuColors.SurfaceSubtle)
            .padding(horizontal = ShizukuTokens.Space16, vertical = ShizukuTokens.Space12),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
    ) {
        Box(
            modifier = Modifier
                .size(8.dp)
                .clip(CircleShape)
                .background(if (isFailed) ShizukuColors.Danger else ShizukuColors.Primary),
        )
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text = item.title?.takeIf { it.isNotBlank() } ?: item.mimeType ?: "待上传图片",
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                color = ShizukuColors.TextPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = statusText,
                style = MaterialTheme.typography.labelMedium,
                color = if (isFailed) ShizukuColors.Danger else ShizukuColors.TextSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (isFailed) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(ShizukuColors.PrimarySoft)
                    .clickable(role = Role.Button, onClick = onRetry),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = ShizukuIcons.Refresh,
                    contentDescription = "重试",
                    tint = ShizukuColors.Primary,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
        Box(
            modifier = Modifier
                .size(36.dp)
                .clip(CircleShape)
                .background(ShizukuColors.Surface)
                .clickable(role = Role.Button, onClick = onRemove),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = ShizukuIcons.Close,
                contentDescription = "移除",
                tint = ShizukuColors.TextSecondary,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BatchCollectionPickerSheet(
    collections: List<AdminCollectionDto>,
    selectedMediaCount: Int,
    collectionsError: String?,
    isLoading: Boolean,
    reducedMotion: Boolean,
    onRetryCollections: () -> Unit,
    onDismiss: () -> Unit,
    onConfirm: (List<String>) -> Unit,
) {
    var pickedIdsList by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val pickedIds = pickedIdsList.toSet()

    ShizukuBottomSheet(
        reducedMotion = reducedMotion,
        onDismiss = onDismiss,
        headerContent = {
            Text(
                text = "将 $selectedMediaCount 张图片归入合集",
                style = MaterialTheme.typography.titleLarge,
                color = ShizukuColors.TextPrimary,
            )
        },
        bodyContent = {
            Spacer(modifier = Modifier.height(ShizukuTokens.Space16))

            when {
                collectionsError != null && collections.isEmpty() -> {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space12),
                    ) {
                        SettingsStatusBanner(
                            text = collectionsError,
                            bgColor = ShizukuColors.Danger.copy(alpha = 0.1f),
                            textColor = ShizukuColors.Danger,
                        )
                        Box(
                            modifier = Modifier
                                .height(40.dp)
                                .clip(ShizukuTokens.ShapePill)
                                .background(ShizukuColors.PrimarySoft)
                                .clickable(role = Role.Button, onClick = onRetryCollections)
                                .padding(horizontal = ShizukuTokens.Space16),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = "重新加载合集",
                                style = MaterialTheme.typography.labelLarge,
                                color = ShizukuColors.Primary,
                            )
                        }
                    }
                }

                isLoading && collections.isEmpty() -> {
                    Text(
                        text = "正在加载合集…",
                        style = MaterialTheme.typography.bodyMedium,
                        color = ShizukuColors.TextSecondary,
                    )
                }

                collections.isEmpty() -> {
                    Text(
                        text = "暂无可选合集",
                        style = MaterialTheme.typography.bodyMedium,
                        color = ShizukuColors.TextSecondary,
                    )
                }

                else -> {
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                        verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                    ) {
                        collections.forEach { col ->
                            val selected = col.id in pickedIds
                            Box(
                                modifier = Modifier
                                    .height(38.dp)
                                    .clip(ShizukuTokens.ShapePill)
                                    .background(if (selected) ShizukuColors.Primary else ShizukuColors.SurfaceSubtle)
                                    .clickable {
                                        pickedIdsList = if (selected) {
                                            pickedIdsList - col.id
                                        } else {
                                            pickedIdsList + col.id
                                        }
                                    }
                                    .padding(horizontal = ShizukuTokens.Space16),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    text = col.name,
                                    style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp),
                                    color = if (selected) ShizukuColors.OnPrimary else ShizukuColors.TextPrimary,
                                )
                            }
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(ShizukuTokens.Space24))

            val canConfirm = pickedIds.isNotEmpty()
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .clip(ShizukuTokens.ShapePanel)
                    .background(if (canConfirm) ShizukuColors.Primary else ShizukuColors.Primary.copy(alpha = 0.4f))
                    .clickable(
                        enabled = canConfirm,
                        role = Role.Button,
                        onClick = { onConfirm(pickedIdsList) },
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "确认归集",
                    style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                    color = ShizukuColors.OnPrimary,
                )
            }

            Spacer(modifier = Modifier.height(ShizukuTokens.Space24))
        },
    )
}
