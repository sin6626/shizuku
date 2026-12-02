package app.shizuku.gallery.core.config

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
}
