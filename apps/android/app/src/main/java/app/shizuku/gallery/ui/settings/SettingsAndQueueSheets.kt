package app.shizuku.gallery.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.BuildConfig
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.config.ThemeMode
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.ocr.ocrReasonText
import app.shizuku.gallery.core.queue.PendingUploadEntity
import app.shizuku.gallery.core.queue.UploadQueueStatus
import app.shizuku.gallery.core.update.UpdateState
import app.shizuku.gallery.ui.components.ActionButton
import app.shizuku.gallery.ui.components.BlankPrint
import app.shizuku.gallery.ui.components.IconAction
import app.shizuku.gallery.ui.components.LineField
import app.shizuku.gallery.ui.components.NameChip
import app.shizuku.gallery.ui.components.NewCollectionChip
import app.shizuku.gallery.ui.components.RisingPicture
import app.shizuku.gallery.ui.components.ShizukuBottomSheet
import app.shizuku.gallery.ui.components.TextAction
import app.shizuku.gallery.ui.components.ThemeModeSegmentedControl
import app.shizuku.gallery.ui.components.bottomSafePadding
import app.shizuku.gallery.ui.gallery.ConnectionTestState
import app.shizuku.gallery.ui.gallery.shortStatus
import app.shizuku.gallery.ui.gallery.uploadLevel
import app.shizuku.gallery.ui.share.formatByteSize
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.theme.ShizukuTokens
import app.shizuku.gallery.ui.theme.pressOnRow

@Composable
fun ShizukuSettingsScreen(
    config: ShizukuConfig,
    connectionTest: ConnectionTestState,
    queueSize: Int,
    forwardCacheBytes: Long,
    onBack: () -> Unit,
    onTestConnection: (serverBaseUrl: String, apiToken: String) -> Unit,
    onSave: (serverBaseUrl: String, apiToken: String) -> Unit,
    onClearForwardCache: () -> Unit,
    onOpenQueueSheet: () -> Unit,
    onOpenTrash: () -> Unit,
    modifier: Modifier = Modifier,
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    onSelectThemeMode: (ThemeMode) -> Unit = {},
    update: UpdateState = UpdateState(),
    onProceedUpdate: () -> Unit = {},
) {
    val colors = ShizukuTheme.colors
    var serverUrl by rememberSaveable(config.serverBaseUrl) { mutableStateOf(config.serverBaseUrl) }
    var apiToken by rememberSaveable(config.apiToken) { mutableStateOf(config.apiToken) }
    var showToken by rememberSaveable { mutableStateOf(false) }
    val testing = connectionTest is ConnectionTestState.Testing

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.wall)
            .statusBarsPadding()
            .bottomSafePadding()
            .imePadding(),
    ) {
        IconAction(
            icon = ShizukuIcons.ArrowLeft,
            label = "返回",
            onClick = onBack,
            modifier = Modifier.padding(ShizukuTokens.Space4),
        )

        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = ShizukuTokens.Space20),
        ) {
            Text(
                text = "服务端",
                style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.padding(top = ShizukuTokens.Space16, bottom = ShizukuTokens.Space12),
            )
            LineField(
                label = "地址",
                value = serverUrl,
                onValueChange = { serverUrl = it },
                placeholder = "https://gallery.example.com",
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Uri,
                    autoCorrectEnabled = false,
                    imeAction = ImeAction.Next,
                ),
            )
            LineField(
                label = "Token",
                value = apiToken,
                onValueChange = { apiToken = it },
                placeholder = "shz_…",
                secret = !showToken,
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Password,
                    autoCorrectEnabled = false,
                    imeAction = ImeAction.Done,
                ),
                trailing = {
                    IconAction(
                        icon = if (showToken) ShizukuIcons.EyeOff else ShizukuIcons.Eye,
                        label = if (showToken) "隐藏 Token" else "显示 Token",
                        onClick = { showToken = !showToken },
                        modifier = Modifier.offset(x = ShizukuTokens.Space12),
                    )
                },
            )

            ConnectionStatus(connectionTest)

            Row(
                modifier = Modifier.padding(top = ShizukuTokens.Space12),
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
            ) {
                ActionButton(
                    label = "测试连接",
                    primary = false,
                    enabled = !testing,
                    onClick = { onTestConnection(serverUrl, apiToken) },
                    modifier = Modifier.weight(1f),
                )
                ActionButton(
                    label = "保存",
                    enabled = !testing,
                    onClick = { onSave(serverUrl, apiToken) },
                    modifier = Modifier.weight(1f),
                )
            }

            Column(modifier = Modifier.padding(top = ShizukuTokens.Space24)) {
                Text(
                    text = "外观",
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(bottom = ShizukuTokens.Space12),
                )
                ThemeModeSegmentedControl(
                    selected = themeMode,
                    onSelect = onSelectThemeMode,
                )
            }

            Column(modifier = Modifier.padding(top = ShizukuTokens.Space24, bottom = ShizukuTokens.Space24)) {
                SettingRow(
                    label = "上传队列",
                    value = if (queueSize == 0) "" else "$queueSize 张在路上",
                    onClick = onOpenQueueSheet,
                )
                SettingRow(label = "回收站", onClick = onOpenTrash)
                SettingRow(label = "转发缓存", value = formatByteSize(forwardCacheBytes)) {
                    TextAction(
                        label = "清理",
                        enabled = forwardCacheBytes > 0L,
                        onClick = onClearForwardCache,
                        modifier = Modifier.offset(x = ShizukuTokens.Space12),
                    )
                }
                SettingRow(
                    label = "版本",
                    value = listOfNotNull(BuildConfig.VERSION_NAME, update.release?.version).joinToString(" → "),
                ) {
                    TextAction(
                        label = update.action,
                        enabled = !update.busy,
                        onClick = onProceedUpdate,
                        modifier = Modifier.offset(x = ShizukuTokens.Space12),
                    )
                }
            }
        }
    }
}

