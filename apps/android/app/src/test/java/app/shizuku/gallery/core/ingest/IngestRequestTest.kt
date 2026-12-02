package app.shizuku.gallery.core.ingest

import app.shizuku.gallery.core.queue.UploadQueueKind
import app.shizuku.gallery.core.queue.UploadQueueStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class IngestRequestTest {
    @Test
    fun localImagesMapsMultiUriRequestWithDefaultPrivateVisibilityAndDeduplicatedMetadata() {
        val request = IngestRequest.LocalImages(
            uris = listOf("content://media/1", "content://media/2"),
            sourceUrl = "https://example.com/post/42",
            sourceApp = "com.example.browser",
            collectionIds = listOf("col_a", "col_a", "col_b"),
            tags = listOf("海报", " 建筑 ", "海报"),
            note = "  灵感参考  ",
        )

        var seq = 0
        val entities = IngestRequestMapper.toPendingEntities(
            request = request,
            nowMs = 1_700_000_000_000L,
            idFactory = { "up_${++seq}" },
        )

        assertEquals(2, entities.size)
        assertEquals("up_1", entities[0].id)
        assertEquals("up_2", entities[1].id)
        assertEquals(UploadQueueKind.LOCAL_IMAGE, entities[0].ingestKind)
        assertEquals("content://media/1", entities[0].localUri)
        assertNull(entities[0].remoteUrl)
        assertEquals("private", entities[0].visibility)
        assertEquals("灵感参考", entities[0].note)
        assertEquals(UploadQueueStatus.PENDING, entities[0].status)
        assertEquals(listOf("col_a", "col_b"), IngestRequestMapper.decodeStringList(entities[0].collectionIdsJson))
        assertEquals(listOf("海报", "建筑"), IngestRequestMapper.decodeStringList(entities[0].tagsJson))
    }

    @Test
    fun remoteUrlMapsToReservedV2QueueEntityAndApiPayload() {
        val request = IngestRequest.RemoteUrl(
            url = "https://example.com/gallery/photo.webp",
            collectionIds = listOf("col_1"),
            tags = listOf("v2"),
            note = "Future capture",
            visibility = MediaVisibility.PUBLIC,
        )

        val apiPayload = request.toRemoteUrlIngestRequest()
        assertEquals("https://example.com/gallery/photo.webp", apiPayload.url)
        assertEquals("public", apiPayload.visibility)
        assertEquals(listOf("col_1"), apiPayload.collectionIds)

        val entities = IngestRequestMapper.toPendingEntities(
            request = request,
            nowMs = 1_700_000_000_000L,
            idFactory = { "v2_1" },
        )
        assertEquals(1, entities.size)
        assertEquals(UploadQueueKind.REMOTE_URL, entities.first().ingestKind)
        assertNull(entities.first().localUri)
        assertEquals("https://example.com/gallery/photo.webp", entities.first().remoteUrl)
        assertEquals("public", entities.first().visibility)
    }

    @Test(expected = IllegalArgumentException::class)
    fun localImagesRejectsEmptyUriList() {
        IngestRequest.LocalImages(uris = emptyList())
    }

    @Test(expected = IllegalArgumentException::class)
    fun remoteUrlRejectsInvalidScheme() {
        IngestRequest.RemoteUrl(url = "content://media/1")
    }
}
