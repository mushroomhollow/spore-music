package dev.mushroomhollow.music.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.DownloadDone
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.mushroomhollow.music.data.api.CookieStore
import dev.mushroomhollow.music.data.model.Playlist
import dev.mushroomhollow.music.data.model.Track
import dev.mushroomhollow.music.data.repository.MusicRepository
import dev.mushroomhollow.music.download.DownloadQueue
import dev.mushroomhollow.music.download.OfflineDownloader
import dev.mushroomhollow.music.player.MusicPlayer
import kotlinx.coroutines.launch

@Composable
fun PlaylistsTab(
    repository: MusicRepository,
    player: MusicPlayer,
    downloader: OfflineDownloader,
    playlists: List<Playlist>,
    onCreatePlaylist: () -> Unit,
    onDeletePlaylist: (Playlist) -> Unit,
    drilldown: Drilldown.Playlist? = null,
    onDrilldownHandled: () -> Unit = {}
) {
    val scope = rememberCoroutineScope()
    var selectedPlaylist by remember { mutableStateOf<Playlist?>(null) }
    var selectedPlaylistTracks by remember { mutableStateOf<List<Track>>(emptyList()) }

    // Back steps out of a playlist's track list to the playlists list.
    BackHandler(enabled = selectedPlaylist != null) {
        selectedPlaylist = null
        selectedPlaylistTracks = emptyList()
    }

    LaunchedEffect(drilldown) {
        if (drilldown != null) {
            try {
                val detail = repository.getPlaylistDetail(drilldown.id)
                selectedPlaylist = detail.playlist
                selectedPlaylistTracks = detail.tracks
                    .filter { it.relativePath != null }
                    .sortedWith(compareBy<Track> { it.discNumber ?: 1 }.thenBy { it.trackNumber ?: 0 })
            } catch (_: Exception) { }
            onDrilldownHandled()
        }
    }

    // ── Breadcrumb ────────────────────────────────────────
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        TextButton(
            onClick = { selectedPlaylist = null; selectedPlaylistTracks = emptyList() },
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
            modifier = Modifier.height(32.dp)
        ) {
            Text("Playlists", fontWeight = if (selectedPlaylist == null) FontWeight.Bold else FontWeight.Normal, style = MaterialTheme.typography.labelLarge)
        }
        selectedPlaylist?.let { pl ->
            Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
            Text(pl.name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
        }
    }

    if (selectedPlaylist == null) {
        PlaylistListView(playlists, onCreatePlaylist, onDeletePlaylist) { playlist ->
            scope.launch {
                try {
                    val detail = repository.getPlaylistDetail(playlist.id)
                    selectedPlaylist = detail.playlist
                    selectedPlaylistTracks = detail.tracks
                        .filter { it.relativePath != null }
                        .sortedWith(compareBy<Track> { it.discNumber ?: 1 }.thenBy { it.trackNumber ?: 0 })
                } catch (_: Exception) { }
            }
        }
    } else {
        PlaylistTracksView(selectedPlaylist!!, selectedPlaylistTracks, repository, player, downloader)
    }
}

@Composable
private fun PlaylistListView(
    playlists: List<Playlist>,
    onCreatePlaylist: () -> Unit,
    onDeletePlaylist: (Playlist) -> Unit,
    onPlaylistClick: (Playlist) -> Unit
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        item {
            Row(modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Playlists", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.weight(1f))
                IconButton(onClick = onCreatePlaylist) { Icon(Icons.Default.Add, contentDescription = "Create playlist", tint = MaterialTheme.colorScheme.primary) }
            }
        }
        if (playlists.isEmpty()) {
            item { Box(modifier = Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) { Text("No playlists yet", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)) } }
        } else {
            items(playlists, key = { it.id }) { playlist ->
                var showMenu by remember { mutableStateOf(false) }
                MediaTile(
                    name = playlist.name,
                    subtitle = "${playlist.trackCount} tracks",
                    onClick = { onPlaylistClick(playlist) },
                    trailing = {
                        Box {
                            IconButton(onClick = { showMenu = true }) {
                                Icon(Icons.Default.MoreVert, contentDescription = "Playlist options")
                            }
                            DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                                DropdownMenuItem(
                                    text = { Text("Delete Playlist", color = MaterialTheme.colorScheme.error) },
                                    onClick = { showMenu = false; onDeletePlaylist(playlist) },
                                    leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) }
                                )
                            }
                        }
                    }
                )
            }
        }
    }
}

