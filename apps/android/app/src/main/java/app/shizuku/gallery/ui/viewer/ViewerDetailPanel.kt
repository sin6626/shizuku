package app.shizuku.gallery.ui.viewer

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.network.AdminCollectionDto
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens

/**
 * Solid #FFFFFF bottom inspector & action panel for the full-screen viewer.
 * Preserves the exact Opus-polished 48dp actions, 0.96 pressScale, Link icon, 40dp pills,
 * 24dp section rhythm, and adds real vertical drag on the grab handle + rememberSaveable drafts.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ViewerDetailPanel(
    media: AdminMediaDto,
    collections: List<AdminCollectionDto>,
    expanded: Boolean,
    isMutating: Boolean,
    isForwarding: Boolean,
    reducedMotion: Boolean,
    onSetExpanded: (Boolean) -> Unit,
    onForwardShare: () -> Unit,
    onCopyPublicLink: () -> Unit,
    onToggleVisibility: () -> Unit,
    onSaveMetadata: (title: String, tagsDraft: String, note: String, collectionIds: List<String>) -> Unit,
    onTrash: () -> Unit,
) {
    val isPublic = media.visibility == "public"
    var titleDraft by rememberSaveable(media.id, media.title) { mutableStateOf(media.title.orEmpty()) }
    var tagsDraft by rememberSaveable(media.id, media.tags) { mutableStateOf(media.tags.joinToString(" ")) }
    var noteDraft by rememberSaveable(media.id, media.note) { mutableStateOf(media.note.orEmpty()) }
    var selectedColIdList by rememberSaveable(media.id, media.collectionIds) {
        mutableStateOf(media.collectionIds)
    }
    val selectedColIds = selectedColIdList.toSet()

    val density = LocalDensity.current
    val dragToggleThresholdPx = remember(density) { with(density) { 32.dp.toPx() } }
    var handleDragAccumulated by remember { mutableFloatStateOf(0f) }
    val handleDraggableState = rememberDraggableState { delta ->
        handleDragAccumulated += delta
    }

    val panelDuration = if (reducedMotion) ShizukuTokens.MOTION_REDUCED_MS else ShizukuTokens.MOTION_MENU_MS

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .animateContentSize(animationSpec = tween(panelDuration, easing = ShizukuTokens.ContinuityEasing)),
        shape = ShizukuTokens.ShapeSheetTop,
        color = ShizukuColors.SurfacePanel,
        border = BorderStroke(1.dp, ShizukuColors.Separator),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .imePadding()
                .navigationBarsPadding()
                .padding(horizontal = ShizukuTokens.Space24),
        ) {
            // Grab handle + title header support both tap and real vertical drag to expand/collapse
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .draggable(
                        orientation = Orientation.Vertical,
                        state = handleDraggableState,
                        onDragStarted = { handleDragAccumulated = 0f },
                        onDragStopped = { velocity ->
                            val target = resolveViewerPanelDragTarget(
                                currentlyExpanded = expanded,
                                accumulatedDragY = handleDragAccumulated,
                                velocityY = velocity,
                                thresholdPx = dragToggleThresholdPx,
                            )
                            handleDragAccumulated = 0f
                            if (target != expanded) {
                                onSetExpanded(target)
                            }
                        },
                    ),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(onClick = { onSetExpanded(!expanded) })
                        .padding(top = ShizukuTokens.Space12, bottom = ShizukuTokens.Space12),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        modifier = Modifier
                            .size(width = 36.dp, height = 4.dp)
                            .clip(ShizukuTokens.ShapePill)
                            .background(Color(0x24181818)),
                    )
                }

                // Title + technical summary + Public/Private switch pill
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
                    ) {
                        Text(
                            text = media.title?.takeIf { it.isNotBlank() } ?: "未命名图片",
                            style = MaterialTheme.typography.titleMedium,
                            color = ShizukuColors.TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = formatViewerTechMeta(media),
                            style = MaterialTheme.typography.labelMedium,
                            color = ShizukuColors.TextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }

                    Spacer(modifier = Modifier.width(ShizukuTokens.Space12))

                    val visibilityInteraction = remember { MutableInteractionSource() }
                    Row(
                        modifier = Modifier
                            .pressScale(visibilityInteraction)
                            .height(40.dp)
                            .clip(ShizukuTokens.ShapePill)
                            .background(if (isPublic) ShizukuColors.PrimarySoft else ShizukuColors.SurfaceSubtle)
                            .clickable(
                                interactionSource = visibilityInteraction,
                                indication = LocalIndication.current,
                                enabled = !isMutating,
                                role = Role.Switch,
                                onClick = onToggleVisibility,
                            )
                            .padding(start = ShizukuTokens.Space12, end = ShizukuTokens.Space16),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                    ) {
                        Icon(
                            imageVector = if (isPublic) ShizukuIcons.Globe else ShizukuIcons.Lock,
                            contentDescription = null,
                            tint = if (isPublic) ShizukuColors.Primary else ShizukuColors.TextSecondary,
                            modifier = Modifier.size(ShizukuTokens.IconBoxSize),
                        )
                        Text(
                            text = if (isPublic) "已公开" else "私密",
                            style = MaterialTheme.typography.labelLarge,
                            color = if (isPublic) ShizukuColors.Primary else ShizukuColors.TextPrimary,
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(ShizukuTokens.Space24))

            // Primary action bar: One-tap Forward + Copy Public Link (public only) + Edit/Details + Trash
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
            ) {
                val forwardInteraction = remember { MutableInteractionSource() }
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .pressScale(forwardInteraction)
                        .height(48.dp)
                        .clip(ShizukuTokens.ShapeControl)
                        .background(
                            if (isForwarding) ShizukuColors.Primary.copy(alpha = 0.6f) else ShizukuColors.Primary,
                        )
                        .clickable(
                            interactionSource = forwardInteraction,
                            indication = LocalIndication.current,
                            enabled = !isForwarding,
                            role = Role.Button,
                            onClick = onForwardShare,
                        )
                        .padding(horizontal = ShizukuTokens.Space8),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center,
                ) {
                    Icon(
                        imageVector = ShizukuIcons.Share,
                        contentDescription = null,
                        tint = ShizukuColors.OnPrimary,
                        modifier = Modifier.size(ShizukuTokens.IconBoxSize),
                    )
                    Spacer(modifier = Modifier.width(ShizukuTokens.Space8))
                    Text(
                        text = if (isForwarding) "准备中…" else "一键转发",
                        style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                        color = ShizukuColors.OnPrimary,
                    )
                }

                if (isPublic) {
                    ViewerSecondaryActionButton(
                        icon = ShizukuIcons.Link,
                        label = "复制链接",
                        onClick = onCopyPublicLink,
                    )
                }

                ViewerIconActionBox(
                    icon = if (expanded) ShizukuIcons.ChevronDown else ShizukuIcons.Edit,
                    contentDescription = if (expanded) "收起详情" else "编辑详情",
                    tint = if (expanded) ShizukuColors.Primary else ShizukuColors.TextPrimary,
                    bg = if (expanded) ShizukuColors.PrimarySoft else ShizukuColors.SurfaceSubtle,
                    onClick = { onSetExpanded(!expanded) },
                )

                ViewerIconActionBox(
                    icon = ShizukuIcons.Trash,
                    contentDescription = "移入回收站",
                    tint = ShizukuColors.Danger,
                    bg = ShizukuColors.SurfaceSubtle,
                    onClick = onTrash,
                )
            }

            if (expanded) {
                Spacer(modifier = Modifier.height(ShizukuTokens.Space24))
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space16),
                ) {
                    ViewerInputRow(
                        label = "标题",
                        value = titleDraft,
                        onValueChange = { titleDraft = it },
                        placeholder = "添加标题",
                    )
                    ViewerInputRow(
                        label = "标签",
                        value = tagsDraft,
                        onValueChange = { tagsDraft = it },
                        placeholder = "空格或逗号分隔",
                    )
                    ViewerInputRow(
                        label = "私密备注",
                        value = noteDraft,
                        onValueChange = { noteDraft = it },
                        placeholder = "仅自己可见",
                        singleLine = false,
                    )

                    if (collections.isNotEmpty()) {
                        Text(
                            text = "合集",
                            style = MaterialTheme.typography.labelMedium,
                            color = ShizukuColors.TextSecondary,
                        )
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                            verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                        ) {
                            collections.forEach { col ->
                                val selected = col.id in selectedColIds
                                Box(
                                    modifier = Modifier
                                        .height(36.dp)
                                        .clip(ShizukuTokens.ShapePill)
                                        .background(if (selected) ShizukuColors.Primary else ShizukuColors.SurfaceSubtle)
                                        .clickable {
                                            selectedColIdList = if (selected) {
                                                selectedColIdList - col.id
                                            } else {
                                                selectedColIdList + col.id
                                            }
                                        }
                                        .padding(horizontal = ShizukuTokens.Space16),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        text = col.name,
                                        style = MaterialTheme.typography.labelLarge,
                                        color = if (selected) ShizukuColors.OnPrimary else ShizukuColors.TextPrimary,
                                    )
                                }
                            }
                        }
                    }

                    // Read-only on-device OCR text block
                    val ocrDisplay = media.ocrText.trim()
                    if (ocrDisplay.isNotEmpty() || media.ocrStatus == "pending") {
                        Text(
                            text = "端侧 OCR 文字",
                            style = MaterialTheme.typography.labelMedium,
                            color = ShizukuColors.TextSecondary,
                        )
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(ShizukuTokens.ShapeControl)
                                .background(ShizukuColors.SurfaceSubtle)
                                .padding(ShizukuTokens.Space12),
                        ) {
                            Text(
                                text = ocrDisplay.ifEmpty { "待补充识别" },
                                style = MaterialTheme.typography.bodyMedium,
                                color = if (ocrDisplay.isNotEmpty()) {
                                    ShizukuColors.TextPrimary
                                } else {
                                    ShizukuColors.TextSecondary
                                },
                                maxLines = 4,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }

                    val saveInteraction = remember { MutableInteractionSource() }
                    Box(
                        modifier = Modifier
                            .pressScale(saveInteraction)
                            .fillMaxWidth()
                            .height(48.dp)
                            .clip(ShizukuTokens.ShapeControl)
                            .background(if (isMutating) ShizukuColors.Primary.copy(alpha = 0.5f) else ShizukuColors.Primary)
                            .clickable(
                                interactionSource = saveInteraction,
                                indication = LocalIndication.current,
                                enabled = !isMutating,
                                role = Role.Button,
                                onClick = {
                                    onSaveMetadata(titleDraft, tagsDraft, noteDraft, selectedColIdList)
                                },
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = if (isMutating) "保存中…" else "保存修改",
                            style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                            color = ShizukuColors.OnPrimary,
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(ShizukuTokens.Space24))
        }
    }
}

/** Shared press feedback for every viewer action: a quick 0.96 dip on the continuity curve. */
@Composable
private fun Modifier.pressScale(interactionSource: InteractionSource): Modifier {
    val pressed by interactionSource.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed) 0.96f else 1f,
        animationSpec = tween(durationMillis = 120, easing = ShizukuTokens.ContinuityEasing),
        label = "viewerPressScale",
    )
    return graphicsLayer {
        scaleX = scale
        scaleY = scale
    }
}

