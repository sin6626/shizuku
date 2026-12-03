package app.shizuku.gallery.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.ui.gallery.GalleryUiState
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.theme.ShizukuTheme
import app.shizuku.gallery.ui.viewer.VIEWER_PAGER_TEST_TAG
import app.shizuku.gallery.ui.viewer.resolveViewerPanelDragTarget
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class MediaViewerSwipeTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun horizontalSwipeAtRestingScaleAdvancesPagerFrom1Of3To2Of3AndNotifiesCallback() {
        val pageChanges = mutableListOf<String>()
        val mediaItems = listOf(
            sampleMedia("m1", "第一张蓝白图"),
            sampleMedia("m2", "第二张静物图"),
            sampleMedia("m3", "第三张画室图"),
        )
        var uiState by mutableStateOf(
            GalleryUiState(
                config = ShizukuConfig(
                    serverBaseUrl = "https://gallery.example.com",
                    apiToken = "shz_swipe_test",
                ),
                configLoaded = true,
                mediaItems = mediaItems,
                viewerMediaId = "m1",
            ),
        )

        composeRule.setContent {
            ShizukuTheme {
                ShizukuMainContent(
                    state = uiState,
                    onViewerPageChanged = { id ->
                        pageChanges.add(id)
                        uiState = uiState.copy(viewerMediaId = id)
                    },
                )
            }
        }

        composeRule.onNodeWithText("1 / 3").assertIsDisplayed()
        composeRule.onNodeWithText("第一张蓝白图").assertIsDisplayed()

        composeRule.onNodeWithTag(VIEWER_PAGER_TEST_TAG).performTouchInput {
            swipeLeft()
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithText("2 / 3").assertIsDisplayed()
        composeRule.onNodeWithText("第二张静物图").assertIsDisplayed()
        assertTrue(
            "Expected onPageChanged to receive m2 after swipeLeft, got: $pageChanges",
            pageChanges.lastOrNull() == "m2",
        )
    }

    @Test
    fun viewerDetailPanelDragTargetExpandsOnUpwardDragAndCollapsesOnDownwardDrag() {
        val thresholdPx = 96f
        assertTrue(resolveViewerPanelDragTarget(currentlyExpanded = false, accumulatedDragY = -100f, velocityY = 0f, thresholdPx = thresholdPx))
        assertTrue(resolveViewerPanelDragTarget(currentlyExpanded = false, accumulatedDragY = -12f, velocityY = -750f, thresholdPx = thresholdPx))
        assertFalse(resolveViewerPanelDragTarget(currentlyExpanded = false, accumulatedDragY = -20f, velocityY = 0f, thresholdPx = thresholdPx))

        assertFalse(resolveViewerPanelDragTarget(currentlyExpanded = true, accumulatedDragY = 100f, velocityY = 0f, thresholdPx = thresholdPx))
        assertFalse(resolveViewerPanelDragTarget(currentlyExpanded = true, accumulatedDragY = 12f, velocityY = 750f, thresholdPx = thresholdPx))
        assertTrue(resolveViewerPanelDragTarget(currentlyExpanded = true, accumulatedDragY = 20f, velocityY = 0f, thresholdPx = thresholdPx))
        assertEquals(true, resolveViewerPanelDragTarget(currentlyExpanded = true, accumulatedDragY = 0f, velocityY = 0f, thresholdPx = thresholdPx))
    }

    private fun sampleMedia(id: String, title: String): AdminMediaDto = AdminMediaDto(
        id = id,
        sha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        mediaType = "image",
        mimeType = "image/webp",
        sizeBytes = 512_000L,
        width = 1200,
        height = 1600,
        thumbUrl = "https://cdn.example.com/$id/thumb.webp",
        displayUrl = "https://cdn.example.com/$id/display.webp",
        thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI",
        title = title,
        visibility = "private",
        publicSynced = false,
        createdAt = 1700000000000L,
        updatedAt = 1700000000000L,
    )
}
