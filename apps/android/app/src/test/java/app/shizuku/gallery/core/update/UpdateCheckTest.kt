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

        val later = reminder(store, latest = { v015.copy(tagName = "v0.1.6") })
        later.checkQuietly()!!.join()
        assertTrue(later.state.value.showsRow)
    }

    @Test
    fun olderOrEqualReleaseIsCurrentAndClearsTheOldDownload() = runTest {
        for (tag in listOf("v0.1.4", "v0.1.3")) {
            calls.clear()
            val reminder = reminder(latest = { v015.copy(tagName = tag) }, installed = "0.1.4-debug")
            reminder.checkQuietly()!!.join()
            assertEquals(tag, UpdateState(UpdateStep.CURRENT), reminder.state.value)
            assertEquals(listOf("clear"), calls)
        }
    }

    @Test
    fun aFailedLookIsSilentAtTheStartAndSaidWhenAskedFor() = runTest {
        val failures = listOf<suspend () -> LatestRelease>(
            { throw IOException("offline") },
            { throw IllegalArgumentException("unreadable body") },
            { v015.copy(tagName = "latest") },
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
    fun theDownloadIsCheckedAgainstGitHubsDigestAndNotFetchedTwice() = runTest {
        withServer { server ->
            val bytes = ByteArray(200_000) { (it % 251).toByte() }
            val hex = Sha256Hasher.compute(bytes.inputStream()).sha256Hex
            val release = LatestRelease(
                "v0.1.5",
                listOf(ReleaseAsset("shizuku.apk", server.url("/a.apk").toString(), bytes.size.toLong(), "sha256:$hex")),
            )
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

    private val v015 = LatestRelease(
        "v0.1.5",
        listOf(ReleaseAsset("shizuku-android-0.1.5-signed.apk", "$DOWNLOADS/v0.1.5/shizuku.apk", 5, "sha256:00")),
    )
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

    private fun releaseJson(apkUrl: String) =
        """{"tag_name":"v0.1.5","name":"x","assets":[
            {"name":"SHA256SUMS.txt","browser_download_url":"$DOWNLOADS/v0.1.5/SHA256SUMS.txt","size":99,"digest":"sha256:01"},
            {"name":"shizuku-android-0.1.5-signed.apk","browser_download_url":"$apkUrl","size":5,"digest":"sha256:02"}]}"""

    @Test
    fun fetchSendsGitHubHeadersAndFindsTheApk() = runTest {
        withServer { server ->
            server.enqueue(MockResponse().setBody(releaseJson("$DOWNLOADS/v0.1.5/shizuku.apk")))
            val release = fetchLatestRelease(OkHttpClient(), server.url("/latest").toString())
            assertEquals("0.1.5", release.version)
            assertEquals("$DOWNLOADS/v0.1.5/shizuku.apk", release.apk?.url)
            val recorded = server.takeRequest()
            assertEquals("application/vnd.github+json", recorded.getHeader("Accept"))
            assertEquals("Shizuku-Android", recorded.getHeader("User-Agent"))
        }
    }

    @Test
    fun fetchRejectsUnreadableBodyAndRaisesIOExceptionOnHttpError() = runTest {
        withServer { server ->
            server.enqueue(MockResponse().setBody("""{"message":"Not Found"}"""))
            server.enqueue(MockResponse().setBody("""{"tag_name":"v0.1.5","assets":[]}"""))
            server.enqueue(MockResponse().setBody(releaseJson("https://evil.example/x.apk")))
            server.enqueue(MockResponse().setResponseCode(503))
            val url = server.url("/latest").toString()

            repeat(3) {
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

    private companion object {
        const val DOWNLOADS = "https://github.com/sin6626/shizuku/releases/download"
    }
}
