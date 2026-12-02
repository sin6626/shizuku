package app.shizuku.gallery.ui.preview

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.ui.theme.ShizukuColors
import app.shizuku.gallery.ui.theme.ShizukuIcons
import app.shizuku.gallery.ui.theme.ShizukuTokens

private data class SampleArtworkTile(
    val id: String,
    val aspectRatio: Float,
    val canvasTint: Color,
    val isPublic: Boolean,
    val accentKind: Int,
)

private val LeftColumnSamples = listOf(
    SampleArtworkTile("s1", 0.78f, Color(0xFFF3F6FD), isPublic = true, accentKind = 0),
    SampleArtworkTile("s3", 1.15f, Color(0xFFF5F5F7), isPublic = false, accentKind = 1),
    SampleArtworkTile("s5", 0.85f, Color(0xFFEFF4FC), isPublic = true, accentKind = 2),
)

private val RightColumnSamples = listOf(
    SampleArtworkTile("s2", 1.18f, Color(0xFFF5F5F7), isPublic = true, accentKind = 1),
    SampleArtworkTile("s4", 0.76f, Color(0xFFF3F6FD), isPublic = false, accentKind = 2),
    SampleArtworkTile("s6", 1.0f, Color(0xFFF5F5F7), isPublic = true, accentKind = 0),
)

/**
 * T13 Gallery White & Cobalt foundation screen + Roborazzi smoke reference.
 * Full live library/share-sheet/lightbox flows will plug into this shell in T14 and T15.
 */
@Composable
fun T13GalleryFoundationScreen(
    activeTab: Int = 0,
    pendingUploadsCount: Int = 0,
    onSelectTab: (Int) -> Unit = {},
    onQuickAddClick: () -> Unit = {},
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ShizukuColors.Background)
            .statusBarsPadding(),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Minimal 56dp pure white top bar
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(56.dp)
                    .padding(horizontal = ShizukuTokens.ScreenHorizontalPadding),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    ShizukuBrandMark(modifier = Modifier.size(28.dp))
                    Spacer(modifier = Modifier.width(ShizukuTokens.Space12))
                    Text(
                        text = "Shizuku",
                        style = MaterialTheme.typography.titleLarge,
                        color = ShizukuColors.TextPrimary,
                    )
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space8),
                ) {
                    if (pendingUploadsCount > 0) {
                        PendingQueueBadge(count = pendingUploadsCount)
                    }
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(ShizukuTokens.ShapeControl)
                            .background(ShizukuColors.SurfaceSubtle),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = ShizukuIcons.Search,
                            contentDescription = "搜索",
                            tint = ShizukuColors.TextPrimary,
                            modifier = Modifier.size(ShizukuTokens.IconBoxSize),
                        )
                    }
                }
            }

            // 2-column uncropped pure-image masonry preview (12dp gutter, 12dp tile radius)
            Row(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(
                        start = ShizukuTokens.ScreenHorizontalPadding,
                        end = ShizukuTokens.ScreenHorizontalPadding,
                        top = ShizukuTokens.Space12,
                        bottom = 112.dp,
                    ),
                horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.GalleryGap),
            ) {
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(ShizukuTokens.GalleryGap),
                ) {
                    LeftColumnSamples.forEach { sample ->
                        FoundationArtworkCard(sample = sample)
                    }
                }
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(ShizukuTokens.GalleryGap),
                ) {
                    RightColumnSamples.forEach { sample ->
                        FoundationArtworkCard(sample = sample)
                    }
                }
            }
        }

        // Single-hand floating solid #FFFFFF bottom navigation capsule
        FloatingBottomCapsule(
            activeTab = activeTab,
            onSelectTab = onSelectTab,
            onQuickAddClick = onQuickAddClick,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(bottom = ShizukuTokens.Space20),
        )
    }
}

@Composable
private fun PendingQueueBadge(count: Int) {
    Row(
        modifier = Modifier
            .clip(ShizukuTokens.ShapePill)
            .background(ShizukuColors.PrimarySoft)
            .padding(horizontal = ShizukuTokens.Space12, vertical = ShizukuTokens.Space4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier = Modifier
                .size(6.dp)
                .clip(CircleShape)
                .background(ShizukuColors.Primary),
        )
        Text(
            text = "待同步 $count",
            style = MaterialTheme.typography.labelMedium,
            color = ShizukuColors.Primary,
        )
    }
}

