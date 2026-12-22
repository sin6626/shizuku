package app.shizuku.gallery.core.update

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import app.shizuku.gallery.core.config.ShizukuConfigStore
import app.shizuku.gallery.core.network.Sha256Hasher
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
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
    fun aNewerReleaseShowsInTheDockAndInSettings() = runTest {
        val reminder = reminder(latest = { v015 }, installed = "0.1.4-debug")
        reminder.checkQuietly()!!.join()
        assertEquals(UpdateState(UpdateStep.AVAILABLE, v015, showsRow = true), reminder.state.value)
    }

    @Test
    fun closingKeepsTheVersionOutOfTheDockButSettingsStillOffersIt() = runTest {
        val store = newStore()
        val first = reminder(store, latest = { v015 })
        first.checkQuietly()!!.join()
        first.dismiss()!!.join()
        assertFalse(first.state.value.showsRow)
        assertEquals("v0.1.5", store.currentDismissedReleaseTag())
        assertNull("Nothing left to dismiss", first.dismiss())

        val nextStart = reminder(store, latest = { v015 })
        nextStart.checkQuietly()!!.join()
        assertEquals(UpdateState(UpdateStep.AVAILABLE, v015, showsRow = false), nextStart.state.value)

        val later = reminder(store, latest = { v015.copy(version = "0.1.6") })
        later.checkQuietly()!!.join()
        assertTrue(later.state.value.showsRow)
    }

    @Test
    fun olderOrEqualReleaseIsCurrentAndClearsTheOldDownload() = runTest {
        for (version in listOf("0.1.4", "0.1.3")) {
            calls.clear()
            val reminder = reminder(latest = { v015.copy(version = version) }, installed = "0.1.4-debug")
            reminder.checkQuietly()!!.join()
            assertEquals(version, UpdateState(UpdateStep.CURRENT), reminder.state.value)
            assertEquals(listOf("clear"), calls)
        }
    }

    @Test
    fun aFailedLookIsSilentAtTheStartAndSaidWhenAskedFor() = runTest {
        val failures = listOf<suspend () -> LatestRelease>(
            { throw IOException("offline") },
            { throw IllegalArgumentException("unreadable body") },
            { v015.copy(version = "latest") },
        )
        for (fetch in failures) {
            problems.clear()
            val reminder = reminder(latest = fetch)
            reminder.checkQuietly()!!.join()
            assertEquals(UpdateState(), reminder.state.value)
            assertTrue(problems.isEmpty())
            reminder.proceed()!!.join()
            assertEquals(UpdateState(), reminder.state.value)
            assertEquals(1, problems.size)
        }
    }

    @Test
    fun oneControlLooksThenDownloadsThenInstallsAndCanInstallAgain() = runTest {
        val reminder = reminder(latest = { v015 })
        reminder.proceed()!!.join()
        assertEquals("下载", reminder.state.value.action)
        reminder.proceed()!!.join()
        assertEquals("安装", reminder.state.value.action)
        assertEquals(listOf("download v0.1.5", "install"), calls)
        reminder.proceed()!!.join()
        assertEquals(listOf("download v0.1.5", "install", "download v0.1.5", "install"), calls)
    }

    @Test
    fun whileItDownloadsItSaysHowFarAndASecondTapDoesNothing() = runTest {
        val gate = CompletableDeferred<Unit>()
        val reminder = reminder(
            latest = { v015 },
            download = { _, onPercent ->
                onPercent(42)
                gate.await()
                File("x.apk")
            },
        )
        reminder.checkQuietly()!!.join()
        val job = reminder.proceed()!!
        runCurrent()
        assertEquals("42%", reminder.state.value.action)
        assertNull(reminder.proceed())
        gate.complete(Unit)
        job.join()
        assertEquals(UpdateStep.READY, reminder.state.value.step)
    }

    @Test
    fun aFailedDownloadOffersItselfAgain() = runTest {
        val reminder = reminder(latest = { v015 }, download = { _, _ -> throw IOException("cut off") })
        reminder.checkQuietly()!!.join()
        reminder.proceed()!!.join()
        assertEquals(UpdateStep.AVAILABLE, reminder.state.value.step)
        assertEquals(1, problems.size)
        assertTrue(calls.isEmpty())
    }

    @Test
    fun theDownloadIsCheckedAgainstItsChecksumAndNotFetchedTwice() = runTest {
        withServer { server ->
            val bytes = ByteArray(200_000) { (it % 251).toByte() }
            val hex = Sha256Hasher.compute(bytes.inputStream()).sha256Hex
            val release = LatestRelease("0.1.5", server.url("/a.apk").toString(), hex)
            val dir = File(tempFolder.newFolder(), "updates")
            server.enqueue(MockResponse().setBody(Buffer().write(bytes, 0, 90_000)))
            server.enqueue(MockResponse().setResponseCode(404))
            server.enqueue(MockResponse().setBody(Buffer().write(bytes)))

            repeat(2) {
                val err = runCatching { downloadReleaseApk(OkHttpClient(), release, dir) {} }.exceptionOrNull()
                assertTrue("a cut-off file or HTTP 404 must be an IOException, got $err", err is IOException)
                assertTrue("nothing half-written stays", dir.listFiles().orEmpty().isEmpty())
            }
            val percents = mutableListOf<Int>()
            val apk = downloadReleaseApk(OkHttpClient(), release, dir) { percents += it }
            assertArrayEquals(bytes, apk.readBytes())
            assertEquals(100, percents.last())
            assertEquals(percents.sorted(), percents)

            assertEquals(apk, downloadReleaseApk(OkHttpClient(), release, dir) {})
            assertEquals("The whole file is used as it is", 3, server.requestCount)
        }
    }

    private val v015 = LatestRelease("0.1.5", "$RELEASES_URL/download/v0.1.5/shizuku.apk", "00")
    private val calls = mutableListOf<String>()
    private val problems = mutableListOf<String>()

    private fun TestScope.reminder(
        store: ShizukuConfigStore = newStore(),
        installed: String = "0.1.4",
        download: suspend (LatestRelease, (Int) -> Unit) -> File = { release, _ ->
            calls += "download ${release.tagName}"
            File("x.apk")
        },
        latest: suspend () -> LatestRelease,
    ) = UpdateReminder(
        configStore = store,
        scope = this,
        source = ReleaseSource(latest, download, install = { calls += "install" }, clear = { calls += "clear" }),
        installedVersion = installed,
        onProblem = { problems += it },
    )

    @Test
    fun theNewestReleaseIsReadFromItsChecksumFileNotTheRateLimitedApi() = runTest {
        withServer { server ->
            val sha = "0123456789abcdef".repeat(4)
            server.enqueue(MockResponse().setBody("$sha  shizuku-android-0.1.10-signed.apk\n"))
            val releases = server.url("/releases").toString()
            assertEquals(
                LatestRelease("0.1.10", "$releases/download/v0.1.10/shizuku-android-0.1.10-signed.apk", sha),
                fetchLatestRelease(OkHttpClient(), releases),
            )
            val recorded = server.takeRequest()
            assertEquals("/releases/latest/download/SHA256SUMS.txt", recorded.path)
            assertEquals("Shizuku-Android", recorded.getHeader("User-Agent"))
        }
        assertTrue(RELEASES_URL, RELEASES_URL.startsWith("https://github.com/"))
    }

    @Test
    fun fetchRejectsUnreadableBodyAndTellsARefusalFromAnythingElse() = runTest {
        withServer { server ->
            server.enqueue(MockResponse().setBody("<html>sign in to this wifi</html>"))
            server.enqueue(MockResponse().setBody("${"0".repeat(64)}  ../../evil.apk"))
            server.enqueue(MockResponse().setResponseCode(403))
            val url = server.url("/releases").toString()

            repeat(2) {
                val err = runCatching { fetchLatestRelease(OkHttpClient(), url) }.exceptionOrNull()
                assertTrue("unreadable release must be rejected, got $err", err is IllegalArgumentException)
            }
            val err = runCatching { fetchLatestRelease(OkHttpClient(), url) }.exceptionOrNull()
            assertEquals(403, (err as? GitHubRefusedException)?.code)
        }
    }

    @Test
    fun aRefusalIsNotCalledAMissingConnection() = runTest {
        for ((failure, words) in listOf(GitHubRefusedException(403) to "拒绝", IOException("offline") to "连不上")) {
            problems.clear()
            reminder(latest = { throw failure }).proceed()!!.join()
            assertTrue("$problems", problems.single().contains(words))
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
