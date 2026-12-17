package app.shizuku.gallery.core.update

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import app.shizuku.gallery.core.config.ShizukuConfigStore
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class UpdateCheckTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun comparesDottedPartsAsNumbers() {
        assertTrue(isNewerRelease("v0.1.10", "0.1.9"))
        assertTrue(isNewerRelease("v1.0", "0.9.9"))
        assertFalse(isNewerRelease("v0.1.9", "0.1.10"))
        assertFalse(isNewerRelease("v0.1.4", "0.1.4"))
        assertFalse(isNewerRelease("v0.1", "0.1.0"))
        assertFalse(isNewerRelease("0.1.4", "0.1.4"))
    }

    @Test
    fun installedSuffixIsIgnored() {
        assertFalse(isNewerRelease("v0.1.4", "0.1.4-debug"))
        assertTrue(isNewerRelease("v0.1.5", "0.1.4-debug"))
    }

    @Test
    fun malformedTagIsRejected() {
        for (tag in listOf("", "v", "latest", "v0..1", "v0.1.", "v0.1.5-rc1", "v+1.0")) {
            assertThrows(IllegalArgumentException::class.java) { isNewerRelease(tag, "0.1.4") }
        }
    }

    @Test
    fun notifiesOncePerTag() = runTest {
        val store = newStore()
        val told = mutableListOf<String>()
        val newer = LatestRelease("v0.1.5", "https://github.com/sin6626/shizuku/releases/tag/v0.1.5")
        val check = suspend {
            checkForUpdate({ newer }, "0.1.4", store) { told += it.tagName; true }
        }

        assertEquals(newer, check())
        assertNull(check())
        assertEquals(listOf("v0.1.5"), told)
        assertEquals("v0.1.5", store.currentLastNotifiedReleaseTag())

        val newest = newer.copy(tagName = "v0.1.6")
        checkForUpdate({ newest }, "0.1.4", store) { told += it.tagName; true }
        assertEquals(listOf("v0.1.5", "v0.1.6"), told)
    }

    @Test
    fun olderOrEqualReleaseNeverNotifies() = runTest {
        val store = newStore()
        for (tag in listOf("v0.1.4", "v0.1.3")) {
            val release = LatestRelease(tag, "https://github.com/sin6626/shizuku/releases/tag/$tag")
            val told = checkForUpdate({ release }, "0.1.4-debug", store) { fail("must not notify $tag"); true }
            assertNull(told)
        }
        assertNull(store.currentLastNotifiedReleaseTag())
    }

    @Test
    fun deniedNotificationIsNotRememberedSoItIsToldOnceAllowed() = runTest {
        val store = newStore()
        val release = LatestRelease("v0.1.5", "https://github.com/sin6626/shizuku/releases/tag/v0.1.5")

        assertNull(checkForUpdate({ release }, "0.1.4", store) { false })
        assertNull(store.currentLastNotifiedReleaseTag())
        assertEquals(release, checkForUpdate({ release }, "0.1.4", store) { true })
    }

    @Test
    fun permissionAskIsClaimedOnlyOnce() = runTest {
        val store = newStore()
        assertTrue(store.claimNotificationPermissionAsk())
        assertFalse(store.claimNotificationPermissionAsk())
    }

    @Test
    fun fetchSendsGitHubHeadersAndParsesTheRelease() = runTest {
        withServer { server ->
            server.enqueue(
                MockResponse().setBody(
                    """{"tag_name":"v0.1.5","html_url":"https://github.com/sin6626/shizuku/releases/tag/v0.1.5","name":"x"}""",
                ),
            )
            val release = fetchLatestRelease(OkHttpClient(), server.url("/latest").toString())
            assertEquals("v0.1.5", release.tagName)
            val recorded = server.takeRequest()
            assertEquals("application/vnd.github+json", recorded.getHeader("Accept"))
            assertEquals("Shizuku-Android", recorded.getHeader("User-Agent"))
        }
    }

    @Test
    fun fetchRejectsUnreadableBodyAndRaisesIOExceptionOnHttpError() = runTest {
        withServer { server ->
            server.enqueue(MockResponse().setBody("""{"message":"Not Found"}"""))
            server.enqueue(
                MockResponse().setBody("""{"tag_name":"v0.1.5","html_url":"https://evil.example/x"}"""),
            )
            server.enqueue(MockResponse().setResponseCode(503))
            val url = server.url("/latest").toString()

            repeat(2) {
                val err = runCatching { fetchLatestRelease(OkHttpClient(), url) }.exceptionOrNull()
                assertTrue("unreadable release must be rejected, got $err", err is IllegalArgumentException)
            }
            val err = runCatching { fetchLatestRelease(OkHttpClient(), url) }.exceptionOrNull()
            assertTrue("HTTP 503 must be an IOException, got $err", err is IOException)
        }
    }

    private inline fun withServer(block: (MockWebServer) -> Unit) {
        val server = MockWebServer()
        server.start()
        try {
            block(server)
        } finally {
            server.shutdown()
        }
    }

    private fun TestScope.newStore(): ShizukuConfigStore {
        val storeScope = TestScope(UnconfinedTestDispatcher(testScheduler))
        val file = File(tempFolder.newFolder(), "shizuku_config.preferences_pb")
        return ShizukuConfigStore(
            PreferenceDataStoreFactory.create(scope = storeScope.backgroundScope, produceFile = { file }),
        )
    }
}