@Composable
private fun FoundationArtworkCard(sample: SampleArtworkTile) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(sample.aspectRatio)
            .clip(ShizukuTokens.ShapeTile)
            .background(sample.canvasTint)
            .border(1.dp, ShizukuColors.Separator, ShizukuTokens.ShapeTile),
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            when (sample.accentKind) {
                0 -> {
                    val radius = size.minDimension * 0.24f
                    drawCircle(
                        color = ShizukuColors.Background,
                        radius = radius * 1.45f,
                        center = Offset(size.width * 0.5f, size.height * 0.46f),
                    )
                    drawCircle(
                        color = ShizukuColors.Primary,
                        radius = radius,
                        center = Offset(size.width * 0.5f, size.height * 0.46f),
                    )
                }

                1 -> {
                    val pad = size.minDimension * 0.14f
                    drawRoundRect(
                        color = ShizukuColors.Background,
                        topLeft = Offset(pad, pad),
                        size = Size(size.width - pad * 2, size.height * 0.52f),
                        cornerRadius = CornerRadius(20f, 20f),
                    )
                    drawCircle(
                        color = ShizukuColors.Primary,
                        radius = size.minDimension * 0.16f,
                        center = Offset(size.width * 0.34f, size.height * 0.4f),
                    )
                    drawLine(
                        color = Color(0xFFDBEAFE),
                        start = Offset(size.width * 0.52f, size.height * 0.4f),
                        end = Offset(size.width * 0.78f, size.height * 0.4f),
                        strokeWidth = 10f,
                    )
                }

                else -> {
                    val colW = size.width * 0.2f
                    val top = size.height * 0.16f
                    val barH = size.height * 0.68f
                    drawRoundRect(
                        color = Color(0xFFBFDBFE),
                        topLeft = Offset(size.width * 0.14f, top),
                        size = Size(colW, barH),
                        cornerRadius = CornerRadius(14f, 14f),
                    )
                    drawRoundRect(
                        color = ShizukuColors.Background,
                        topLeft = Offset(size.width * 0.40f, top),
                        size = Size(colW, barH),
                        cornerRadius = CornerRadius(14f, 14f),
                    )
                    drawRoundRect(
                        color = ShizukuColors.Primary,
                        topLeft = Offset(size.width * 0.66f, top),
                        size = Size(colW, barH),
                        cornerRadius = CornerRadius(14f, 14f),
                    )
                }
            }
        }

        if (sample.isPublic) {
            Row(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(ShizukuTokens.Space8)
                    .clip(ShizukuTokens.ShapePill)
                    .background(ShizukuColors.Surface)
                    .border(1.dp, ShizukuColors.Separator, ShizukuTokens.ShapePill)
                    .padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(6.dp)
                        .clip(CircleShape)
                        .background(ShizukuColors.Primary),
                )
                Text(
                    text = "已公开",
                    style = MaterialTheme.typography.labelMedium,
                    color = ShizukuColors.TextPrimary,
                )
            }
        }
    }
}

@Composable
private fun FloatingBottomCapsule(
    activeTab: Int,
    onSelectTab: (Int) -> Unit,
    onQuickAddClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier,
        shape = ShizukuTokens.ShapePill,
        color = ShizukuColors.SurfacePanel,
        shadowElevation = 6.dp,
        border = BorderStroke(1.dp, ShizukuColors.Separator),
    ) {
        Row(
            modifier = Modifier.padding(PaddingValues(horizontal = 8.dp, vertical = 6.dp)),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ShizukuTokens.Space4),
        ) {
            CapsuleNavItem(
                label = "图库",
                selected = activeTab == 0,
                onClick = { onSelectTab(0) },
            )
            CapsuleNavItem(
                label = "合集",
                selected = activeTab == 1,
                onClick = { onSelectTab(1) },
            )
            Spacer(modifier = Modifier.width(ShizukuTokens.Space4))
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(ShizukuColors.Primary)
                    .clickable(role = Role.Button, onClick = onQuickAddClick),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = ShizukuIcons.Plus,
                    contentDescription = "收图",
                    tint = ShizukuColors.OnPrimary,
                    modifier = Modifier.size(ShizukuTokens.IconBoxSize),
                )
            }
        }
    }
}

@Composable
private fun CapsuleNavItem(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .height(40.dp)
            .clip(ShizukuTokens.ShapePill)
            .background(if (selected) ShizukuColors.PrimarySoft else Color.Transparent)
            .clickable(role = Role.Tab, onClick = onClick)
            .padding(horizontal = ShizukuTokens.Space16),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelLarge.copy(
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
            ),
            color = if (selected) ShizukuColors.Primary else ShizukuColors.TextSecondary,
        )
    }
}

@Composable
private fun ShizukuBrandMark(modifier: Modifier = Modifier) {
    Canvas(modifier = modifier) {
        val w = size.width
        val h = size.height
        val stroke = Stroke(width = w * 0.06f)
        drawRoundRect(
            color = ShizukuColors.SurfaceSubtle,
            topLeft = Offset.Zero,
            size = size,
            cornerRadius = CornerRadius(w * 0.24f, h * 0.24f),
        )
        drawRoundRect(
            color = ShizukuColors.Separator,
            topLeft = Offset.Zero,
            size = size,
            cornerRadius = CornerRadius(w * 0.24f, h * 0.24f),
            style = stroke,
        )
        drawRoundRect(
            color = ShizukuColors.Background,
            topLeft = Offset(w * 0.22f, h * 0.28f),
            size = Size(w * 0.58f, h * 0.52f),
            cornerRadius = CornerRadius(w * 0.11f, h * 0.11f),
        )
        drawRoundRect(
            color = ShizukuColors.TextPrimary,
            topLeft = Offset(w * 0.22f, h * 0.28f),
            size = Size(w * 0.58f, h * 0.52f),
            cornerRadius = CornerRadius(w * 0.11f, h * 0.11f),
            style = Stroke(width = w * 0.055f),
        )
        drawCircle(
            color = ShizukuColors.Primary,
            radius = w * 0.1f,
            center = Offset(w * 0.62f, h * 0.48f),
        )
    }
}
