package dev.mushroomhollow.music.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Album
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.DownloadDone
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.mushroomhollow.music.download.DownloadQueue

private data class QueueNav(
    val artist: String? = null,
    val album: String? = null
)

/** Grouping keys — blank artist/album from playlist downloads fall back to Unknown. */
private fun DownloadQueue.Item.artistKey(): String = artistName.ifBlank { "Unknown" }
private fun DownloadQueue.Item.albumKey(): String = albumTitle.ifBlank { "Unknown Album" }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DownloadQueueScreen(
    onNavigateBack: () -> Unit
) {
    val items = DownloadQueue.items
    val hasItems = items.isNotEmpty()
    val downloadingItems = DownloadQueue.downloadingItems
    val isActive = DownloadQueue.isActive
    var nav by remember { mutableStateOf(QueueNav()) }

    // Back walks up one breadcrumb level: album -> artist -> queue root.
    BackHandler(enabled = nav.artist != null) {
        nav = if (nav.album != null) QueueNav(artist = nav.artist) else QueueNav()
    }
    var errorItem by remember { mutableStateOf<DownloadQueue.Item?>(null) }

    // Error detail dialog — tap a failed item to see its exact failure reason.
    errorItem?.let { item ->
        AlertDialog(
            onDismissRequest = { errorItem = null },
            title = { Text("Download failed") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(item.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium)
                    Text(item.errorMessage ?: "Unknown error", style = MaterialTheme.typography.bodyMedium)
                }
            },
            confirmButton = {
                TextButton(onClick = { errorItem = null }) { Text("OK") }
            }
        )
    }

    Scaffold(
        topBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.surface)
                    .padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onNavigateBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back")
                }
                Text("Download Queue", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
            }
        }
    ) { padding ->
        if (!hasItems) {
            Box(modifier = Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Default.DownloadDone, contentDescription = null, modifier = Modifier.size(48.dp), tint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.3f))
                    Text("All downloads complete", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f))
                }
            }
        } else {
            Column(modifier = Modifier.fillMaxSize().padding(padding)) {
                // Summary bar
                Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, modifier = Modifier.fillMaxWidth()) {
                    Row(modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("${items.size} items", style = MaterialTheme.typography.bodySmall)
                        if (isActive) {
                            TextButton(onClick = { DownloadQueue.cancelAll() }) {
                                Text("Cancel All", color = MaterialTheme.colorScheme.error)
                            }
                        }
                    }
                }

                // Breadcrumb: Queue > Artist > Album
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    TextButton(
                        onClick = { nav = QueueNav() },
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                        modifier = Modifier.height(32.dp)
                    ) {
                        Text("Queue", fontWeight = if (nav.artist == null) FontWeight.Bold else FontWeight.Normal, style = MaterialTheme.typography.labelLarge)
                    }
                    if (nav.artist != null) {
                        Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
                        TextButton(
                            onClick = { nav = QueueNav(artist = nav.artist) },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                            modifier = Modifier.height(32.dp)
                        ) {
                            Text(nav.artist!!, fontWeight = if (nav.album == null) FontWeight.Bold else FontWeight.Normal, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    if (nav.album != null) {
                        Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
                        Text(nav.album!!, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
                    }
                }

                val currentArtist = nav.artist
                val currentAlbum = nav.album

                // If the drilled-in artist/album was deleted, pop back up.
                LaunchedEffect(items, nav) {
                    if (currentAlbum != null && items.none { it.artistKey() == currentArtist && it.albumKey() == currentAlbum }) {
                        nav = QueueNav(artist = currentArtist)
                    } else if (currentArtist != null && items.none { it.artistKey() == currentArtist }) {
                        nav = QueueNav()
                    }
                }

                LazyColumn(
                    modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    when {
                        // ── Album drill-down: tracks ──────────────────────
                        currentAlbum != null -> {
                            val albumItems = items.filter { it.artistKey() == currentArtist && it.albumKey() == currentAlbum }
                            items(albumItems, key = { it.id }) { item ->
                                QueueTrackRow(
                                    item = item,
                                    onShowError = { errorItem = it },
                                    onDelete = { DownloadQueue.cancel(item.id) }
                                )
                            }
                        }

                        // ── Artist drill-down: albums ─────────────────────
                        currentArtist != null -> {
                            val albums = items
                                .filter { it.artistKey() == currentArtist }
                                .groupBy { it.albumKey() }
                                .toSortedMap()
                            items(albums.keys.toList(), key = { it }) { album ->
                                val albumItems = albums[album] ?: emptyList()
                                AlbumQueueRow(
                                    album = album,
                                    trackCount = albumItems.size,
                                    failedCount = albumItems.count { it.status == DownloadQueue.Status.FAILED },
                                    onClick = { nav = QueueNav(artist = currentArtist, album = album) },
                                    onDelete = { DownloadQueue.cancelAlbum(currentArtist, album) }
                                )
                            }
                        }

                        // ── Root: active downloads + artists ──────────────
                        else -> {
                            if (downloadingItems.isNotEmpty()) {
                                item(key = "__downloading_header") {
                                    Text(
                                        "Downloading (${downloadingItems.size})",
                                        style = MaterialTheme.typography.titleSmall,
                                        fontWeight = FontWeight.Bold,
                                        color = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.padding(top = 12.dp, bottom = 4.dp)
                                    )
                                }
                                items(downloadingItems, key = { it.id }) { item ->
                                    ActiveDownloadCard(item = item)
                                }
                            }
                            val artists = items
                                .groupBy { it.artistKey() }
                                .toSortedMap()
                            items(artists.keys.toList(), key = { it }) { artist ->
                                val artistItems = artists[artist] ?: emptyList()
                                ArtistQueueRow(
                                    artist = artist,
                                    trackCount = artistItems.size,
                                    failedCount = artistItems.count { it.status == DownloadQueue.Status.FAILED },
                                    onClick = { nav = QueueNav(artist = artist) },
                                    onDelete = { DownloadQueue.cancelArtist(artist) }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

// ── Root rows ─────────────────────────────────────────────

@Composable
private fun ArtistQueueRow(artist: String, trackCount: Int, failedCount: Int, onClick: () -> Unit, onDelete: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        tonalElevation = 1.dp,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick)
    ) {
        Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Surface(modifier = Modifier.size(40.dp), shape = RoundedCornerShape(8.dp), color = MaterialTheme.colorScheme.primaryContainer) {
                Icon(Icons.Default.Person, contentDescription = null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.padding(8.dp))
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(artist, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    buildString {
                        append("$trackCount tracks")
                        if (failedCount > 0) append(" · $failedCount failed")
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = if (failedCount > 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)
                )
            }
            IconButton(onClick = onDelete, modifier = Modifier.size(32.dp)) {
                Icon(Icons.Default.Close, "Remove artist from queue", tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(18.dp))
            }
            Text("›", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f))
        }
    }
}

@Composable
private fun AlbumQueueRow(album: String, trackCount: Int, failedCount: Int, onClick: () -> Unit, onDelete: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        tonalElevation = 1.dp,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick)
    ) {
        Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Surface(modifier = Modifier.size(40.dp), shape = RoundedCornerShape(8.dp), color = MaterialTheme.colorScheme.secondaryContainer) {
                Icon(Icons.Default.Album, contentDescription = null, tint = MaterialTheme.colorScheme.onSecondaryContainer, modifier = Modifier.padding(8.dp))
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(album, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    buildString {
                        append("$trackCount tracks")
                        if (failedCount > 0) append(" · $failedCount failed")
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = if (failedCount > 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)
                )
            }
            IconButton(onClick = onDelete, modifier = Modifier.size(32.dp)) {
                Icon(Icons.Default.Close, "Remove album from queue", tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(18.dp))
            }
            Text("›", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f))
        }
    }
}

// ── Track row (album drill-down) ──────────────────────────

@Composable
private fun QueueTrackRow(item: DownloadQueue.Item, onShowError: (DownloadQueue.Item) -> Unit, onDelete: () -> Unit) {
    val isFailed = item.status == DownloadQueue.Status.FAILED || item.status == DownloadQueue.Status.CANCELLED
    val animatedProgress by animateFloatAsState(
        targetValue = item.progress,
        label = "queueTrackProgress"
    )

    Surface(
        shape = RoundedCornerShape(10.dp),
        tonalElevation = 1.dp,
        modifier = Modifier
            .fillMaxWidth()
            .then(if (isFailed) Modifier.clickable { onShowError(item) } else Modifier)
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                when (item.status) {
                    DownloadQueue.Status.DOWNLOADING -> Icon(Icons.Default.Download, "Downloading", tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
                    DownloadQueue.Status.FAILED, DownloadQueue.Status.CANCELLED -> Icon(Icons.Default.Error, "Failed", tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(20.dp))
                    else -> Icon(Icons.Default.Download, "Queued", tint = MaterialTheme.colorScheme.tertiary, modifier = Modifier.size(20.dp))
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(item.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        when (item.status) {
                            DownloadQueue.Status.DOWNLOADING -> "Downloading — ${(item.progress * 100).toInt()}%"
                            DownloadQueue.Status.FAILED -> item.errorMessage ?: "Unknown error"
                            DownloadQueue.Status.CANCELLED -> "Cancelled"
                            else -> "Queued"
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = when (item.status) {
                            DownloadQueue.Status.FAILED -> MaterialTheme.colorScheme.error
                            else -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)
                        },
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                // Delete from queue — available for every status (active, failed, queued).
                IconButton(onClick = onDelete, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Default.Close, "Remove from queue", tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(18.dp))
                }
            }
            if (item.status == DownloadQueue.Status.DOWNLOADING) {
                Spacer(modifier = Modifier.height(8.dp))
                LinearProgressIndicator(
                    progress = { animatedProgress },
                    modifier = Modifier.fillMaxWidth().height(4.dp),
                    color = MaterialTheme.colorScheme.primary,
                    trackColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.15f),
                )
            }
        }
    }
}

// ── Active card (root) ────────────────────────────────────

@Composable
private fun ActiveDownloadCard(item: DownloadQueue.Item) {
    val animatedProgress by animateFloatAsState(
        targetValue = item.progress,
        label = "downloadProgress"
    )

    Surface(
        shape = RoundedCornerShape(10.dp),
        tonalElevation = 2.dp,
        color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.3f),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(Icons.Default.Download, "Downloading", tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(item.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${item.artistName} · ${item.albumTitle}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                IconButton(onClick = { DownloadQueue.cancel(item.id) }, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Default.Close, "Cancel", tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(18.dp))
                }
            }

            Spacer(modifier = Modifier.height(8.dp))
            LinearProgressIndicator(
                progress = { animatedProgress },
                modifier = Modifier.fillMaxWidth().height(6.dp),
                color = MaterialTheme.colorScheme.primary,
                trackColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.15f),
            )
            Text(
                "${(item.progress * 100).toInt()}%",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f),
                modifier = Modifier.align(Alignment.End)
            )
        }
    }
}
