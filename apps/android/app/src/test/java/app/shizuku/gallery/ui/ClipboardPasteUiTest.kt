package app.shizuku.gallery.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.WindowInfo
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import app.shizuku.gallery.core.config.ShizukuConfig
import app.shizuku.gallery.ui.gallery.GalleryUiState
import app.shizuku.gallery.ui.gallery.ShizukuMainContent
import app.shizuku.gallery.ui.share.ShareIngestUiState
import app.shizuku.gallery.ui.theme.ShizukuTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The two ways a copied picture gets in from the main wall: the row the dock grows, and the button beside the plus. */
@OptIn(ExperimentalComposeUiApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi")
class ClipboardPasteUiTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private var state by mutableStateOf(SampleWall.state)
    private var bannerVisible by mutableStateOf(true)
    private var ingest by mutableStateOf<ShareIngestUiState?>(null)
    private var focused by mutableStateOf(true)
    private val eligible = mutableListOf<Boolean>()
    private val calls = mutableListOf<String>()

    private fun show(initial: GalleryUiState = SampleWall.state) {
        state = initial
        composeRule.setContent {
            val real = LocalWindowInfo.current
            val window = remember(real) {
                object : WindowInfo by real {
                    override val isWindowFocused: Boolean get() = focused
                }
            }
            CompositionLocalProvider(LocalWindowInfo provides window) {
                ShizukuTheme {
                    ShizukuMainContent(
                        state = state,
                        onClearCollectionFilter = {
                            calls += "clearCollection"
                            state = state.copy(selectedCollection = null)
                        },
                        clipboardBannerVisible = bannerVisible,
                        clipboardIngestState = ingest,
                        onWallForegroundEligibleChanged = { eligible += it },
                        onPasteFromBanner = {
                            calls += "pasteFromBanner"
                            bannerVisible = false
                        },
                        onDismissPasteBanner = {
                            calls += "dismissBanner"
                            bannerVisible = false
                        },
                        onPasteManually = { calls += "pasteManually" },
                        onSubmitIngest = {
                            calls += "submit"
                            ingest = null
                        },
                        onDismissIngest = {
                            calls += "dismissIngest"
                            ingest = null
                        },
                    )
                }
            }
        }
        composeRule.waitForIdle()
    }

    private fun set(change: () -> Unit) {
        composeRule.runOnIdle(change)
        composeRule.waitForIdle()
    }

    private fun banner() = composeRule.onNodeWithText("刚复制的图片")

    private fun control(label: String) = composeRule.onNodeWithContentDescription(label)

    private fun tab(name: String) = composeRule.onNode(isSelectable() and hasText(name))

    private fun SemanticsNodeInteraction.bounds(): Rect = fetchSemanticsNode().boundsInRoot

    private fun SemanticsNodeInteraction.assertWholeAndInReach(): SemanticsNodeInteraction {
        assertIsDisplayed().assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        val node = fetchSemanticsNode()
        assertEquals("Part of it is out of sight", node.size.width.toFloat(), node.boundsInRoot.width, 1f)
        return this
    }

    private fun px(dp: Int): Float = dp * composeRule.density.density

    private fun pressBack() {
        composeRule.runOnUiThread { composeRule.activity.onBackPressedDispatcher.onBackPressed() }
        composeRule.waitForIdle()
    }

    private val dockControls = listOf("搜索", "粘贴图片", "收图")

    @Test
    fun theBannerGrowsOutOfTheTopOfTheDockAndNothingInTheDockMoves() {
        bannerVisible = false
        show()
        banner().assertDoesNotExist()
        val before = dockControls.map { control(it).bounds() } + tab("全部").bounds()

        set { bannerVisible = true }
        banner().assertIsDisplayed()
        assertEquals(before, dockControls.map { control(it).bounds() } + tab("全部").bounds())

        val row = banner().assertHeightIsAtLeast(48.dp).bounds()
        val close = control("关闭粘贴提示").assertWholeAndInReach().bounds()
        val plus = control("收图").bounds()
        assertEquals("The cross stands over the plus", plus.center.x, close.center.x, 1f)
        assertEquals("One 56dp row above the dock's own", tab("全部").bounds().center.y - px(56), row.center.y, 1f)
        composeRule.assertTouchTargetsAtLeast44dp()
    }

    @Test
    fun theBannerPastesAnywhereButItsCrossWhichOnlyLetsItGo() {
        show()
        banner().performClick()
        assertEquals(listOf("pasteFromBanner"), calls)
        banner().assertDoesNotExist()

        set { bannerVisible = true }
        control("关闭粘贴提示").performClick()
        assertEquals(listOf("pasteFromBanner", "dismissBanner"), calls)
        banner().assertDoesNotExist()
    }

    @Test
    fun theDockPastesInOneTapFromBesideThePlus() {
        bannerVisible = false
        show()
        val search = control("搜索").assertWholeAndInReach().bounds()
        val paste = control("粘贴图片").assertWholeAndInReach().bounds()
        val plus = control("收图").assertWholeAndInReach().bounds()
        assertEquals(search.right, paste.left, 1f)
        assertEquals("Only the plus's own 4dp margin between them", paste.right + px(4), plus.left, 1f)

        control("粘贴图片").performClick()
        assertEquals(listOf("pasteManually"), calls)
    }

    @Test
    fun anythingOverTheWallPutsTheBannerAwayAndStopsLookingAtTheClipboard() {
        val normal = SampleWall.state
        val covers = mapOf(
            "search" to normal.copy(searchActive = true),
            "selection" to normal.copy(selectedMediaIds = setOf("flowers")),
            "viewer" to normal.copy(viewerMediaId = "flowers"),
            "settings" to normal.copy(showSettings = true),
            "trash" to normal.copy(showTrash = true),
            "upload queue" to normal.copy(showQueueSheet = true),
            "collect sheet" to normal.copy(selectedMediaIds = setOf("flowers"), showBatchCollectionSheet = true),
        )
        show(normal)
        banner().assertIsDisplayed()
        assertEquals(true, eligible.last())

        covers.forEach { (name, covered) ->
            set { state = covered }
            assertEquals("$name must stop the peek", false, eligible.last())
            banner().assertDoesNotExist()
            set { state = normal }
            assertEquals("Back on the plain wall after $name", true, eligible.last())
            banner().assertIsDisplayed()
        }

        set { ingest = SampleWall.pasted }
        assertEquals(false, eligible.last())
        banner().assertDoesNotExist()
    }

    @Test
    fun anUnconnectedAppHasNeitherBannerNorPasteButton() {
        show(GalleryUiState(configLoaded = true, config = ShizukuConfig()))
        banner().assertDoesNotExist()
        control("粘贴图片").assertDoesNotExist()
        assertEquals(listOf(false), eligible)
    }

    @Test
    fun theClipboardIsLookedAtOnlyWhileTheWindowHasFocus() {
        show()
        set { focused = false }
        set { focused = true }
        assertEquals(listOf(true, false, true), eligible)
    }

    /** Inside a collection back would otherwise leave it: with the sheet up, back only closes the sheet. */
    @Test
    fun backClosesThePasteSheetAndNothingUnderIt() {
        ingest = SampleWall.pasted
        show(SampleWall.state.copy(selectedCollection = SampleWall.collections.first()))
        composeRule.onNodeWithText("收到 1 张图片").assertIsDisplayed()

        pressBack()
        assertEquals(listOf("dismissIngest"), calls)
        composeRule.onNodeWithText("收到 1 张图片").assertDoesNotExist()

        pressBack()
        assertEquals(listOf("dismissIngest", "clearCollection"), calls)
    }

    @Test
    fun savingSlidesTheSheetAwayWithoutCancellingIt() {
        ingest = SampleWall.pasted
        show()
        saveAndStopHalfwayOut()

        composeRule.mainClock.autoAdvance = true
        composeRule.waitForIdle()
        composeRule.onNodeWithText("收到 1 张图片").assertDoesNotExist()
        assertEquals(listOf("submit"), calls)
    }

    /** Saves, then is still sliding away: 170ms into a 380ms exit. */
    private fun saveAndStopHalfwayOut() {
        composeRule.mainClock.autoAdvance = false
        composeRule.onNodeWithText("存入 Shizuku").performClick()
        composeRule.mainClock.advanceTimeBy(170L)
        composeRule.onNodeWithText("收到 1 张图片").assertExists()
    }

    @Test
    fun aNewPasteWhileTheSavedSheetSlidesAwayBringsItBackAndKeepsTheNewPicture() {
        ingest = SampleWall.pasted
        show()
        saveAndStopHalfwayOut()

        composeRule.runOnIdle {
            ingest = SampleWall.pasted.copy(images = listOf("venice", "apples").map(SampleWall::received))
        }
        composeRule.mainClock.autoAdvance = true
        composeRule.waitForIdle()
        composeRule.onNodeWithText("收到 2 张图片").assertIsDisplayed()
        composeRule.onNodeWithText("存入 Shizuku").assertIsDisplayed()
        assertEquals("The new paste must not be cancelled", listOf("submit"), calls)
    }

    @Test
    fun backWhileTheSavedSheetSlidesAwayReachesNothingUnderIt() {
        ingest = SampleWall.pasted
        show(SampleWall.state.copy(selectedCollection = SampleWall.collections.first()))
        saveAndStopHalfwayOut()

        composeRule.runOnUiThread { composeRule.activity.onBackPressedDispatcher.onBackPressed() }
        composeRule.mainClock.autoAdvance = true
        composeRule.waitForIdle()
        composeRule.onNodeWithText("收到 1 张图片").assertDoesNotExist()
        assertEquals("Back went through the leaving sheet", listOf("submit"), calls)
        assertFalse(composeRule.activity.isFinishing)

        pressBack()
        assertEquals(listOf("submit", "clearCollection"), calls)
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
    fun aNarrowPhoneKeepsTheDockAndTheBannerWhole() {
        show()
        (dockControls + "关闭粘贴提示").forEach { control(it).assertWholeAndInReach() }
        tab("全部").assertIsDisplayed()
        composeRule.assertTextWhole("刚复制的图片", useUnmergedTree = true)
        composeRule.assertTextWhole("粘贴", useUnmergedTree = true)
        composeRule.assertTextWhole("花与静物", useUnmergedTree = true)
        composeRule.assertTouchTargetsAtLeast44dp()
    }
}