/** Always there and always as tall, so the buttons below stay under the finger. */
@Composable
private fun ConnectionStatus(test: ConnectionTestState) {
    val colors = ShizukuTheme.colors
    val (text, color) = when (test) {
        ConnectionTestState.Idle -> "" to colors.inkTertiary
        ConnectionTestState.Testing -> "正在连接…" to colors.inkTertiary
        is ConnectionTestState.Success -> test.message to colors.accentInk
        is ConnectionTestState.Failure -> test.message to colors.danger
    }
    Row(
        modifier = Modifier
            .padding(top = ShizukuTokens.Space12)
            .heightIn(min = 24.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (test is ConnectionTestState.Success) {
            Icon(
                imageVector = ShizukuIcons.Check,
                contentDescription = null,
                tint = color,
                // The tick, not its box, stands under the labels.
                modifier = Modifier
                    .offset(x = (-4).dp)
                    .size(20.dp),
            )
        }
        Text(
            text = text,
            style = MaterialTheme.typography.bodyMedium,
            color = color,
            // Pulled in with the tick, so the word sits one small step after the glyph, not after its empty box.
            modifier = if (test is ConnectionTestState.Success) Modifier.offset(x = (-3).dp) else Modifier,
        )
    }
}

/** A line of the page: what it is, how it stands, and what can be done about it. */
@Composable
private fun SettingRow(
    label: String,
    value: String = "",
    onClick: (() -> Unit)? = null,
    action: (@Composable () -> Unit)? = null,
) {
    val colors = ShizukuTheme.colors
    Row(
        modifier = Modifier
            .then(
                if (onClick == null) {
                    Modifier
                } else {
                    Modifier.clickable(
                        interactionSource = null,
                        // Out past the words on both sides, or they would stand right on its edge.
                        indication = pressOnRow(ShizukuTokens.ShapeControl, bleed = ShizukuTokens.Space12),
                        role = Role.Button,
                        onClick = onClick,
                    )
                },
            )
            .fillMaxWidth()
            .heightIn(min = 52.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodyLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Text(
            text = value,
            style = MaterialTheme.typography.labelLarge,
            color = colors.inkTertiary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (onClick != null) {
            Icon(
                imageVector = ShizukuIcons.Right,
                contentDescription = null,
                tint = colors.inkTertiary,
                modifier = Modifier.offset(x = ShizukuTokens.Space8),
            )
        }
        action?.invoke()
    }
}

@Composable
private fun StatusText(text: String, color: Color) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodyMedium,
        color = color,
        modifier = Modifier.padding(top = ShizukuTokens.Space12),
    )
}

@Composable
private fun SheetTitle(text: String, action: (@Composable () -> Unit)? = null) {
    Row(
        modifier = Modifier
            .height(ShizukuTokens.TouchTarget)
            .padding(start = ShizukuTokens.Space20, end = ShizukuTokens.Space8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.titleLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        action?.invoke()
    }
}

@Composable
fun UploadQueueSheet(
    items: List<PendingUploadEntity>,
    previewBitmaps: Map<String, ImageBitmap>,
    onDismiss: () -> Unit,
    onRetryItem: (String) -> Unit,
    onRetryAllFailed: () -> Unit,
    onRemoveItem: (String) -> Unit,
) {
    ShizukuBottomSheet(
        onDismiss = onDismiss,
        header = {
            SheetTitle(text = if (items.isEmpty()) "上传队列" else "还有 ${items.size} 张在路上") {
                if (items.any { it.status == UploadQueueStatus.FAILED }) {
                    TextAction(label = "全部重试", onClick = onRetryAllFailed)
                }
            }
        },
        body = {
            if (items.isEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = ShizukuTokens.Space16, bottom = 40.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space16),
                ) {
                    BlankPrint(icon = ShizukuIcons.Check)
                    Text(text = "所有图片都已收好", style = MaterialTheme.typography.titleMedium)
                }
            } else {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f, fill = false)
                        .padding(vertical = ShizukuTokens.Space12),
                ) {
                    items(items, key = { it.id }) { item ->
                        UploadQueueRow(
                            item = item,
                            previewBitmap = previewBitmaps[item.id],
                            onRetry = { onRetryItem(item.id) },
                            onRemove = { onRemoveItem(item.id) },
                        )
                    }
                }
            }
        },
    )
}

