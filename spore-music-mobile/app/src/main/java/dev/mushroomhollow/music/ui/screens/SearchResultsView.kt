package dev.mushroomhollow.music.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.mushroomhollow.music.data.model.SearchResponse
import dev.mushroomhollow.music.data.repository.MusicRepository
import dev.mushroomhollow.music.player.MusicPlayer

@Composable
fun SearchResultsView(
    query: String,
    repository: MusicRepository,
    player: MusicPlayer,
    onNavigateToArtist: (String) -> Unit,
    onNavigateToAlbum: (String) -> Unit,
    onNavigateToPlaylist: (String) -> Unit = {}
) {
    var results by remember { mutableStateOf<SearchResponse?>(null) }

    LaunchedEffect(query) {
        try {
            results = repository.search(query)
        } catch (_: Exception) {
            results = SearchResponse()
        }
    }

    val data = results
    val artists by remember(data) { derivedStateOf { data?.results?.filter { it.type == "artist" } ?: emptyList() } }
    val albums by remember(data) { derivedStateOf { data?.results?.filter { it.type == "album" } ?: emptyList() } }
    val tracks by remember(data) { derivedStateOf { data?.results?.filter { it.type == "track" } ?: emptyList() } }
    val playlists by remember(data) { derivedStateOf { data?.results?.filter { it.type == "playlist" } ?: emptyList() } }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        if (data != null) {
            if (artists.isNotEmpty()) {
                item { Text("Artists", style = MaterialTheme.typography.titleMedium) }
                items(artists) { result ->
                    Surface(
                        modifier = Modifier.fillMaxWidth().clickable { onNavigateToArtist(result.id) },
                        shape = RoundedCornerShape(10.dp),
                        tonalElevation = 1.dp
                    ) {
                        Text(result.title, modifier = Modifier.padding(12.dp))
                    }
                }
            }
            if (albums.isNotEmpty()) {
                item { Text("Albums", style = MaterialTheme.typography.titleMedium) }
                items(albums) { result ->
                    Surface(
                        modifier = Modifier.fillMaxWidth().clickable { onNavigateToAlbum(result.id) },
                        shape = RoundedCornerShape(10.dp),
                        tonalElevation = 1.dp
                    ) {
                        Text(
                            result.title + (result.subtitle?.let { " — $it" } ?: ""),
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }
            }
            if (tracks.isNotEmpty()) {
                item { Text("Tracks", style = MaterialTheme.typography.titleMedium) }
                items(tracks) { result ->
                    Surface(
                        modifier = Modifier.fillMaxWidth().clickable {
                            player.play(listOf(repository.streamUrl(result.id)), 0, listOf(result.id), "server")
                            player.currentTrackTitle = result.title
                            player.currentTrackArtist = result.subtitle?.substringBefore(" ·")
                        },
                        shape = RoundedCornerShape(10.dp),
                        tonalElevation = 1.dp
                    ) {
                        Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(result.title, fontWeight = FontWeight.Medium)
                                Text(
                                    result.subtitle ?: "",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)
                                )
                            }
                        }
                    }
                }
            }
            if (playlists.isNotEmpty()) {
                item { Text("Playlists", style = MaterialTheme.typography.titleMedium) }
                items(playlists) { result ->
                    Surface(
                        modifier = Modifier.fillMaxWidth().clickable { onNavigateToPlaylist(result.id) },
                        shape = RoundedCornerShape(10.dp),
                        tonalElevation = 1.dp
                    ) {
                        Text(
                            result.title + (result.subtitle?.let { " — $it tracks" } ?: ""),
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }
            }
            if (artists.isEmpty() && albums.isEmpty() && tracks.isEmpty() && playlists.isEmpty()) {
                item {
                    Text(
                        "No results found",
                        modifier = Modifier.padding(vertical = 32.dp),
                        color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)
                    )
                }
            }
        }
    }
}
