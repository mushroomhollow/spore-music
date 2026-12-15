package dev.mushroomhollow.music.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.mushroomhollow.music.data.model.Artist
import dev.mushroomhollow.music.data.model.FavoritesResponse
import dev.mushroomhollow.music.data.model.Playlist
import dev.mushroomhollow.music.data.model.RecentItem
import dev.mushroomhollow.music.data.repository.ARTISTS_PAGE_SIZE
import dev.mushroomhollow.music.data.repository.MusicRepository
import dev.mushroomhollow.music.download.OfflineDownloader
import dev.mushroomhollow.music.player.MusicPlayer
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

private enum class HomeTab(val label: String) {
    Music("Music"), Podcasts("Podcasts"), Audiobooks("Audiobooks")
}

private enum class HomeSubTab(val label: String) {
    Dashboard("Dashboard"), AllArtists("All Artists"), Playlists("Playlists")
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
@Composable
fun DashboardScreen(
    repository: MusicRepository,
    player: MusicPlayer,
    downloader: OfflineDownloader,
    drilldown: Drilldown? = null,
    onDrilldownHandled: () -> Unit = {}
) {
    var selectedTabOrdinal by rememberSaveable { mutableStateOf(0) }
    val selectedTab = HomeTab.entries[selectedTabOrdinal]
    var selectedSubTabOrdinal by rememberSaveable { mutableStateOf(0) }
    val selectedSubTab = HomeSubTab.entries[selectedSubTabOrdinal]
    val scope = rememberCoroutineScope()
    var artists by remember { mutableStateOf<List<Artist>>(emptyList()) }
    var playlists by remember { mutableStateOf<List<Playlist>>(emptyList()) }
    var recentItems by remember { mutableStateOf<List<RecentItem>>(emptyList()) }
    var favorites by remember { mutableStateOf(FavoritesResponse()) }
    var isLoading by remember { mutableStateOf(true) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var isLoadingMore by remember { mutableStateOf(false) }
    var allLoaded by remember { mutableStateOf(false) }
    var showCreatePlaylistDialog by remember { mutableStateOf(false) }
    var newPlaylistName by remember { mutableStateOf("") }
    var deletePlaylistTarget by remember { mutableStateOf<Playlist?>(null) }
    // Drilldown raised by dashboard tiles; the NavGraph-supplied one comes from search.
    var localDrilldown by remember { mutableStateOf<Drilldown?>(null) }
    val effectiveDrilldown = localDrilldown ?: drilldown

    // Back from a Music sub-tab root (All Artists / Playlists) lands on the
    // Music Dashboard. The tabs own the deeper levels and are composed after
    // this handler, so a drill-down steps up a breadcrumb level first.
    BackHandler(enabled = selectedTab == HomeTab.Music && selectedSubTab != HomeSubTab.Dashboard) {
        selectedSubTabOrdinal = HomeSubTab.Dashboard.ordinal
    }

    // Route any incoming drilldown (search or dashboard tiles) to the right sub-tab.
    LaunchedEffect(drilldown, localDrilldown) {
        when (effectiveDrilldown) {
            is Drilldown.Artist, is Drilldown.Album -> selectedSubTabOrdinal = HomeSubTab.AllArtists.ordinal
            is Drilldown.Playlist -> selectedSubTabOrdinal = HomeSubTab.Playlists.ordinal
            null -> {}
        }
    }

    val handleDrilldownHandled = {
        localDrilldown = null
        onDrilldownHandled()
    }

    // Initial data load
    var didLoad by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (!didLoad) {
            didLoad = true
            coroutineScope {
                launch { try { artists = repository.getArtists(limit = ARTISTS_PAGE_SIZE, offset = 0) } catch (e: Exception) { errorMessage = "Artists: ${e.message}" } }
                launch { try { recentItems = repository.getRecentlyPlayed() } catch (_: Exception) { } }
                launch { try { playlists = repository.getPlaylists() } catch (_: Exception) { } }
                launch { try { favorites = repository.getFavorites() } catch (_: Exception) { } }
            }
            isLoading = false
        }
    }

    // Load more artists when All Artists scrolls near bottom
    val loadMoreArtists = {
        if (!isLoadingMore && !allLoaded) {
            isLoadingMore = true
            scope.launch {
                try {
                    val next = repository.getArtists(limit = ARTISTS_PAGE_SIZE, offset = artists.size)
                    if (next.isEmpty()) { allLoaded = true } else { artists = artists + next }
                } catch (_: Exception) { }
                isLoadingMore = false
            }
        }
    }

    if (isLoading) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
        }
        return
    }

    // ── Dialogs ────────────────────────────────────────────
    if (deletePlaylistTarget != null) {
        AlertDialog(
            onDismissRequest = { deletePlaylistTarget = null },
            title = { Text("Delete Playlist") },
            text = { Text("Permanently delete \"${deletePlaylistTarget!!.name}\"?") },
            confirmButton = { TextButton(onClick = {
                val target = deletePlaylistTarget!!
                deletePlaylistTarget = null
                scope.launch { try { repository.deletePlaylist(target.id); playlists = repository.getPlaylists() } catch (_: Exception) { } }
            }) { Text("Delete", color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton(onClick = { deletePlaylistTarget = null }) { Text("Cancel") } }
        )
    }
    if (showCreatePlaylistDialog) {
        AlertDialog(
            onDismissRequest = { showCreatePlaylistDialog = false; newPlaylistName = "" },
            title = { Text("New Playlist") },
            text = { OutlinedTextField(value = newPlaylistName, onValueChange = { newPlaylistName = it }, placeholder = { Text("Playlist name") }, singleLine = true, modifier = Modifier.fillMaxWidth()) },
            confirmButton = { TextButton(onClick = {
                val nameToSave = newPlaylistName.trim()
                if (nameToSave.isNotBlank()) scope.launch { try { repository.createPlaylist(nameToSave); playlists = repository.getPlaylists() } catch (_: Exception) { } }
                showCreatePlaylistDialog = false; newPlaylistName = ""
            }) { Text("Save") } },
            dismissButton = { TextButton(onClick = { showCreatePlaylistDialog = false; newPlaylistName = "" }) { Text("Cancel") } }
        )
    }

    Column(modifier = Modifier.fillMaxSize()) {
        // ── Primary tab bar ────────────────────────────────
        PillTabRow(
            tabs = HomeTab.entries.map { it.label },
            selected = selectedTabOrdinal,
            onSelect = { idx ->
                selectedTabOrdinal = idx
                selectedSubTabOrdinal = 0
            }
        )

        // ── Sub-tab bar (Music only) ───────────────────────
        if (selectedTab == HomeTab.Music) {
            PillTabRow(
                tabs = HomeSubTab.entries.map { it.label },
                selected = selectedSubTabOrdinal,
                small = true,
                onSelect = { idx -> selectedSubTabOrdinal = idx }
            )
        }

        when (selectedTab) {
            HomeTab.Music -> when (selectedSubTab) {
                HomeSubTab.Dashboard -> HomeDashboardView(
     repository = repository,
     player = player,
     scope = scope,
     recentItems = recentItems,
                    favorites = favorites,
                    playlists = playlists,
                    onOpenAlbum = { id -> localDrilldown = Drilldown.Album(id) },
                    onOpenPlaylist = { id -> localDrilldown = Drilldown.Playlist(id) }
                )
                HomeSubTab.AllArtists -> MusicTab(
                    repository, player, downloader, artists, isLoadingMore, errorMessage, loadMoreArtists,
                    allArtistsLoaded = allLoaded,
                    drilldown = if (effectiveDrilldown is Drilldown.Artist || effectiveDrilldown is Drilldown.Album) effectiveDrilldown else null,
                    onDrilldownHandled = handleDrilldownHandled
                )
                HomeSubTab.Playlists -> PlaylistsTab(
                    repository, player, downloader, playlists,
                    onCreatePlaylist = { showCreatePlaylistDialog = true },
                    onDeletePlaylist = { deletePlaylistTarget = it },
                    drilldown = effectiveDrilldown as? Drilldown.Playlist,
                    onDrilldownHandled = handleDrilldownHandled
                )
            }
            HomeTab.Podcasts -> PodcastsTab(repository, player, downloader)
            HomeTab.Audiobooks -> AudiobooksTab(repository, player, downloader)
        }
    }
}

// ── Shared tab pill row ────────────────────────────────────

@Composable
fun PillTabRow(
    tabs: List<String>,
    selected: Int,
    small: Boolean = false,
    onSelect: (Int) -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        tabs.forEachIndexed { index, label ->
            val active = selected == index
            Surface(
                onClick = { onSelect(index) },
                shape = RoundedCornerShape(20.dp),
                color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                contentColor = if (active) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
            ) {
                Text(
                    label,
                    modifier = Modifier.padding(horizontal = if (small) 12.dp else 16.dp, vertical = if (small) 6.dp else 8.dp),
                    style = if (small) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelLarge,
                    fontWeight = if (active) FontWeight.Bold else FontWeight.Normal
                )
            }
        }
    }
}

// ── Shared row composables ────────────────────────────────
// Selection tiles across the app (artists, albums, playlists, podcasts,
// authors, books) all use the shared MediaTile — see MediaTile.kt.