@Composable
private fun ViewerSecondaryActionButton(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    onClick: () -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    Row(
        modifier = Modifier
            .pressScale(interaction)
            .height(48.dp)
            .clip(ShizukuTokens.ShapeControl)
            .background(ShizukuColors.SurfaceSubtle)
            .clickable(
                interactionSource = interaction,
                indication = LocalIndication.current,
                role = Role.Button,
                onClick = onClick,
            )
            .padding(horizontal = ShizukuTokens.Space12),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = ShizukuColors.TextPrimary,
            modifier = Modifier.size(ShizukuTokens.IconBoxSize),
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelLarge,
            color = ShizukuColors.TextPrimary,
        )
    }
}

@Composable
private fun ViewerIconActionBox(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    contentDescription: String,
    tint: Color,
    bg: Color,
    onClick: () -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = Modifier
            .pressScale(interaction)
            .size(48.dp)
            .clip(ShizukuTokens.ShapeControl)
            .background(bg)
            .clickable(
                interactionSource = interaction,
                indication = LocalIndication.current,
                role = Role.Button,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = tint,
            modifier = Modifier.size(ShizukuTokens.IconBoxSize),
        )
    }
}

@Composable
private fun ViewerInputRow(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    singleLine: Boolean = true,
) {
    Column(verticalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8)) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = ShizukuColors.TextSecondary,
        )
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(ShizukuTokens.ShapeTile)
                .background(ShizukuColors.SurfaceSubtle)
                .padding(ShizukuTokens.Space12),
        ) {
            if (value.isEmpty()) {
                Text(
                    text = placeholder,
                    style = MaterialTheme.typography.bodyMedium,
                    color = ShizukuColors.TextSecondary,
                )
            }
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = singleLine,
                maxLines = if (singleLine) 1 else 3,
                textStyle = MaterialTheme.typography.bodyMedium.copy(color = ShizukuColors.TextPrimary),
                cursorBrush = SolidColor(ShizukuColors.Primary),
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}