@Composable
private fun PlaylistTracksView(
    playlist: Playlist,
    tracks: List<Track>,
    repository: MusicRepository,
    player: MusicPlayer,
    downloader: OfflineDownloader
) {
    val plName = playlist.name
    val scope = rememberCoroutineScope()

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        item {
            Column(modifier = Modifier.padding(vertical = 12.dp)) {
                Text(playlist.name, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                Text("${tracks.size} tracks", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f))
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        val urls = tracks.map { downloader.resolveUri(it, repository.streamUrl(it.id)) }
                        if (urls.isNotEmpty()) player.playWithMetadata(urls, tracks)
                    },
                    modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.Default.PlayArrow, contentDescription = null)
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Play All")
                }
                OutlinedButton(
                    onClick = {
                        scope.launch {
                            try {
                                // Server-ordered (shuffle = true): nothing here permutes.
                                val detail = repository.getPlaylistDetail(playlist.id, shuffle = true)
                                val shuffled = detail.tracks
                                val urls = shuffled.map { downloader.resolveUri(it, repository.streamUrl(it.id)) }
                                if (urls.isNotEmpty()) player.playWithMetadata(urls, shuffled)
                            } catch (_: Exception) { }
                        }
                    },
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)
                ) {
                    Icon(Icons.Default.Shuffle, contentDescription = "Shuffle this playlist")
                }
                DownloadAllButton(
                    items = tracks,
                    itemId = { it.id },
                    queueTitle = { it.title },
                    queueArtist = { it.artistName },
                    fileName = { track -> "${track.title.replace("/", "_").replace("\\", "_")}.mp3" },
                    isDownloaded = { track, _ ->
                        // A playlist song counts as done only when its file is
                        // downloaded AND it's linked into the local playlist's
                        // DB — tracks downloaded via the album or individually
                        // also need the playlist_members row.
                        downloader.isTrackDownloaded(track.id) && downloader.isInPlaylist(track.id, plName)
                    },
                    downloadTrack = { track, fn, onProgress, onError ->
                        if (downloader.isTrackDownloaded(track.id)) {
                            // File already on disk (album/individual download) —
                            // just link it into the local playlist, no re-download.
                            downloader.linkToPlaylist(track.id, plName)
                            return@DownloadAllButton true
                        }
                        val album = track.albumTitle ?: plName
                        val coverUrl = track.albumId?.let { repository.imageUrl("album", it) }
                        val artistImageUrl = track.artistId?.let { repository.imageUrl("artist", it) }
                        val (ok, _) = downloader.downloadTrack(
                            repository.streamUrl(track.id), fn, track.artistName ?: "", album, CookieStore.cookieHeader, track, coverUrl, artistImageUrl, onProgress, onError
                        ) { call ->
                            // Register the live Call immediately so a queue
                            // delete can cancel this download mid-flight.
                            DownloadQueue.items.find { it.id == track.id }?.call = call
                        }
                        if (ok) downloader.linkToPlaylist(track.id, plName)
                        ok
                    },
                    batchArtistName = "",
                    batchAlbumTitle = plName,
                    modifier = Modifier.weight(1f)
                )
            }
        }
        items(tracks) { track ->
            val trackNum = tracks.indexOf(track) + 1
            val queueItem = DownloadQueue.items.find { it.id == track.id }
            val isDownloading = queueItem?.status == DownloadQueue.Status.DOWNLOADING
            val isQueued = queueItem?.status == DownloadQueue.Status.QUEUED
            val isAlreadyDownloaded = !isDownloading && !isQueued && run {
                downloader.isTrackDownloaded(track.id)
            }

            Surface(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(8.dp), tonalElevation = 1.dp) {
                Column {
                    Row(
                        modifier = Modifier.clickable {
                            val urls = tracks.map { downloader.resolveUri(it, repository.streamUrl(it.id)) }
                            val startIndex = tracks.indexOf(track)
                            if (urls.isNotEmpty()) player.playWithMetadata(urls, tracks, startIndex)
                        }.padding(start = 12.dp, end = 12.dp, top = if (isDownloading) 4.dp else 12.dp, bottom = 12.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Text("$trackNum", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), modifier = Modifier.width(24.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(track.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (track.artistName != null) Text(track.artistName, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f))
                        }
                        if (isAlreadyDownloaded) {
                            Icon(Icons.Default.DownloadDone, contentDescription = "Downloaded", modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.primary)
                        } else if (isQueued) {
                            Icon(Icons.Default.Download, contentDescription = "Queued", modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.3f))
                        }
                        if (track.durationSeconds != null) {
                            Text("${track.durationSeconds.toInt() / 60}:${(track.durationSeconds.toInt() % 60).toString().padStart(2, '0')}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f))
                        }
                    }
                    if (isDownloading) {
                        LinearProgressIndicator(
                            progress = { queueItem!!.progress.coerceIn(0f, 1f) },
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = 8.dp).height(3.dp),
                            color = MaterialTheme.colorScheme.primary,
                            trackColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.15f),
                        )
                    }
                }
            }
        }
    }
}
