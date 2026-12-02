package app.shizuku.gallery.ui

import app.shizuku.gallery.ui.share.clampSheetDragOffset
import app.shizuku.gallery.ui.share.shouldDismissShareSheetOnRelease
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShareIngestSheetGestureTest {
    @Test
    fun clampSheetDragOffsetTracksDownwardDragOneToOneAndBlocksUpwardOvershoot() {
        assertEquals(0f, clampSheetDragOffset(0f, -40f), 0.001f)
        assertEquals(36f, clampSheetDragOffset(0f, 36f), 0.001f)
        assertEquals(92f, clampSheetDragOffset(36f, 56f), 0.001f)
        assertEquals(42f, clampSheetDragOffset(92f, -50f), 0.001f)
        assertEquals(0f, clampSheetDragOffset(42f, -120f), 0.001f)
    }

    @Test
    fun shouldDismissWhenDragExceedsDistanceThresholdRegardlessOfVelocity() {
        val thresholdPx = 324f // 108dp at xxhdpi
        val velocityThresholdPx = 2700f

        assertFalse(
            shouldDismissShareSheetOnRelease(
                dragOffsetPx = 323.5f,
                velocityPxPerSec = 0f,
                dismissThresholdPx = thresholdPx,
                velocityThresholdPxPerSec = velocityThresholdPx,
            ),
        )
        assertTrue(
            shouldDismissShareSheetOnRelease(
                dragOffsetPx = 324f,
                velocityPxPerSec = 0f,
                dismissThresholdPx = thresholdPx,
                velocityThresholdPxPerSec = velocityThresholdPx,
            ),
        )
        assertTrue(
            shouldDismissShareSheetOnRelease(
                dragOffsetPx = 410f,
                velocityPxPerSec = -200f,
                dismissThresholdPx = thresholdPx,
                velocityThresholdPxPerSec = velocityThresholdPx,
            ),
        )
    }

    @Test
    fun shouldDismissOnFastDownwardFlingOnlyWhenSheetMovedDown() {
        val thresholdPx = 324f
        val velocityThresholdPx = 2700f

        assertTrue(
            shouldDismissShareSheetOnRelease(
                dragOffsetPx = 48f,
                velocityPxPerSec = 2700f,
                dismissThresholdPx = thresholdPx,
                velocityThresholdPxPerSec = velocityThresholdPx,
            ),
        )
        assertFalse(
            shouldDismissShareSheetOnRelease(
                dragOffsetPx = 0f,
                velocityPxPerSec = 3200f,
                dismissThresholdPx = thresholdPx,
                velocityThresholdPxPerSec = velocityThresholdPx,
            ),
        )
        assertFalse(
            shouldDismissShareSheetOnRelease(
                dragOffsetPx = 48f,
                velocityPxPerSec = 1200f,
                dismissThresholdPx = thresholdPx,
                velocityThresholdPxPerSec = velocityThresholdPx,
            ),
        )
    }
}
