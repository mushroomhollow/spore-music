package dev.mushroomhollow.music.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.PlaylistAdd
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.mushroomhollow.music.data.model.Playlist
import dev.mushroomhollow.music.data.repository.MusicRepository
import dev.mushroomhollow.music.player.MusicPlayer
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlayerScreen(
    player: MusicPlayer,
    repository: MusicRepository,
    downloader: dev.mushroomhollow.music.download.OfflineDownloader,
    onDismiss: () -> Unit
) {
    var positionMs by remember { mutableStateOf(0L) }
    val isPlaying = player.isPlaying
    val durationMs = player.durationMs

    // ── Add-to-playlist picker ──
    var showPlaylistPicker by remember { mutableStateOf(false) }
    var pickerPlaylists by remember { mutableStateOf<List<Playlist>>(emptyList()) }
    var pickerLocalPlaylists by remember { mutableStateOf<List<dev.mushroomhollow.music.download.OfflineDownloader.LocalPlaylist>>(emptyList()) }
    var pickerLoading by remember { mutableStateOf(false) }
    var pickerMessage by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val isLocalQueue = player.currentTrackSource == "local"

    fun openPlaylistPicker() {
        if (player.currentTrackId == null) return
        pickerMessage = null
        pickerLoading = true
        showPlaylistPicker = true
        scope.launch {
            if (isLocalQueue) {
                try {
                    pickerLocalPlaylists = downloader.getLocalPlaylists()
                } catch (_: Exception) {
                    pickerMessage = "Could not load local playlists"
                }
            } else {
                try {
                    pickerPlaylists = repository.getPlaylists()
                } catch (_: Exception) {
                    pickerMessage = "Could not load playlists"
                }
            }
            pickerLoading = false
        }
    }

    fun addToPlaylist(playlist: Playlist) {
        val trackId = player.currentTrackId ?: return
        scope.launch {
            try {
                repository.addTrackToPlaylist(playlist.id, trackId)
                pickerMessage = "Added to \"${playlist.name}\""
            } catch (_: Exception) {
                pickerMessage = "Failed to add"
            }
        }
    }

    fun addToLocalPlaylist(name: String) {
        val trackId = player.currentTrackId ?: return
        scope.launch {
            try {
                downloader.linkToPlaylist(trackId, name)
                pickerMessage = "Added to \"$name\""
            } catch (_: Exception) {
                pickerMessage = "Failed to add"
            }
        }
    }

    // Update position periodically
    LaunchedEffect(isPlaying) {
        while (true) {
            positionMs = player.player.currentPosition
            delay(250)
            if (!player.isPlaying && positionMs >= player.durationMs - 500) break
        }
    }

    Scaffold(
        topBar = {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                color = MaterialTheme.colorScheme.surfaceContainerHigh
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Spacer(modifier = Modifier.weight(1f))
                    Row(
                        modifier = Modifier.clickable { onDismiss() },
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Now Playing", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        Spacer(modifier = Modifier.width(6.dp))
                        Icon(
                            Icons.Default.KeyboardArrowDown,
                            contentDescription = "Minimize",
                            modifier = Modifier.size(20.dp)
                        )
                    }
                    // Add-to-playlist pinned to the TOP-RIGHT of the Now Playing
                    // header. Hidden when the queue has no usable track id.
                    Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterEnd) {
                        if (player.currentTrackId != null && player.currentTrackSource != null) {
                            IconButton(onClick = { openPlaylistPicker() }) {
                                Icon(
                                    Icons.Default.PlaylistAdd,
                                    contentDescription = "Add to playlist",
                                    modifier = Modifier.size(24.dp)
                                )
                            }
                        }
                    }
                }
            }
        }
    ) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(horizontal = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Spacer(modifier = Modifier.height(24.dp))

            // Track info
            Text(
                player.currentTrackTitle ?: "Unknown",
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.Bold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.fillMaxWidth()
            )
            Text(
                player.currentTrackArtist ?: "",
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f),
                modifier = Modifier.fillMaxWidth()
            )

            Spacer(modifier = Modifier.height(8.dp))

            // Seekable progress slider — always rendered so the layout never
            // jumps while the next track's duration loads. The last known
            // duration is cached; the player reports TIME_UNSET (Long.MIN_VALUE)
            // briefly during a track transition, which is ignored.
            val displayDurationMs = remember { mutableStateOf(0L) }
            LaunchedEffect(durationMs) {
                if (durationMs > 0) displayDurationMs.value = durationMs
            }
            val progressMax = displayDurationMs.value.coerceAtLeast(1L).toFloat()
            Slider(
                value = positionMs.coerceIn(0L, progressMax.toLong()).toFloat(),
                onValueChange = { player.seekTo(it.toLong()) },
                valueRange = 0f..progressMax,
                modifier = Modifier.fillMaxWidth()
            )
            // Time labels
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(formatDuration(positionMs.coerceAtLeast(0L) / 1000.0), style = MaterialTheme.typography.bodySmall)
                Text(formatDuration(displayDurationMs.value / 1000.0), style = MaterialTheme.typography.bodySmall)
            }

            // Playback controls
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                IconButton(onClick = { player.playPrevious() }, modifier = Modifier.size(56.dp)) {
                    Icon(Icons.Default.SkipPrevious, contentDescription = "Previous", modifier = Modifier.size(36.dp))
                }
                FilledIconButton(
                    onClick = { player.togglePlayPause() },
                    modifier = Modifier.size(64.dp)
                ) {
                    Icon(
                        imageVector = if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                        contentDescription = if (isPlaying) "Pause" else "Play",
                        modifier = Modifier.size(36.dp)
                    )
                }
                IconButton(onClick = { player.playNext() }, modifier = Modifier.size(56.dp)) {
                    Icon(Icons.Default.SkipNext, contentDescription = "Next", modifier = Modifier.size(36.dp))
                }
            }

            Spacer(modifier = Modifier.height(16.dp))

            // Queue
            Text("Up Next", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Medium, modifier = Modifier.fillMaxWidth())
            LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                itemsIndexed(player.currentQueueTitles.take(50)) { index, title ->
                    val isCurrent = index == player.currentIndex
                    Surface(
                        color = if (isCurrent) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
                        shape = MaterialTheme.shapes.small,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            "${index + 1}. $title",
                            modifier = Modifier.padding(12.dp),
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = if (isCurrent) FontWeight.Bold else FontWeight.Normal,
                            color = if (isCurrent) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface
                        )
                    }
                }
            }
        }
    }

    // ── Playlist picker modal ──
    if (showPlaylistPicker) {
        AlertDialog(
            onDismissRequest = { showPlaylistPicker = false },
            title = { Text(if (isLocalQueue) "Add to Local Playlist" else "Add to Playlist") },
            text = {
                Column {
                    if (pickerLoading) {
                        Box(modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator()
                        }
                    } else if (isLocalQueue) {
                        // ── Local queue: device-downloaded playlists ──
                        if (pickerLocalPlaylists.isEmpty()) {
                            Text(
                                pickerMessage ?: "No local playlists yet — download songs from a playlist page.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f),
                                modifier = Modifier.padding(vertical = 12.dp)
                            )
                        } else {
                            pickerMessage?.let {
                                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(bottom = 8.dp))
                            }
                            LazyColumn(modifier = Modifier.heightIn(max = 320.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                itemsIndexed(pickerLocalPlaylists) { _, pl ->
                                    Surface(
                                        color = MaterialTheme.colorScheme.surface,
                                        shape = MaterialTheme.shapes.small,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clickable { addToLocalPlaylist(pl.name) }
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(12.dp),
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(pl.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                Text("${pl.tracks.size} tracks", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f))
                                            }
                                            Icon(Icons.Default.PlaylistAdd, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        // ── Server queue: remote playlists ──
                        if (pickerPlaylists.isEmpty()) {
                            Text(
                                pickerMessage ?: "No playlists yet — create one in the Playlists tab.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f),
                                modifier = Modifier.padding(vertical = 12.dp)
                            )
                        } else {
                            pickerMessage?.let {
                                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(bottom = 8.dp))
                            }
                            LazyColumn(modifier = Modifier.heightIn(max = 320.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                itemsIndexed(pickerPlaylists) { _, playlist ->
                                    Surface(
                                        color = MaterialTheme.colorScheme.surface,
                                        shape = MaterialTheme.shapes.small,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clickable { addToPlaylist(playlist) }
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(12.dp),
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(playlist.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                Text("${playlist.trackCount} tracks", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f))
                                            }
                                            Icon(Icons.Default.PlaylistAdd, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showPlaylistPicker = false }) { Text("Close") }
            }
        )
    }
}
