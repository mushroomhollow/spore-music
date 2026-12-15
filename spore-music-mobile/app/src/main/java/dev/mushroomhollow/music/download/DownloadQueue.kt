package dev.mushroomhollow.music.download

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import okhttp3.Call

/** Tracks active downloads across the app so the queue screen can show progress. */
object DownloadQueue {

    enum class Status { QUEUED, DOWNLOADING, COMPLETED, FAILED, CANCELLED }

    class Item(
        val id: String,          // track ID
        val title: String,
        val artistName: String,
        val albumTitle: String,
        val fileName: String,
        var status: Status = Status.QUEUED,
        /** Mutable reference so OkHttp can cancel the in-flight request. */
        var call: Call? = null,
        /** Human-readable failure reason, set when status becomes FAILED. */
        var errorMessage: String? = null,
    ) {
        /** Download progress 0.0 to 1.0 — observable by Compose. */
        var progress by mutableFloatStateOf(0f)
    }

    var items by mutableStateOf<List<Item>>(emptyList())
        private set

    private val activeItems = mutableListOf<Item>()

    private fun publish() {
        items = activeItems.toList()
    }

    /** Update download progress for the active download.  [progress] is 0.0 – 1.0. */
    fun setProgress(id: String, progress: Float) {
        val item = activeItems.find { it.id == id } ?: return
        item.progress = progress.coerceIn(0f, 1f)
    }

    /**
     * Merge a batch of downloads into the queue — existing items are kept, so
     * starting downloads for another album appends instead of wiping the
     * current queue. Items already QUEUED/DOWNLOADING are left untouched;
     * FAILED/CANCELLED items in the new batch are re-queued (retry).
     */
    fun mergeBatch(tracks: List<Item>) {
        val existing = activeItems.associateBy { it.id }
        tracks.forEach { newItem ->
            val old = existing[newItem.id]
            when {
                old == null -> activeItems.add(newItem)
                old.status == Status.FAILED || old.status == Status.CANCELLED -> {
                    old.status = Status.QUEUED
                    old.errorMessage = null
                    old.progress = 0f
                }
                // QUEUED/DOWNLOADING — keep as-is, no duplicate
            }
        }
        publish()
    }

    /** Mark a track as actively downloading. */
    fun setDownloading(id: String) {
        val item = activeItems.find { it.id == id } ?: return
        item.status = Status.DOWNLOADING
        item.progress = 0f
        publish()
    }

    /** Mark a track as completed and remove it from the queue. */
    fun setCompleted(id: String) {
        val item = activeItems.find { it.id == id } ?: return
        item.status = Status.COMPLETED
        item.progress = 1f
        activeItems.removeAll { it.id == id }
        publish()
    }

    /** Mark a track as failed, keeping the item in the queue with the reason. */
    fun setFailed(id: String, errorMessage: String? = null) {
        val item = activeItems.find { it.id == id } ?: return
        item.status = Status.FAILED
        item.errorMessage = errorMessage
        publish()
    }

    /** Cancel a specific download. Removes it from the active list entirely. */
    fun cancel(id: String) {
        val item = activeItems.find { it.id == id }
        item?.call?.cancel()
        activeItems.removeAll { it.id == id }
        publish()
    }

    /** Remove every item for an artist from the queue (cancels in-flight calls). */
    fun cancelArtist(artistKey: String) {
        val doomed = activeItems.filter { it.artistName.ifBlank { "Unknown" } == artistKey }
        doomed.forEach { it.call?.cancel() }
        activeItems.removeAll(doomed.toSet())
        publish()
    }

    /** Remove every item for one album of an artist from the queue. */
    fun cancelAlbum(artistKey: String, albumKey: String) {
        val doomed = activeItems.filter {
            it.artistName.ifBlank { "Unknown" } == artistKey &&
                it.albumTitle.ifBlank { "Unknown Album" } == albumKey
        }
        doomed.forEach { it.call?.cancel() }
        activeItems.removeAll(doomed.toSet())
        publish()
    }

    /** Cancel all active downloads. */
    fun cancelAll() {
        activeItems.forEach { it.call?.cancel() }
        activeItems.clear()
        publish()
    }

    /** True if an item with this id is still in the queue. */
    fun contains(id: String): Boolean = activeItems.any { it.id == id }

    /** True if any item is still queued or downloading. */
    val isActive: Boolean get() = items.any { it.status == Status.QUEUED || it.status == Status.DOWNLOADING }

    /** All items currently being downloaded (parallel batches → multiple). */
    val downloadingItems: List<Item> get() = items.filter { it.status == Status.DOWNLOADING }
}
