package dev.mushroomhollow.music.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import dev.mushroomhollow.music.data.model.FavoriteAlbum
import dev.mushroomhollow.music.data.model.FavoriteTrack
import dev.mushroomhollow.music.data.model.FavoritesResponse
import dev.mushroomhollow.music.data.model.Playlist
import dev.mushroomhollow.music.data.model.RecentItem
import dev.mushroomhollow.music.data.repository.MusicRepository
import dev.mushroomhollow.music.player.MusicPlayer

/**
 * Home dashboard sub-tab — web-style sections mirroring the web DashboardPage:
 * Recently Played, Favorites, and Playlists as full-width MediaTile rows.
 */
@Composable
fun HomeDashboardView(
    repository: MusicRepository,
    player: MusicPlayer,
    scope: kotlinx.coroutines.CoroutineScope,
    recentItems: List<RecentItem>,
    favorites: FavoritesResponse,
    playlists: List<Playlist>,
    onOpenAlbum: (String) -> Unit,
    onOpenPlaylist: (String) -> Unit
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        // ── Shuffle Play ──────────────────────────────────────
        // Every tap fetches a fresh random sample from the whole library
        // and starts it — tapping again generates a new list.
        item {
            var shuffling by remember { mutableStateOf(false) }
            Button(
                onClick = {
                    if (shuffling) return@Button
                    shuffling = true
                    scope.launch {
                        try {
                            val sample = repository.fetchRandomTracks(50)
                            val playable = sample.filter { it.relativePath != null }
                            if (playable.isNotEmpty()) {
                                player.playWithMetadata(
                                    playable.map { repository.streamUrl(it.id) },
                                    playable
                                )
                            }
                        } catch (_: Exception) { }
                        shuffling = false
                    }
                },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                enabled = !shuffling
            ) {
                Icon(Icons.Default.Shuffle, contentDescription = null)
                Spacer(modifier = Modifier.width(8.dp))
                Text(if (shuffling) "Shuffling..." else "Shuffle Play")
            }
        }

        // ── Recently Played ────────────────────────────────────
        if (recentItems.isNotEmpty()) {
            item { SectionTitle("Recently Played") }
            items(recentItems.take(6)) { item ->
                val coverUrl = when (item.type) {
                    "album" -> if (item.hasCoverArt) repository.imageUrl("album", item.id) else null
                    "track" -> if (item.hasCoverArt && item.trackAlbumId != null) repository.imageUrl("album", item.trackAlbumId) else null
                    else -> null
                }
                MediaTile(
                    name = item.name,
                    subtitle = item.artistName,
                    coverUrl = coverUrl,
                    hasCover = coverUrl != null,
                    onClick = {
                        when (item.type) {
                            "album" -> onOpenAlbum(item.id)
                            "playlist" -> onOpenPlaylist(item.id)
                            else -> playTrack(repository, player, item.id, item.name, item.artistName)
                        }
                    }
                )
            }
        }

        // ── Favorites ──────────────────────────────────────────
        if (favorites.albums.isNotEmpty() || favorites.tracks.isNotEmpty()) {
            item { SectionTitle("Favorites") }
            items(favorites.albums) { album ->
                FavoriteAlbumTile(album, repository, onClick = { onOpenAlbum(album.id) })
            }
            items(favorites.tracks) { track ->
                FavoriteTrackTile(track, repository, onClick = { playTrack(repository, player, track.id, track.title, track.artistName) })
            }
        } else {
            item {
                Text(
                    "No favorites yet — star albums and tracks to see them here.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f),
                    modifier = Modifier.padding(vertical = 4.dp)
                )
            }
        }

        // ── Playlists ──────────────────────────────────────────
        if (playlists.isNotEmpty()) {
            item { SectionTitle("Playlists") }
            items(playlists) { pl ->
                MediaTile(
                    name = pl.name,
                    subtitle = "${pl.trackCount} tracks",
                    onClick = { onOpenPlaylist(pl.id) }
                )
            }
        } else {
            item {
                Text(
                    "No playlists yet — create one in the Playlists tab.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f),
                    modifier = Modifier.padding(vertical = 4.dp)
                )
            }
        }
    }
}

@Composable
private fun SectionTitle(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.headlineMedium,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.padding(top = 8.dp, bottom = 4.dp)
    )
}

@Composable
private fun FavoriteAlbumTile(album: FavoriteAlbum, repository: MusicRepository, onClick: () -> Unit) {
    MediaTile(
        name = album.title,
        subtitle = album.artistName,
        coverUrl = if (album.hasCoverArt) repository.imageUrl("album", album.id) else null,
        hasCover = album.hasCoverArt,
        onClick = onClick
    )
}

@Composable
private fun FavoriteTrackTile(track: FavoriteTrack, repository: MusicRepository, onClick: () -> Unit) {
    MediaTile(
        name = track.title,
        subtitle = track.artistName,
        coverUrl = if (track.albumHasCover && track.albumId != null) repository.imageUrl("album", track.albumId) else null,
        hasCover = track.albumHasCover && track.albumId != null,
        onClick = onClick
    )
}

private fun playTrack(repository: MusicRepository, player: MusicPlayer, trackId: String, title: String? = null, artist: String? = null) {
    // Passing the id + source marks this queue as server-side so the
    // player's add-to-playlist action can target server playlists.
    player.play(listOf(repository.streamUrl(trackId)), 0, listOf(trackId), "server")
    // play() derives titles from the URL filename (the UUID for streamed
    // tracks) — overwrite with the real metadata the tile already has.
    title?.let { player.currentTrackTitle = it }
    artist?.let { player.currentTrackArtist = it }
}
