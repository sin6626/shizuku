package app.shizuku.gallery.core.network

import app.shizuku.gallery.core.config.ShizukuConfig
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayInputStream

class ShizukuApiClientTest {
    private lateinit var server: MockWebServer
    private lateinit var apiClient: ShizukuApiClient

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val baseUrl = server.url("").toString().trimEnd('/')
        apiClient = ShizukuApiClient(
            configProvider = {
                ShizukuConfig(
                    serverBaseUrl = baseUrl,
                    apiToken = TEST_TOKEN,
                )
            },
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun sha256HasherComputesExpectedDigestAndRejectsOversizePayload() {
        val sample = "shizuku-image-bytes".toByteArray(Charsets.UTF_8)
        val hashed = Sha256Hasher.compute(ByteArrayInputStream(sample))
        assertEquals(sample.size.toLong(), hashed.sizeBytes)
        assertEquals(64, hashed.sha256Hex.length)

        try {
            Sha256Hasher.compute(ByteArrayInputStream(sample), maxBytes = 8L)
            fail("Expected PAYLOAD_TOO_LARGE when stream exceeds maxBytes")
        } catch (err: ShizukuApiException) {
            assertEquals(413, err.httpStatus)
            assertEquals("PAYLOAD_TOO_LARGE", err.code)
            assertFalse(err.isRetryable)
        }
    }

    @Test
    fun uploadsInitParsesDeduplicatedBranchAndAttachesBearerHeader() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"status":"deduplicated","media":$SAMPLE_MEDIA_JSON}"""),
        )

        val res = apiClient.uploadsInit(
            UploadInitRequest(
                sha256 = SAMPLE_SHA256,
                mimeType = "image/png",
                sizeBytes = 1024,
                visibility = "private",
            ),
        )

        assertTrue(res is UploadInitResponse.Deduplicated)
        assertEquals("01JSHIZUKU0000000000000001", (res as UploadInitResponse.Deduplicated).media.id)

        val recorded = server.takeRequest()
        assertEquals("POST", recorded.method)
        assertEquals("/api/v1/uploads/init", recorded.path)
        assertEquals("Bearer $TEST_TOKEN", recorded.getHeader("Authorization"))
    }

    @Test
    fun uploadsInitParsesRestoredBranch() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"status":"restored","media":$SAMPLE_MEDIA_JSON}"""),
        )

        val res = apiClient.uploadsInit(
            UploadInitRequest(
                sha256 = SAMPLE_SHA256,
                mimeType = "image/webp",
                sizeBytes = 2048,
            ),
        )

        assertTrue(res is UploadInitResponse.Restored)
        assertEquals("01JSHIZUKU0000000000000001", (res as UploadInitResponse.Restored).media.id)
    }

    @Test
    fun fullUploadPipelineSendsExplicitContentLengthWithoutLeakingBearerToPresignedPut() = runTest {
        val bytes = byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8)
        val hashed = Sha256Hasher.compute(ByteArrayInputStream(bytes))

        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "status": "upload_required",
                      "uploadId": "01JUP00000000000000000001",
                      "putUrl": "/_mock-s3/private/staging/01JUP00000000000000000001?sig=ok",
                      "expiresAt": 1900000000000,
                      "requiredHeaders": {
                        "content-type": "image/png",
                        "content-length": "${bytes.size}"
                      }
                    }
                    """.trimIndent(),
                ),
        )
        server.enqueue(MockResponse().setResponseCode(200))
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody("""{"media":$SAMPLE_MEDIA_JSON}"""),
        )

        val initRes = apiClient.uploadsInit(
            UploadInitRequest(
                sha256 = hashed.sha256Hex,
                mimeType = "image/png",
                sizeBytes = hashed.sizeBytes,
            ),
        )
        assertTrue(initRes is UploadInitResponse.UploadRequired)
        val required = initRes as UploadInitResponse.UploadRequired

        apiClient.putToPresignedUrl(
            putUrl = required.putUrl,
            contentType = required.requiredHeaders.contentType,
            contentLength = required.requiredHeaders.contentLength.toLong(),
            openStream = { ByteArrayInputStream(bytes) },
        )

        val completed = apiClient.uploadsComplete(
            UploadCompleteRequest(uploadId = required.uploadId, visibility = "private"),
        )
        assertEquals("01JSHIZUKU0000000000000001", completed.id)

        val reqInit = server.takeRequest()
        assertEquals("/api/v1/uploads/init", reqInit.path)
        assertEquals("Bearer $TEST_TOKEN", reqInit.getHeader("Authorization"))

        val reqPut = server.takeRequest()
        assertEquals("PUT", reqPut.method)
        assertEquals("/_mock-s3/private/staging/01JUP00000000000000000001?sig=ok", reqPut.path)
        assertEquals("image/png", reqPut.getHeader("Content-Type"))
        assertEquals(bytes.size.toString(), reqPut.getHeader("Content-Length"))
        assertNull("Presigned PUT must never include API Bearer token", reqPut.getHeader("Authorization"))
        assertEquals(bytes.size.toLong(), reqPut.bodySize)

        val reqComplete = server.takeRequest()
        assertEquals("POST", reqComplete.method)
        assertEquals("/api/v1/uploads/complete", reqComplete.path)
        assertEquals("Bearer $TEST_TOKEN", reqComplete.getHeader("Authorization"))
        assertTrue(reqComplete.body.readUtf8().contains("01JUP00000000000000000001"))
    }

    @Test
    fun clientBlocksUploadsLargerThan25MbBeforeNetworkCall() = runTest {
        try {
            apiClient.uploadsInit(
                UploadInitRequest(
                    sha256 = SAMPLE_SHA256,
                    mimeType = "image/jpeg",
                    sizeBytes = ShizukuApiConstants.MAX_UPLOAD_BYTES + 1L,
                ),
            )
            fail("Expected client-side 25MB limit enforcement")
        } catch (err: ShizukuApiException) {
            assertEquals(413, err.httpStatus)
            assertEquals("PAYLOAD_TOO_LARGE", err.code)
        }
        assertEquals(0, server.requestCount)
    }

    @Test
    fun listMediaCollectionsOcrAndV2IngestUrlFollowApiContract() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"items":[$SAMPLE_MEDIA_JSON],"nextCursor":"cur_2"}"""),
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "items": [
                        {
                          "id": "col_1",
                          "slug": "cobalt-study",
                          "name": "蓝白研究",
                          "description": "",
                          "visibility": "public",
                          "sortOrder": 0,
                          "mediaCount": 4,
                          "createdAt": 1700000000000,
                          "updatedAt": 1700000000000
                        }
                      ]
                    }
                    """.trimIndent(),
                ),
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"media":$SAMPLE_MEDIA_JSON}"""),
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(501)
                .setBody(
                    """{"error":{"code":"INGEST_URL_NOT_IMPLEMENTED","message":"V2 reserved"}}""",
                ),
        )

        val mediaPage = apiClient.listMedia(query = "发票", limit = 20)
        assertEquals(1, mediaPage.items.size)
        assertEquals("cur_2", mediaPage.nextCursor)

        val collections = apiClient.listCollections()
        assertEquals(1, collections.size)
        assertEquals("cobalt-study", collections.first().slug)

        val updated = apiClient.updateMediaOcr("01JSHIZUKU0000000000000001", "端侧 OCR 文本", "done")
        assertEquals("01JSHIZUKU0000000000000001", updated.id)

        try {
            apiClient.ingestRemoteUrl(RemoteUrlIngestRequest(url = "https://example.com/pic.png"))
            fail("Expected 501 INGEST_URL_NOT_IMPLEMENTED")
        } catch (err: ShizukuApiException) {
            assertEquals(501, err.httpStatus)
            assertEquals("INGEST_URL_NOT_IMPLEMENTED", err.code)
            assertFalse(err.isRetryable)
        }

        val reqList = server.takeRequest()
        assertTrue(reqList.path.orEmpty().startsWith("/api/v1/media?"))
        assertEquals("Bearer $TEST_TOKEN", reqList.getHeader("Authorization"))

        val reqCols = server.takeRequest()
        assertEquals("/api/v1/collections", reqCols.path)

        val reqOcr = server.takeRequest()
        assertEquals("PATCH", reqOcr.method)
        assertEquals("/api/v1/media/01JSHIZUKU0000000000000001/ocr", reqOcr.path)

        val reqV2 = server.takeRequest()
        assertEquals("POST", reqV2.method)
        assertEquals("/api/v1/ingest/url", reqV2.path)
    }

    private companion object {
        const val TEST_TOKEN = "shz_unit_test_secret_token"
        const val SAMPLE_SHA256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        const val SAMPLE_MEDIA_JSON = """
            {
              "id": "01JSHIZUKU0000000000000001",
              "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
              "mediaType": "image",
              "mimeType": "image/png",
              "sizeBytes": 1024,
              "width": 800,
              "height": 600,
              "thumbUrl": "https://cdn.example.com/thumbs/1.webp",
              "displayUrl": "https://cdn.example.com/display/1.webp",
              "thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI",
              "dominantColor": "#1D4ED8",
              "title": "Sample",
              "note": "Private note",
              "ocrText": "发票",
              "ocrStatus": "done",
              "visibility": "private",
              "publicSynced": false,
              "tags": ["design"],
              "collectionIds": ["col_1"],
              "createdAt": 1700000000000,
              "updatedAt": 1700000000000
            }
        """
    }
}
