package dev.mushroomhollow.music.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import android.content.Intent
import dev.mushroomhollow.music.download.DownloadQueue
import dev.mushroomhollow.music.service.DownloadService
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.GlobalScope
import kotlinx.coroutines.launch

/**
 * Reusable Download All / Download Missing / Downloading button.
 *
 * Generic over the item type so albums (Track), playlists (Track), podcast
 * episodes (PodcastEpisode) and audiobook files (BookFile) all reuse it.
 *
 * Handles scanning downloaded state, building batch items, running the
 * download loop, and keeping the button label live as progress comes in.
 *
 * @param items               The list of items to download.
 * @param itemId              Server id of an item (DownloadQueue keying).
 * @param queueTitle          Display title for the queue screen row.
 * @param queueArtist         Artist-group label for the queue screen; falls
 *                            back to [batchArtistName] when null.
 * @param fileName            Generates the file name for an item.
 * @param isDownloaded        Whether a given item+fileName already exists on disk.
 * @param downloadTrack       Suspended function that downloads one item and calls
 *                            onProgress(0f..1f). Return true on success.
 *                            onError(String) is invoked with the failure reason.
 * @param batchArtistName     Artist label used in DownloadQueue.Item (album artist
 *                            or track artist for playlists).
 * @param batchAlbumTitle     Album/playlist label used in DownloadQueue.Item.
 */
@Composable
fun <T> DownloadAllButton(
    items: List<T>,
    itemId: (T) -> String,
    queueTitle: (T) -> String,
    queueArtist: (T) -> String?,
    fileName: (T) -> String,
    isDownloaded: (T, String) -> Boolean,
    downloadTrack: suspend (T, String, (Float) -> Unit, (String) -> Unit) -> Boolean,
    batchArtistName: String = "",
    batchAlbumTitle: String = "",
    modifier: Modifier = Modifier,
) {
    var isDownloading by remember { mutableStateOf(false) }
    var downloadCount by remember { mutableStateOf(0) }
    var downloadedSet by remember { mutableStateOf<Set<String>>(emptySet()) }
    val appContext = LocalContext.current.applicationContext

    val totalTracks = items.size
    val downloadedCount = downloadedSet.size
    val allDownloaded = totalTracks > 0 && downloadedCount >= totalTracks
    // Only QUEUED/DOWNLOADING items block the button — FAILED items can be
    // retried by tapping Download All again (mergeBatch re-queues them).
    val anyQueued = items.any { item ->
        DownloadQueue.items.any {
            it.id == itemId(item) &&
                (it.status == DownloadQueue.Status.QUEUED || it.status == DownloadQueue.Status.DOWNLOADING)
        }
    }

    val label = when {
        isDownloading -> "$downloadCount/$totalTracks"
        anyQueued -> "Downloading..."
        allDownloaded -> "Downloaded"
        downloadedCount > 0 -> "Download Missing ($downloadedCount/$totalTracks)"
        else -> "Download All"
    }

    // Scan downloaded state on mount / when items change
    LaunchedEffect(items) {
        if (items.isNotEmpty()) {
            downloadedSet = items.mapNotNull { item ->
                val fn = fileName(item)
                if (isDownloaded(item, fn)) fn else null
            }.toSet()
        }
    }

    OutlinedButton(
        onClick = {
            isDownloading = true
            downloadCount = 0
            @OptIn(DelicateCoroutinesApi::class)
            GlobalScope.launch {
                try {
                    // Only queue items that actually need downloading — items
                    // already on disk must NOT enter the queue, otherwise they
                    // linger as invisible COMPLETED items and keep the button
                    // stuck on "Downloading..." forever.
                    val batchItems = items
                        .filter { item -> !downloadedSet.contains(fileName(item)) }
                        .map { item ->
                            DownloadQueue.Item(
                                id = itemId(item),
                                title = queueTitle(item),
                                artistName = queueArtist(item) ?: batchArtistName,
                                albumTitle = batchAlbumTitle,
                                fileName = fileName(item)
                            )
                        }
                    DownloadQueue.mergeBatch(batchItems)

                    // Foreground service keeps the process + CPU awake so
                    // downloads survive screen-off / Doze. Stops itself when
                    // the queue drains.
                    if (batchItems.isNotEmpty()) {
                        appContext.startForegroundService(
                            Intent(appContext, DownloadService::class.java)
                        )
                    }

                    var count = 0
                    val newDownloaded = downloadedSet.toMutableSet()
                    items.forEach { item ->
                        val id = itemId(item)
                        val fn = fileName(item)
                        if (!newDownloaded.contains(fn)) {
                            // Deleted from the queue (item/group delete
                            // or Cancel All)? Skip — don't start a download
                            // for an item that is no longer queued.
                            if (!DownloadQueue.contains(id)) return@forEach
                            DownloadQueue.setDownloading(id)
                            var errorMsg: String? = null
                            val ok = downloadTrack(
                                item, fn,
                                { progress -> DownloadQueue.setProgress(id, progress) },
                                { errorMsg = it }
                            )
                            if (ok) {
                                count++
                                newDownloaded.add(fn)
                                DownloadQueue.setCompleted(id)
                            } else {
                                DownloadQueue.setFailed(id, errorMsg)
                            }
                        }
                        downloadCount = downloadedCount + count
                    }
                    downloadedSet = newDownloaded
                } catch (e: Exception) {
                    // Batch aborted mid-way — fail whatever is still queued so
                    // the queue screen and DownloadService don't hang on items
                    // that will never start.
                    DownloadQueue.items
                        .filter { it.status == DownloadQueue.Status.QUEUED || it.status == DownloadQueue.Status.DOWNLOADING }
                        .forEach { DownloadQueue.setFailed(it.id, e.message ?: "Download aborted") }
                }
                isDownloading = false
            }
        },
        modifier = modifier,
        shape = androidx.compose.foundation.shape.RoundedCornerShape(12.dp),
        enabled = !isDownloading && !allDownloaded && !anyQueued
    ) {
        if (isDownloading) {
            CircularProgressIndicator(
                modifier = Modifier.size(18.dp),
                strokeWidth = 2.dp,
                color = MaterialTheme.colorScheme.primary
            )
            Spacer(modifier = Modifier.width(6.dp))
        } else {
            Icon(Icons.Default.Download, contentDescription = null)
            Spacer(modifier = Modifier.width(8.dp))
        }
        Text(label)
    }
}
