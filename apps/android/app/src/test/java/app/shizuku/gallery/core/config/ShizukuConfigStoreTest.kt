package app.shizuku.gallery.core.config

import android.app.UiModeManager
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import app.shizuku.gallery.core.share.ClipboardSnapshotSignature
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

@OptIn(ExperimentalCoroutinesApi::class)
class ShizukuConfigStoreTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun normalizeStripsTrailingSlashesAndAcceptsValidHttpUrls() {
        assertEquals(
            "https://gallery.example.com",
            ServerUrlNormalizer.normalize("  https://gallery.example.com///  "),
        )
        assertEquals(
            "http://127.0.0.1:4180/shizuku",
            ServerUrlNormalizer.normalize("http://127.0.0.1:4180/shizuku/"),
        )
    }

    @Test(expected = IllegalArgumentException::class)
    fun normalizeRejectsNonHttpSchemes() {
        ServerUrlNormalizer.normalize("ftp://gallery.example.com")
    }

    @Test(expected = IllegalArgumentException::class)
    fun normalizeRejectsQueryStrings() {
        ServerUrlNormalizer.normalize("https://gallery.example.com?foo=bar")
    }

    @Test
    fun configStorePersistsNormalizesAndClearsCredentials() = runTest {
        val storeScope = TestScope(UnconfinedTestDispatcher(testScheduler))
        val dataStoreFile = File(tempFolder.newFolder("ds"), "shizuku_config.preferences_pb")
        val dataStore = PreferenceDataStoreFactory.create(
            scope = storeScope.backgroundScope,
            produceFile = { dataStoreFile },
        )
        val store = ShizukuConfigStore(dataStore)

        val initial = store.currentConfig()
        assertFalse(initial.isConfigured)

        val saved = store.save("https://shizuku.example.com///", "  shz_test_token_12345  ")
        assertEquals("https://shizuku.example.com", saved.serverBaseUrl)
        assertEquals("shz_test_token_12345", saved.apiToken)
        assertTrue(saved.isConfigured)

        val reloaded = store.currentConfig()
        assertEquals(saved, reloaded)

        store.clear()
        assertFalse(store.currentConfig().isConfigured)
    }

    @Test
    fun themeModeDefaultsToSystemPersistsExplicitChoicesAndSurvivesCredentialClear() = runTest {
        assertEquals(ThemeMode.SYSTEM, ThemeMode.fromWireValue(null))
        assertEquals(ThemeMode.SYSTEM, ThemeMode.fromWireValue("unknown"))
        assertEquals(ThemeMode.LIGHT, ThemeMode.fromWireValue("light"))
        assertEquals(ThemeMode.DARK, ThemeMode.fromWireValue("DARK"))

        assertTrue(ThemeMode.SYSTEM.resolvesToDark(systemDark = true))
        assertFalse(ThemeMode.SYSTEM.resolvesToDark(systemDark = false))
        assertFalse(ThemeMode.LIGHT.resolvesToDark(systemDark = true))
        assertTrue(ThemeMode.DARK.resolvesToDark(systemDark = false))

        val storeScope = TestScope(UnconfinedTestDispatcher(testScheduler))
        val dataStoreFile = File(tempFolder.newFolder("ds_theme"), "shizuku_theme.preferences_pb")
        val dataStore = PreferenceDataStoreFactory.create(
            scope = storeScope.backgroundScope,
            produceFile = { dataStoreFile },
        )
        val store = ShizukuConfigStore(dataStore)

        assertEquals(ThemeMode.SYSTEM, store.currentThemeMode())

        store.save("https://shizuku.example.com", "shz_test_token")
        store.setThemeMode(ThemeMode.DARK)
        assertEquals(ThemeMode.DARK, store.currentThemeMode())

        // Clearing credentials must not reset the user's chosen appearance.
        store.clear()
        assertFalse(store.currentConfig().isConfigured)
        assertEquals(ThemeMode.DARK, store.currentThemeMode())

        store.setThemeMode(ThemeMode.LIGHT)
        assertEquals(ThemeMode.LIGHT, store.currentThemeMode())

        store.setThemeMode(ThemeMode.SYSTEM)
        assertEquals(ThemeMode.SYSTEM, store.currentThemeMode())
    }

    /** Android 12+ paints the cold start from what it was told here, before any of our code runs. */
    @Test
    fun everyThemeChoiceIsHandedToTheSystemForTheNextColdStart() = runTest {
        assertEquals(UiModeManager.MODE_NIGHT_AUTO, ThemeMode.SYSTEM.applicationNightMode)
        assertEquals(UiModeManager.MODE_NIGHT_NO, ThemeMode.LIGHT.applicationNightMode)
        assertEquals(UiModeManager.MODE_NIGHT_YES, ThemeMode.DARK.applicationNightMode)

        val storeScope = TestScope(UnconfinedTestDispatcher(testScheduler))
        val dataStore = PreferenceDataStoreFactory.create(
            scope = storeScope.backgroundScope,
            produceFile = { File(tempFolder.newFolder("ds_night"), "shizuku_night.preferences_pb") },
        )
        val handedOver = mutableListOf<ThemeMode>()
        val store = ShizukuConfigStore(dataStore, applySystemThemeMode = { handedOver += it })

        store.setThemeMode(ThemeMode.DARK)
        store.setThemeMode(ThemeMode.LIGHT)
        store.setThemeMode(ThemeMode.SYSTEM)
        assertEquals(listOf(ThemeMode.DARK, ThemeMode.LIGHT, ThemeMode.SYSTEM), handedOver)
    }

    @Test
    fun clipboardSignaturePersistsOnlyWhenTimestampIsPositive() = runTest {
        val storeScope = TestScope(UnconfinedTestDispatcher(testScheduler))
        val dataStore = PreferenceDataStoreFactory.create(
            scope = storeScope.backgroundScope,
            produceFile = { File(tempFolder.newFolder("ds_clip"), "shizuku_clip.preferences_pb") },
        )
        val store = ShizukuConfigStore(dataStore)

        assertNull(store.currentLastHandledClipboardSignature())

        val zeroTimestampSig = ClipboardSnapshotSignature(
            value = "v1|ts=0|mimes=image/png|label=0:",
            timestamp = 0L,
        )
        val negativeTimestampSig = ClipboardSnapshotSignature(
            value = "v1|ts=-1|mimes=image/jpeg|label=0:",
            timestamp = -1L,
        )
        assertFalse(zeroTimestampSig.isPersistable)
        assertFalse(negativeTimestampSig.isPersistable)
        assertFalse(store.setLastHandledClipboardSignature(zeroTimestampSig))
        assertFalse(store.setLastHandledClipboardSignature(negativeTimestampSig))
        assertNull(store.currentLastHandledClipboardSignature())

        val validSig = ClipboardSnapshotSignature(
            value = "v1|ts=1735689600000|mimes=image/png|label=5:photo",
            timestamp = 1735689600000L,
        )
        assertTrue(validSig.isPersistable)
        assertTrue(store.setLastHandledClipboardSignature(validSig))
        assertEquals(validSig.value, store.currentLastHandledClipboardSignature())

        // A later degenerate timestamp must never overwrite the persisted signature.
        assertFalse(store.setLastHandledClipboardSignature(zeroTimestampSig))
        assertEquals(validSig.value, store.currentLastHandledClipboardSignature())

        // Clearing credentials leaves clipboard suppression intact.
        store.save("https://shizuku.example.com", "shz_test_token")
        store.clear()
        assertEquals(validSig.value, store.currentLastHandledClipboardSignature())
    }
}