@Composable
private fun UploadQueueRow(
    item: PendingUploadEntity,
    previewBitmap: ImageBitmap?,
    onRetry: () -> Unit,
    onRemove: () -> Unit,
) {
    val colors = ShizukuTheme.colors
    val failed = item.status == UploadQueueStatus.FAILED
    Row(
        modifier = Modifier.padding(start = ShizukuTokens.Space20, end = ShizukuTokens.Space8, bottom = ShizukuTokens.Space8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(56.dp)
                .clip(ShizukuTokens.ShapePrint)
                .background(colors.ice)
                .border(1.dp, colors.printEdge, ShizukuTokens.ShapePrint),
        ) {
            RisingPicture(
                model = item.localUri,
                previewBitmap = previewBitmap,
                level = item.uploadLevel,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
        Column(
            modifier = Modifier
                .weight(1f)
                .padding(horizontal = ShizukuTokens.Space12),
        ) {
            Text(
                text = item.shortStatus,
                style = MaterialTheme.typography.titleMedium,
                color = if (failed) colors.danger else colors.ink,
            )
            val detail = item.lastErrorMessage?.takeIf { failed && it.isNotBlank() }
                ?: item.ocrReason?.let(::ocrReasonText)
                ?: item.title
            if (!detail.isNullOrBlank()) {
                Text(
                    text = detail,
                    style = MaterialTheme.typography.labelMedium,
                    color = colors.inkTertiary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (failed) {
            IconAction(icon = ShizukuIcons.Retry, label = "重试", tint = colors.accentInk, onClick = onRetry)
        }
        IconAction(icon = ShizukuIcons.Close, label = "移除", onClick = onRemove)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BatchCollectionPickerSheet(
    collections: List<AdminCollectionDto>,
    selectedMediaCount: Int,
    collectionsError: String?,
    isLoading: Boolean,
    onRetryCollections: () -> Unit,
    onDismiss: () -> Unit,
    onConfirm: (List<String>) -> Unit,
    onCreateCollection: (name: String, onCreated: (AdminCollectionDto) -> Unit) -> Unit,
) {
    val colors = ShizukuTheme.colors
    var pickedIds by rememberSaveable { mutableStateOf(emptyList<String>()) }

    ShizukuBottomSheet(
        onDismiss = onDismiss,
        header = { SheetTitle("$selectedMediaCount 张图片归入") },
        body = {
            Column(
                modifier = Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = ShizukuTokens.Space20, vertical = ShizukuTokens.Space12),
            ) {
                when {
                    collections.isEmpty() && collectionsError != null -> {
                        StatusText(collectionsError, colors.danger)
                        ActionButton(
                            label = "重试",
                            primary = false,
                            onClick = onRetryCollections,
                            modifier = Modifier.padding(top = ShizukuTokens.Space16),
                        )
                    }

                    collections.isEmpty() && isLoading -> StatusText("正在加载合集…", colors.inkTertiary)

                    else -> FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                        verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                    ) {
                        collections.forEach { collection ->
                            val picked = collection.id in pickedIds
                            NameChip(
                                name = collection.name,
                                selected = picked,
                                onClick = {
                                    pickedIds = if (picked) pickedIds - collection.id else pickedIds + collection.id
                                },
                            )
                        }
                        NewCollectionChip(
                            onCreate = { name ->
                                onCreateCollection(name) { created -> pickedIds = (pickedIds + created.id).distinct() }
                            },
                        )
                    }
                }
            }
            ActionButton(
                label = "归入合集",
                enabled = pickedIds.isNotEmpty(),
                onClick = { onConfirm(pickedIds) },
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = ShizukuTokens.Space20, vertical = ShizukuTokens.Space16),
            )
        },
    )
}
