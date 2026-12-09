package app.shizuku.gallery.ui.gallery

import app.shizuku.gallery.core.network.AdminMediaDto
import app.shizuku.gallery.core.network.ShizukuApiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Throwing pictures away, changing one's mind, and the bin itself. Part of [GalleryController], same state. */
class TrashActions internal constructor(
    private val apiClient: ShizukuApiClient,
    private val state: MutableStateFlow<GalleryUiState>,
    private val scope: CoroutineScope,
    private val change: (failed: String, block: suspend () -> Unit) -> Unit,
    private val onWallChanged: () -> Unit,
    private val onCountsChanged: () -> Unit,
    private val onWallItemsTrashed: (Set<String>) -> Unit = {},
    private val onWallCacheInvalidated: () -> Unit = {},
) {
    /** The pictures last thrown away, each with its place on the wall it was taken from. */
    private var removed: List<IndexedValue<AdminMediaDto>> = emptyList()
    private var removedFrom: LoadedWall? = null
    private var loadJob: Job? = null

    fun throwAway(ids: Set<String>) {
        if (ids.isEmpty() || state.value.isMutating) {
            return
        }
        change("移入回收站失败") {
            apiClient.batchTrash(ids.toList())
            onWallItemsTrashed(ids)
            state.update { current ->
                removed = current.mediaItems.withIndex().filter { it.value.id in ids }
                removedFrom = current.loaded
                val left = current.mediaItems.filterNot { it.id in ids }
                val viewed = current.viewerMediaId
                current.copy(
                    selectedMediaIds = emptySet(),
                    selectingNone = false,
                    mediaItems = left,
                    // The viewer moves on to the picture that takes the empty place, or closes with the last one.
                    viewerMediaId = if (viewed in ids) {
                        left.getOrNull(current.viewerIndex.coerceAtMost(left.lastIndex))?.id
                    } else {
                        viewed
                    },
                    feedback = UiFeedback(
                        message = if (ids.size == 1) "已移入回收站" else "已将 ${ids.size} 张图片移入回收站",
                        canUndo = true,
                    ),
                )
            }
            onCountsChanged()
        }
    }

    fun undo() {
        val back = removed
        if (back.isEmpty()) {
            return
        }
        removed = emptyList()
        state.update { it.copy(feedback = null) }
        change("恢复失败，图片还在回收站里") {
            apiClient.batchRestore(back.map { it.value.id })
            onWallCacheInvalidated()
            state.update { current ->
                if (current.loaded != removedFrom) {
                    return@update current
                }
                val items = current.mediaItems.toMutableList()
                back.filter { gone -> items.none { it.id == gone.value.id } }
                    .forEach { items.add(it.index.coerceAtMost(items.size), it.value) }
                current.copy(mediaItems = items)
            }
            onCountsChanged()
        }
    }

    fun open() {
        state.update { it.copy(showTrash = true, trash = TrashUiState()) }
        load()
    }

    fun close() {
        loadJob?.cancel()
        loadJob = null
        state.update { it.copy(showTrash = false) }
    }

    fun load() {
        loadJob?.cancel()
        loadJob = scope.launch {
            state.update { it.copy(trash = it.trash.copy(loading = true, error = null)) }
            try {
                val items = mutableListOf<AdminMediaDto>()
                var cursor: String? = null
                do {
                    val page = apiClient.listMedia(trash = "only", cursor = cursor, limit = PAGE_LIMIT)
                    items += page.items
                    cursor = page.nextCursor
                } while (cursor != null)
                state.update { it.copy(trash = TrashUiState(items = items, loading = false)) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                state.update {
                    it.copy(trash = it.trash.copy(loading = false, error = err.message ?: "回收站没加载出来"))
                }
            }
        }
    }

    fun restore(ids: Set<String>) = empty(ids, "恢复失败", "已恢复 ${ids.size} 张图片") {
        apiClient.batchRestore(ids.toList())
        onWallCacheInvalidated()
        onWallChanged()
    }

    fun purge(ids: Set<String>) = empty(ids, "彻底删除失败", "已彻底删除 ${ids.size} 张图片") {
        apiClient.batchPurge(ids.toList())
    }

    private fun empty(ids: Set<String>, failed: String, done: String, block: suspend () -> Unit) {
        if (ids.isEmpty() || state.value.isMutating) {
            return
        }
        change(failed) {
            block()
            state.update { current ->
                current.copy(
                    trash = current.trash.copy(items = current.trash.items.filterNot { it.id in ids }),
                    feedback = UiFeedback(done),
                )
            }
        }
    }

    private companion object {
        const val PAGE_LIMIT = 100
    }
}
