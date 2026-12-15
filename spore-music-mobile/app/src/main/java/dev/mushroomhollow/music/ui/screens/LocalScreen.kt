package dev.mushroomhollow.music.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material.icons.filled.Audiotrack
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Podcasts
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.mushroomhollow.music.download.DownloadDatabase
import dev.mushroomhollow.music.download.FavoriteItemEntity
import dev.mushroomhollow.music.download.LocalProgressTracker
import dev.mushroomhollow.music.download.OfflineDownloader
import dev.mushroomhollow.music.download.PlayHistoryEntity
import dev.mushroomhollow.music.player.MusicPlayer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import java.io.File

private enum class LocalTab(val label: String) {
    Music("Music"), Podcasts("Podcasts"), Audiobooks("Audiobooks")
}

private enum class LocalSubTab(val label: String) {
    Dashboard("Dashboard"), AllArtists("All Artists"), Playlists("Playlists")
}

/** The local artist sorts: name is the downloader's own order; the rest need a lookup. */
private val LOCAL_SORTS = listOf(
    "name" to "Name",
    "recent" to "Recently added",
    "played" to "Most played",
    "random" to "Random"
)

/** A small menu that names the current choice. Mirrors the one on the Music tab. */
@Composable
private fun MenuChipLocal(label: String, options: List<Pair<String, String>>, onSelect: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(
            onClick = { open = true },
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
            modifier = Modifier.height(32.dp)
        ) {
            Text(label, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { (value, text) ->
                DropdownMenuItem(text = { Text(text) }, onClick = { open = false; onSelect(value) })
            }
        }
    }
}

private data class LocalNav(
    val artist: OfflineDownloader.LocalArtist? = null,
    val album: OfflineDownloader.LocalAlbum? = null
)

private data class LocalAudiobookNav(
    val author: OfflineDownloader.LocalAuthor? = null,
    val book: OfflineDownloader.LocalBook? = null
)

private data class DeleteTarget(
    val type: String,
    val message: String,
    val action: suspend () -> Unit
)

@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
@Composable
fun LocalScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val dao = remember { DownloadDatabase.getInstance(context).downloadDao() }
    val downloader = remember { OfflineDownloader(context, dao) }
    val player = remember { MusicPlayer.getInstance(context) }
    val tracker = remember { LocalProgressTracker(player) }
    var selectedTabOrdinal by rememberSaveable { mutableStateOf(0) }
    val selectedTab = LocalTab.entries[selectedTabOrdinal]
    var selectedSubTabOrdinal by rememberSaveable { mutableStateOf(0) }
    val selectedSubTab = LocalSubTab.entries[selectedSubTabOrdinal]
    var library by remember { mutableStateOf<List<OfflineDownloader.LocalArtist>>(emptyList()) }
    var downloadedPlaylists by remember { mutableStateOf<List<OfflineDownloader.LocalPlaylist>>(emptyList()) }
    var localPodcasts by remember { mutableStateOf<List<OfflineDownloader.LocalPodcast>>(emptyList()) }
    var localAudiobooks by remember { mutableStateOf<List<OfflineDownloader.LocalAuthor>>(emptyList()) }
    var nav by remember { mutableStateOf(LocalNav()) }
    var selectedPlaylist by remember { mutableStateOf<OfflineDownloader.LocalPlaylist?>(null) }
    var podcastNav by remember { mutableStateOf<OfflineDownloader.LocalPodcast?>(null) }
    var audiobookNav by remember { mutableStateOf(LocalAudiobookNav()) }
    var deleteDialog by remember { mutableStateOf<DeleteTarget?>(null) }
    var searchQuery by remember { mutableStateOf("") }

    // Back walks up one level inside whichever Local area is open; from a Music
    // sub-tab root it lands on the Music Dashboard. Never leaves Local.
    val canGoUp =
        (selectedTab == LocalTab.Music && selectedSubTab == LocalSubTab.AllArtists && (nav.album != null || nav.artist != null)) ||
        (selectedTab == LocalTab.Music && selectedSubTab == LocalSubTab.Playlists && selectedPlaylist != null) ||
        (selectedTab == LocalTab.Podcasts && podcastNav != null) ||
        (selectedTab == LocalTab.Audiobooks && (audiobookNav.book != null || audiobookNav.author != null)) ||
        (selectedTab == LocalTab.Music && selectedSubTab != LocalSubTab.Dashboard)
    BackHandler(enabled = canGoUp) {
        when {
            selectedTab == LocalTab.Music && selectedSubTab == LocalSubTab.AllArtists && nav.album != null ->
                nav = LocalNav(artist = nav.artist)
            selectedTab == LocalTab.Music && selectedSubTab == LocalSubTab.AllArtists && nav.artist != null ->
                nav = LocalNav()
            selectedTab == LocalTab.Music && selectedSubTab == LocalSubTab.Playlists && selectedPlaylist != null ->
                selectedPlaylist = null
            selectedTab == LocalTab.Podcasts && podcastNav != null ->
                podcastNav = null
            selectedTab == LocalTab.Audiobooks && audiobookNav.book != null ->
                audiobookNav = LocalAudiobookNav(author = audiobookNav.author)
            selectedTab == LocalTab.Audiobooks && audiobookNav.author != null ->
                audiobookNav = LocalAudiobookNav()
            selectedTab == LocalTab.Music && selectedSubTab != LocalSubTab.Dashboard -> {
                nav = LocalNav()
                selectedPlaylist = null
                selectedSubTabOrdinal = LocalSubTab.Dashboard.ordinal
            }
        }
    }

    fun refresh() {
        scope.launch {
            library = downloader.getLocalLibrary()
            nav.artist?.let { oldArtist ->
                val match = library.find { it.name == oldArtist.name }
                if (match != null) {
                    nav.album?.let { oldAlbum ->
                        val albumMatch = match.albums.find { it.name == oldAlbum.name }
                        nav = LocalNav(artist = match, album = albumMatch)
                    } ?: run { nav = LocalNav(artist = match) }
                } else { nav = LocalNav() }
            }
            downloadedPlaylists = downloader.getLocalPlaylists()
            selectedPlaylist = selectedPlaylist?.let { old ->
                downloadedPlaylists.find { it.name == old.name }
            }
            localPodcasts = downloader.getLocalPodcasts()
            podcastNav = podcastNav?.let { old ->
                localPodcasts.find { it.name == old.name }
            }
            localAudiobooks = downloader.getLocalAudiobooks()
            audiobookNav = audiobookNav.author?.let { oldAuthor ->
                val authorMatch = localAudiobooks.find { it.name == oldAuthor.name }
                if (authorMatch == null) {
                    LocalAudiobookNav()
                } else {
                    audiobookNav.book?.let { oldBook ->
                        val bookMatch = authorMatch.books.find { it.name == oldBook.name }
                        LocalAudiobookNav(author = authorMatch, book = bookMatch)
                    } ?: LocalAudiobookNav(author = authorMatch)
                }
            } ?: LocalAudiobookNav()
        }
    }

    // Initial load + filesystem migration
    LaunchedEffect(Unit) {
        downloader.migrateFromFilesystem()
        refresh()
    }

    // Stop the progress tracker when the Local tab leaves composition.
    DisposableEffect(Unit) {
        onDispose { tracker.stop() }
    }

    val currentArtist = nav.artist
    val currentAlbum = nav.album

    val searchResults = remember(library, downloadedPlaylists, searchQuery) {
        if (searchQuery.isBlank()) null
        else {
            val q = searchQuery.trim()
            val artists = library.filter { it.name.contains(q, ignoreCase = true) }
            val albums = library.flatMap { a ->
                a.albums.filter { it.name.contains(q, ignoreCase = true) }.map { Pair(a.name, it) }
            }
            val tracks = library.flatMap { a ->
                a.albums.flatMap { al ->
                    al.tracks.filter { it.title.contains(q, ignoreCase = true) }
                        .map { Triple(a.name, al.name, it) }
                }
            }
            val playlistResults = downloadedPlaylists.filter { it.name.contains(q, ignoreCase = true) }
            Pair(Triple(artists, albums, tracks), playlistResults)
        }
    }
    val isSearching = searchQuery.isNotBlank()

    // ── Delete dialog ──────────────────────────────────────
    deleteDialog?.let { target ->
        AlertDialog(
            onDismissRequest = { deleteDialog = null },
            title = { Text("Delete ${target.type}") },
            text = { Text(target.message) },
            confirmButton = {
                TextButton(onClick = { scope.launch { target.action(); deleteDialog = null; refresh() } }) {
                    Text("Delete", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = { TextButton(onClick = { deleteDialog = null }) { Text("Cancel") } }
        )
    }

    Column(modifier = Modifier.fillMaxSize()) {
        OutlinedTextField(
            value = searchQuery,
            onValueChange = { searchQuery = it },
            placeholder = { Text("Search local artists, albums, tracks, playlists...") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)
        )

        // ── Primary tab bar ────────────────────────────────
        PillTabRow(
            tabs = LocalTab.entries.map { it.label },
            selected = selectedTabOrdinal,
            onSelect = { idx ->
                selectedTabOrdinal = idx
                selectedSubTabOrdinal = 0
                nav = LocalNav()
                selectedPlaylist = null
                podcastNav = null
                audiobookNav = LocalAudiobookNav()
            }
        )

        // ── Sub-tab bar (Music only) ───────────────────────
        if (selectedTab == LocalTab.Music) {
            PillTabRow(
                tabs = LocalSubTab.entries.map { it.label },
                selected = selectedSubTabOrdinal,
                small = true,
                onSelect = { idx ->
                    selectedSubTabOrdinal = idx
                    if (idx == LocalSubTab.AllArtists.ordinal) selectedPlaylist = null
                    if (idx == LocalSubTab.Playlists.ordinal) nav = LocalNav()
                    if (idx == LocalSubTab.Dashboard.ordinal) { nav = LocalNav(); selectedPlaylist = null }
                }
            )
        }

        // Typing in search jumps to All Artists (mirrors the Home dashboard's
        // search → All Artists behavior).
        LaunchedEffect(searchQuery) {
            if (searchQuery.isNotBlank() && selectedTab == LocalTab.Music && selectedSubTab != LocalSubTab.AllArtists) {
                selectedSubTabOrdinal = LocalSubTab.AllArtists.ordinal
            }
        }

        // ── Music breadcrumb ───────────────────────────────
        if (selectedTab == LocalTab.Music && library.isNotEmpty() && !isSearching) {
            Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { nav = LocalNav() }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                    Text("All Artists", fontWeight = if (currentArtist == null) FontWeight.Bold else FontWeight.Normal, style = MaterialTheme.typography.labelLarge)
                }
                if (currentArtist != null) {
                    Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
                    TextButton(onClick = { nav = LocalNav(artist = currentArtist) }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                        Text(currentArtist.name, fontWeight = if (currentAlbum == null) FontWeight.Bold else FontWeight.Normal, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (currentAlbum != null) {
                    Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
                    Text(currentAlbum.name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
                }
            }
        }

        when (selectedTab) {
            LocalTab.Music -> when (selectedSubTab) {
                LocalSubTab.Dashboard -> LocalDashboardContent(
                    library = library,
                    localPodcasts = localPodcasts,
                    localAudiobooks = localAudiobooks,
                    downloadedPlaylists = downloadedPlaylists,
                    downloader = downloader,
                    player = player,
                    tracker = tracker,
                    scope = scope,
                    onNavChange = { nav = it; selectedSubTabOrdinal = LocalSubTab.AllArtists.ordinal },
                    onSwitchToPlaylistsTab = { name -> selectedPlaylist = downloadedPlaylists.find { it.name == name }; selectedSubTabOrdinal = LocalSubTab.Playlists.ordinal }
                )
                LocalSubTab.AllArtists -> MusicContent(library, isSearching, searchQuery, searchResults, currentArtist, currentAlbum, nav, downloader, player, scope, onNavChange = { nav = it }, onDeleteDialog = { deleteDialog = it }, onSearchQueryChange = { searchQuery = it }, onSwitchToPlaylistsTab = { name -> selectedPlaylist = downloadedPlaylists.find { it.name == name }; selectedSubTabOrdinal = LocalSubTab.Playlists.ordinal })
                LocalSubTab.Playlists -> PlaylistsContent(downloadedPlaylists, isSearching, searchQuery, searchResults, selectedPlaylist, downloader, player, scope, onSelectPlaylist = { selectedPlaylist = it }, onDeleteDialog = { deleteDialog = it })
            }
            LocalTab.Podcasts -> LocalPodcastsContent(
                podcasts = localPodcasts,
                selected = podcastNav,
                downloader = downloader,
                player = player,
                tracker = tracker,
                onNavChange = { podcastNav = it },
                onDeleteDialog = { deleteDialog = it }
            )
            LocalTab.Audiobooks -> LocalAudiobooksContent(
                authors = localAudiobooks,
                nav = audiobookNav,
                downloader = downloader,
                player = player,
                tracker = tracker,
                onNavChange = { audiobookNav = it },
                onDeleteDialog = { deleteDialog = it }
            )
        }
    }
}

// ── Local Dashboard content ────────────────────────────────

/** One Recently Played row (local music track) — all local. */
private data class LocalRecentRow(
    val key: String,
    val title: String,
    val subtitle: String,
    val coverFile: File?,
    val timestamp: Long,
    val onPlay: () -> Unit
)

/**
 * Local Dashboard landing — Recently Played, Favorites, and Playlists
 * sections, mirroring the Home dashboard. Everything is Room + filesystem
 * backed (play history, favorites, progress tables); nothing touches the
 * server.
 */
@Composable
private fun LocalDashboardContent(
    library: List<OfflineDownloader.LocalArtist>,
    localPodcasts: List<OfflineDownloader.LocalPodcast>,
    localAudiobooks: List<OfflineDownloader.LocalAuthor>,
    downloadedPlaylists: List<OfflineDownloader.LocalPlaylist>,
    downloader: OfflineDownloader,
    player: MusicPlayer,
    tracker: LocalProgressTracker,
    scope: CoroutineScope,
    onNavChange: (LocalNav) -> Unit,
    onSwitchToPlaylistsTab: (String) -> Unit
) {
    var recentTracks by remember { mutableStateOf<List<PlayHistoryEntity>>(emptyList()) }
    var favorites by remember { mutableStateOf<List<FavoriteItemEntity>>(emptyList()) }

    LaunchedEffect(Unit) {
        recentTracks = downloader.getRecentPlays(6)
        favorites = downloader.getFavorites()
    }

    // Resolve a local track back to its artist/album for play + cover lookup.
    fun albumOfTrack(trackId: String): Triple<OfflineDownloader.LocalArtist, OfflineDownloader.LocalAlbum, OfflineDownloader.LocalTrack>? =
        library.flatMap { a -> a.albums.flatMap { al -> al.tracks.map { Triple(a, al, it) } } }
            .firstOrNull { it.third.trackId == trackId }

    fun unstar(item: FavoriteItemEntity) {
        scope.launch {
            downloader.unsetFavorite(item.itemId)
            favorites = downloader.getFavorites()
        }
    }

    // ── Recently Played (local tracks only — podcasts and audiobooks have
    //    their own Recently Played sections under their own Local dashboards) ──
    val recentRows: List<LocalRecentRow> = buildList {
        recentTracks.forEach { h ->
            val owner = albumOfTrack(h.trackId)
            add(
                LocalRecentRow(
                    key = "track:${h.trackId}",
                    title = h.title,
                    subtitle = h.artistName.ifBlank { owner?.second?.name ?: "" },
                    coverFile = if (h.artistName.isNotBlank()) downloader.albumCoverFile(h.artistName, h.albumName) else null,
                    timestamp = h.playedAt,
                    onPlay = {
                        val album = owner?.second
                        if (album != null) {
                            val uris = album.tracks.map { it.file.toURI().toString() }
                            val idx = album.tracks.indexOfFirst { it.trackId == h.trackId }.coerceAtLeast(0)
                            if (uris.isNotEmpty()) {
                                player.play(uris, idx, album.tracks.map { it.trackId }, "local")
                                player.currentTrackTitle = h.title
                                player.currentTrackArtist = h.artistName.ifBlank { owner.first.name }
                                scope.launch { downloader.recordPlay(album.tracks[idx], owner.first.name, album.name) }
                            }
                        }
                    }
                )
            )
        }
    }.sortedByDescending { it.timestamp }.take(8)

    val favAlbums = favorites.filter { it.type == "album" }
    val favTracks = favorites.filter { it.type == "track" }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        // ── Shuffle Play (local) ──
        // The one shuffle that stays on the device, because the pool is files
        // already here and it has to work with no server reachable. Every library
        // shuffle (home, artist) asks the server for a shuffled order instead.
        // Every tap shuffles the device's downloaded tracks into a fresh
        // queue and starts it.
        item {
            Button(
                onClick = {
                    val allTracks = library.flatMap { a ->
                        a.albums.flatMap { al -> al.tracks.map { Triple(a, al, it) } }
                    }
                    if (allTracks.isEmpty()) return@Button
                    val shuffled = allTracks.shuffled()
                    val uris = shuffled.map { it.third.file.toURI().toString() }
                    player.playQueue(
                        uris,
                        shuffled.map { it.third.trackId },
                        shuffled.map { it.third.title },
                        shuffled.map { it.first.name },
                        0, 0
                    )
                    val first = shuffled.first()
                    scope.launch { downloader.recordPlay(first.third, first.first.name, first.second.name) }
                },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp)
            ) {
                Icon(Icons.Default.Shuffle, contentDescription = "Shuffle all downloads")
            }
        }

        // ── Recently Played ──
        if (recentRows.isNotEmpty()) {
            item { Text("Recently Played", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold) }
            items(recentRows, key = { it.key }) { row ->
                MediaTile(
                    name = row.title,
                    subtitle = row.subtitle.ifBlank { null },
                    coverFile = row.coverFile,
                    hasCover = row.coverFile != null,
                    onClick = row.onPlay
                )
            }
        } else {
            item {
                Text(
                    "Nothing played on this device yet — play some local music, podcasts, or audiobooks.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f),
                    modifier = Modifier.padding(vertical = 4.dp)
                )
            }
        }

        // ── Favorites ──
        if (favAlbums.isNotEmpty() || favTracks.isNotEmpty()) {
            item { Text("Favorites", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp)) }
            items(favAlbums, key = { it.itemId }) { fav ->
                val cover = downloader.albumCoverFile(fav.artistName, fav.albumName)
                MediaTile(
                    name = fav.title,
                    subtitle = fav.artistName,
                    coverFile = cover,
                    hasCover = cover != null,
                    onClick = {
                        val artist = library.find { it.name == fav.artistName }
                        val album = artist?.albums?.find { it.name == fav.albumName }
                        if (artist != null && album != null) onNavChange(LocalNav(artist = artist, album = album))
                    },
                    trailing = {
                        IconButton(onClick = { unstar(fav) }) {
                            Icon(Icons.Default.Star, contentDescription = "Remove from favorites", tint = MaterialTheme.colorScheme.primary)
                        }
                    }
                )
            }
            items(favTracks, key = { it.itemId }) { fav ->
                val cover = downloader.albumCoverFile(fav.artistName, fav.albumName)
                MediaTile(
                    name = fav.title,
                    subtitle = fav.artistName,
                    coverFile = cover,
                    hasCover = cover != null,
                    onClick = {
                        val owner = albumOfTrack(fav.itemId)
                        val album = owner?.second
                        if (album != null) {
                            val uris = album.tracks.map { it.file.toURI().toString() }
                            val idx = album.tracks.indexOfFirst { it.trackId == fav.itemId }.coerceAtLeast(0)
                            if (uris.isNotEmpty()) {
                                player.play(uris, idx, album.tracks.map { it.trackId }, "local")
                                player.currentTrackTitle = fav.title
                                player.currentTrackArtist = fav.artistName.ifBlank { owner.first.name }
                                scope.launch { downloader.recordPlay(album.tracks[idx], owner.first.name, album.name) }
                            }
                        }
                    },
                    trailing = {
                        IconButton(onClick = { unstar(fav) }) {
                            Icon(Icons.Default.Star, contentDescription = "Remove from favorites", tint = MaterialTheme.colorScheme.primary)
                        }
                    }
                )
            }
        } else {
            item {
                Text(
                    "No favorites yet — star local tracks or albums to see them here.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f),
                    modifier = Modifier.padding(vertical = 4.dp)
                )
            }
        }

        // ── Playlists ──
        if (downloadedPlaylists.isNotEmpty()) {
            item { Text("Playlists", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp)) }
            items(downloadedPlaylists, key = { it.name }) { pl ->
                MediaTile(
                    name = pl.name,
                    subtitle = "${pl.tracks.size} tracks",
                    onClick = { onSwitchToPlaylistsTab(pl.name) }
                )
            }
        } else {
            item {
                Text(
                    "No downloaded playlists yet — download songs from a playlist page.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f),
                    modifier = Modifier.padding(vertical = 4.dp)
                )
            }
        }
    }
}

// ── Music tab content ──────────────────────────────────────

@Composable
private fun MusicContent(
    library: List<OfflineDownloader.LocalArtist>,
    isSearching: Boolean,
    searchQuery: String,
    searchResults: Pair<Triple<List<OfflineDownloader.LocalArtist>, List<Pair<String, OfflineDownloader.LocalAlbum>>, List<Triple<String, String, OfflineDownloader.LocalTrack>>>, List<OfflineDownloader.LocalPlaylist>>?,
    currentArtist: OfflineDownloader.LocalArtist?,
    currentAlbum: OfflineDownloader.LocalAlbum?,
    nav: LocalNav,
    downloader: OfflineDownloader,
    player: MusicPlayer,
    scope: CoroutineScope,
    onNavChange: (LocalNav) -> Unit,
    onDeleteDialog: (DeleteTarget) -> Unit,
    onSearchQueryChange: (String) -> Unit = {},
    onSwitchToPlaylistsTab: (String) -> Unit = {}
) {
    if (library.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("No local music yet", style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f))
                Text("Download songs from an album page\nto listen offline", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), textAlign = TextAlign.Center)
            }
        }
        return
    }

    // Sorting is local because the data is: these artists exist only as files on this
    // device, so there is no server to order them. No filter either — a local artist
    // is only here because its files are, so "no playable tracks" cannot happen.
    var sortKey by remember { mutableStateOf("name") }
    var artistPlays by remember { mutableStateOf<Map<String, Int>>(emptyMap()) }
    var artistAddedAt by remember { mutableStateOf<Map<String, Long>>(emptyMap()) }
    var randomOrder by remember { mutableStateOf<List<String>?>(null) }

    LaunchedEffect(sortKey) {
        when (sortKey) {
            "played" -> artistPlays = downloader.getLocalArtistPlayCounts()
            "recent" -> artistAddedAt = downloader.getLocalArtistLatestDownload()
            // One shuffle per selection, not per recomposition: reshuffling on every
            // scroll tick would make the list jump under the finger.
            "random" -> randomOrder = library.map { it.name }.shuffled()
        }
    }

    val shownArtists = when (sortKey) {
        "recent" -> library.sortedByDescending { artistAddedAt[it.name] ?: 0L }
        "played" -> library.sortedByDescending { artistPlays[it.name] ?: 0 }
        "random" -> randomOrder?.let { ids -> library.sortedBy { ids.indexOf(it.name) } } ?: library
        else -> library
    }

    // Play and Shuffle walk the list in the order it is shown.
    val playAllDownloads: (Boolean) -> Unit = { shuffle ->
        val all = shownArtists.flatMap { a -> a.albums.flatMap { al -> al.tracks.map { t -> Triple(a, al, t) } } }
        val ordered = if (shuffle) all.shuffled() else all
        if (ordered.isNotEmpty()) {
            player.playQueue(
                ordered.map { it.third.file.toURI().toString() },
                ordered.map { it.third.trackId },
                ordered.map { it.third.title },
                ordered.map { it.first.name },
                0, 0
            )
            val first = ordered.first()
            scope.launch { downloader.recordPlay(first.third, first.first.name, first.second.name) }
        }
    }

    LazyColumn(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (!isSearching && currentArtist == null) {
            item {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    MenuChipLocal(
                        label = LOCAL_SORTS.firstOrNull { it.first == sortKey }?.second ?: "Name",
                        options = LOCAL_SORTS,
                        onSelect = { sortKey = it }
                    )
                    Spacer(modifier = Modifier.weight(1f))
                    FilledTonalButton(
                        onClick = { playAllDownloads(false) },
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)
                    ) {
                        Icon(Icons.Default.PlayArrow, contentDescription = "Play all downloads in this order")
                    }
                    OutlinedButton(
                        onClick = { playAllDownloads(true) },
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)
                    ) {
                        Icon(Icons.Default.Shuffle, contentDescription = "Shuffle all downloads")
                    }
                }
            }
        }
        if (isSearching) {
            val sr = searchResults ?: Pair(Triple(emptyList(), emptyList(), emptyList()), emptyList())
            val (srArtists, srAlbums, srTracks) = sr.first
            val srPlaylists = sr.second
            item { Text("Search Results", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(vertical = 8.dp)) }
            if (srArtists.isNotEmpty()) {
                item { Text("Artists", style = MaterialTheme.typography.titleSmall) }
                items(srArtists) { artist -> Surface(modifier = Modifier.fillMaxWidth().clickable { onSearchQueryChange(""); onNavChange(LocalNav(artist = artist)) }, shape = RoundedCornerShape(10.dp), tonalElevation = 1.dp) { Text(artist.name, modifier = Modifier.padding(12.dp)) } }
            }
            if (srAlbums.isNotEmpty()) {
                item { Text("Albums", style = MaterialTheme.typography.titleSmall) }
                items(srAlbums) { (artistName, album) ->
                    val match = library.find { it.name == artistName }
                    Surface(modifier = Modifier.fillMaxWidth().clickable { onSearchQueryChange(""); onNavChange(LocalNav(artist = match, album = album)) }, shape = RoundedCornerShape(10.dp), tonalElevation = 1.dp) { Text("${album.name} — $artistName", modifier = Modifier.padding(12.dp)) }
                }
            }
            if (srTracks.isNotEmpty()) {
                item { Text("Tracks", style = MaterialTheme.typography.titleSmall) }
                items(srTracks) { (artistName, albumName, track) ->
                    val uri = track.file.toURI().toString()
                    val trackArtist = library.find { it.name == artistName }
                    Surface(modifier = Modifier.fillMaxWidth().clickable { onSearchQueryChange(""); onNavChange(LocalNav(artist = trackArtist, album = trackArtist?.albums?.find { it.name == albumName })) }, shape = RoundedCornerShape(10.dp), tonalElevation = 1.dp) {
                        Text("${track.title} · $artistName — $albumName", modifier = Modifier.padding(12.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            if (srPlaylists.isNotEmpty()) {
                item { Text("Playlists", style = MaterialTheme.typography.titleSmall) }
                items(srPlaylists) { pl -> Surface(modifier = Modifier.fillMaxWidth().clickable { onSearchQueryChange(""); onSwitchToPlaylistsTab(pl.name) }, shape = RoundedCornerShape(10.dp), tonalElevation = 1.dp) { Text(pl.name, modifier = Modifier.padding(12.dp)) } }
            }
            if (srArtists.isEmpty() && srAlbums.isEmpty() && srTracks.isEmpty() && srPlaylists.isEmpty()) {
                item { Text("No local results for \"$searchQuery\"", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), modifier = Modifier.padding(vertical = 32.dp)) }
            }
        } else if (currentArtist == null) {
            items(shownArtists, key = { it.name }) { artist ->
                ArtistLocalRow(artist = artist, onClick = { onNavChange(LocalNav(artist = artist)) }, onDelete = { onDeleteDialog(DeleteTarget("Artist", "Delete all ${artist.albums.sumOf { it.tracks.size }} tracks for \"${artist.name}\"?", { downloader.deleteLocalArtist(artist) })) })
            }
        } else if (currentAlbum == null) {
            item {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = {
                    val allUris = currentArtist.albums.flatMap { a -> a.tracks.map { it.file.toURI().toString() } }
                    if (allUris.isNotEmpty()) {
                        val allIds = currentArtist.albums.flatMap { a -> a.tracks.map { it.trackId } }
                        player.play(allUris, 0, allIds, "local")
                        player.currentTrackTitle = currentArtist.albums.firstOrNull()?.tracks?.firstOrNull()?.title; player.currentTrackArtist = currentArtist.name
                        val firstAlbum = currentArtist.albums.firstOrNull()
                        val firstTrack = firstAlbum?.tracks?.firstOrNull()
                        if (firstAlbum != null && firstTrack != null) scope.launch { downloader.recordPlay(firstTrack, currentArtist.name, firstAlbum.name) }
                    }
                }, modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp)) {
                    Icon(Icons.Default.PlayArrow, contentDescription = "Play")
                }
                // Local files: the one shuffle the device does itself (see AGENTS.md).
                OutlinedButton(onClick = {
                    val all = currentArtist.albums.flatMap { a -> a.tracks.map { t -> a to t } }.shuffled()
                    if (all.isNotEmpty()) {
                        player.play(all.map { it.second.file.toURI().toString() }, 0, all.map { it.second.trackId }, "local")
                        player.currentTrackTitle = all.first().second.title
                        player.currentTrackArtist = currentArtist.name
                        scope.launch { downloader.recordPlay(all.first().second, currentArtist.name, all.first().first.name) }
                    }
                }, shape = RoundedCornerShape(12.dp), contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)) {
                    Icon(Icons.Default.Shuffle, contentDescription = "Shuffle this artist's downloads")
                }
                }
            }
            items(currentArtist.albums, key = { it.name }) { album ->
                val favKey = "album:${currentArtist.name}|${album.name}"
                var fav by remember(favKey) { mutableStateOf(downloader.isFavorite(favKey)) }
                AlbumLocalRow(
                    album = album,
                    isFavorite = fav,
                    onToggleFavorite = {
                        fav = !fav
                        scope.launch {
                            if (fav) downloader.setFavorite(favKey, "album", album.name, currentArtist.name, album.name)
                            else downloader.unsetFavorite(favKey)
                        }
                    },
                    onClick = { onNavChange(LocalNav(artist = currentArtist, album = album)) },
                    onDelete = { onDeleteDialog(DeleteTarget("Album", "Delete ${album.tracks.size} tracks from \"${album.name}\"?", { downloader.deleteLocalAlbum(album) })) }
                )
            }
        } else {
            item {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = {
                    val uris = currentAlbum.tracks.map { it.file.toURI().toString() }
                    if (uris.isNotEmpty()) {
                        player.play(uris, 0, currentAlbum.tracks.map { it.trackId }, "local"); player.currentTrackTitle = currentAlbum.tracks.firstOrNull()?.title; player.currentTrackArtist = currentArtist?.name
                        currentAlbum.tracks.firstOrNull()?.let { scope.launch { downloader.recordPlay(it, currentArtist?.name ?: "", currentAlbum.name) } }
                    }
                }, modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp)) {
                    Icon(Icons.Default.PlayArrow, contentDescription = "Play")
                }
                OutlinedButton(onClick = {
                    val shuffled = currentAlbum.tracks.shuffled()
                    if (shuffled.isNotEmpty()) {
                        player.play(shuffled.map { it.file.toURI().toString() }, 0, shuffled.map { it.trackId }, "local")
                        player.currentTrackTitle = shuffled.first().title
                        player.currentTrackArtist = currentArtist?.name
                        scope.launch { downloader.recordPlay(shuffled.first(), currentArtist?.name ?: "", currentAlbum.name) }
                    }
                }, shape = RoundedCornerShape(12.dp), contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)) {
                    Icon(Icons.Default.Shuffle, contentDescription = "Shuffle this album's downloads")
                }
                }
            }
            items(currentAlbum.tracks, key = { it.file.absolutePath }) { track ->
                var fav by remember(track.trackId) { mutableStateOf(downloader.isFavorite(track.trackId)) }
                TrackLocalRow(track = track, artistName = currentArtist?.name ?: "", isFavorite = fav, onToggleFavorite = {
                    fav = !fav
                    scope.launch {
                        if (fav) downloader.setFavorite(track.trackId, "track", track.title, currentArtist?.name ?: "", currentAlbum.name)
                        else downloader.unsetFavorite(track.trackId)
                    }
                }, onPlay = {
                    val uris = currentAlbum.tracks.map { it.file.toURI().toString() }; val idx = currentAlbum.tracks.indexOf(track)
                    if (uris.isNotEmpty()) {
                        player.play(uris, idx, currentAlbum.tracks.map { it.trackId }, "local"); player.currentTrackTitle = track.title; player.currentTrackArtist = currentArtist?.name
                        scope.launch { downloader.recordPlay(track, currentArtist?.name ?: "", currentAlbum.name) }
                    }
                }, onDelete = { onDeleteDialog(DeleteTarget("Track", "Delete \"${track.title}\"?", { downloader.deleteLocalTrack(track) })) })
            }
        }
    }
}

// ── Playlists tab content ──────────────────────────────────

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PlaylistsContent(
    downloadedPlaylists: List<OfflineDownloader.LocalPlaylist>,
    isSearching: Boolean,
    searchQuery: String,
    searchResults: Pair<Triple<List<OfflineDownloader.LocalArtist>, List<Pair<String, OfflineDownloader.LocalAlbum>>, List<Triple<String, String, OfflineDownloader.LocalTrack>>>, List<OfflineDownloader.LocalPlaylist>>?,
    selectedPlaylist: OfflineDownloader.LocalPlaylist?,
    downloader: OfflineDownloader,
    player: MusicPlayer,
    scope: CoroutineScope,
    onSelectPlaylist: (OfflineDownloader.LocalPlaylist?) -> Unit,
    onDeleteDialog: (DeleteTarget) -> Unit
) {
    if (selectedPlaylist != null) {
        val playlist = selectedPlaylist
        Column(modifier = Modifier.fillMaxSize()) {
            Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { onSelectPlaylist(null) }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                    Text("Playlists", fontWeight = FontWeight.Normal, style = MaterialTheme.typography.labelLarge)
                }
                Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
                Text(playlist.name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
            }
            LazyColumn(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                item {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = {
                        val uris = playlist.tracks.map { it.file.toURI().toString() }
                        if (uris.isNotEmpty()) {
                            player.play(uris); player.currentTrackTitle = playlist.tracks.firstOrNull()?.title; player.currentTrackArtist = playlist.name
                            playlist.tracks.firstOrNull()?.let { scope.launch { downloader.recordPlay(it, playlist.name, "") } }
                        }
                    }, modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp)) {
                        Icon(Icons.Default.PlayArrow, contentDescription = "Play")
                    }
                    OutlinedButton(onClick = {
                        val shuffled = playlist.tracks.shuffled()
                        if (shuffled.isNotEmpty()) {
                            player.play(shuffled.map { it.file.toURI().toString() })
                            player.currentTrackTitle = shuffled.first().title
                            player.currentTrackArtist = playlist.name
                            scope.launch { downloader.recordPlay(shuffled.first(), playlist.name, "") }
                        }
                    }, shape = RoundedCornerShape(12.dp), contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)) {
                        Icon(Icons.Default.Shuffle, contentDescription = "Shuffle this playlist's downloads")
                    }
                    }
                }
                items(playlist.tracks, key = { it.file.absolutePath }) { track ->
                    var fav by remember(track.trackId) { mutableStateOf(downloader.isFavorite(track.trackId)) }
                    TrackLocalRow(track = track, artistName = playlist.name, isFavorite = fav, onToggleFavorite = {
                        fav = !fav
                        scope.launch {
                            if (fav) downloader.setFavorite(track.trackId, "track", track.title, playlist.name, "")
                            else downloader.unsetFavorite(track.trackId)
                        }
                    }, onPlay = {
                        val uris = playlist.tracks.map { it.file.toURI().toString() }; val idx = playlist.tracks.indexOf(track)
                        if (uris.isNotEmpty()) {
                            player.play(uris, idx); player.currentTrackTitle = track.title; player.currentTrackArtist = playlist.name
                            scope.launch { downloader.recordPlay(track, playlist.name, "") }
                        }
                    }, onDelete = { onDeleteDialog(DeleteTarget("Track", "Delete \"${track.title}\" from \"${playlist.name}\"?", { downloader.deleteLocalTrack(track) })) })
                }
            }
        }
    } else if (downloadedPlaylists.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("No downloaded playlists", style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f))
                Text("Download songs from a playlist page\nto listen offline", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), textAlign = TextAlign.Center)
            }
        }
    } else {
        LazyColumn(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            items(downloadedPlaylists, key = { it.name }) { pl ->
                var showMenu by remember { mutableStateOf(false) }
                MediaTile(
                    name = pl.name,
                    subtitle = "${pl.tracks.size} tracks",
                    onClick = { onSelectPlaylist(pl) },
                    trailing = {
                        Box {
                            IconButton(onClick = { showMenu = true }) {
                                Icon(Icons.Default.MoreVert, contentDescription = "Playlist options")
                            }
                            DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                                DropdownMenuItem(text = { Text("Delete Playlist", color = MaterialTheme.colorScheme.error) }, onClick = { showMenu = false; onDeleteDialog(DeleteTarget("Playlist", "Delete \"${pl.name}\" and all ${pl.tracks.size} tracks?", { downloader.deleteLocalPlaylist(pl) })) }, leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) })
                            }
                        }
                    }
                )
            }
        }
    }
}

// ── Row composables ─────────────────────────────────────────

@Composable
fun ArtistLocalRow(artist: OfflineDownloader.LocalArtist, onClick: () -> Unit, onDelete: () -> Unit) {
    var showMenu by remember { mutableStateOf(false) }
    MediaTile(
        name = artist.name,
        subtitle = "${artist.albums.sumOf { it.tracks.size }} tracks",
        coverFile = artist.imageFile,
        hasCover = artist.imageFile != null,
        onClick = onClick,
        trailing = {
            Box {
                IconButton(onClick = { showMenu = true }) {
                    Icon(Icons.Default.MoreVert, contentDescription = "Artist options")
                }
                DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                    DropdownMenuItem(text = { Text("Delete Artist", color = MaterialTheme.colorScheme.error) }, onClick = { showMenu = false; onDelete() }, leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) })
                }
            }
        }
    )
}

@Composable
fun AlbumLocalRow(album: OfflineDownloader.LocalAlbum, isFavorite: Boolean, onToggleFavorite: () -> Unit, onClick: () -> Unit, onDelete: () -> Unit) {
    var showMenu by remember { mutableStateOf(false) }
    MediaTile(
        name = album.name,
        subtitle = "${album.tracks.size} tracks",
        coverFile = album.coverFile,
        hasCover = album.coverFile != null,
        onClick = onClick,
        trailing = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onToggleFavorite) {
                    Icon(
                        if (isFavorite) Icons.Default.Star else Icons.Outlined.StarBorder,
                        contentDescription = if (isFavorite) "Remove from favorites" else "Add to favorites",
                        tint = if (isFavorite) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f)
                    )
                }
                Box {
                    IconButton(onClick = { showMenu = true }) {
                        Icon(Icons.Default.MoreVert, contentDescription = "Album options")
                    }
                    DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                        DropdownMenuItem(text = { Text("Delete Album", color = MaterialTheme.colorScheme.error) }, onClick = { showMenu = false; onDelete() }, leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) })
                    }
                }
            }
        }
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TrackLocalRow(track: OfflineDownloader.LocalTrack, artistName: String, isFavorite: Boolean, onToggleFavorite: () -> Unit, onPlay: () -> Unit, onDelete: () -> Unit) {
    var showMenu by remember { mutableStateOf(false) }
    Surface(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(8.dp), tonalElevation = 1.dp) {
        Row(modifier = Modifier.combinedClickable(onClick = onPlay, onLongClick = { showMenu = true }).padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(Icons.Default.Audiotrack, contentDescription = null, modifier = Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f))
            Column(modifier = Modifier.weight(1f)) {
                Text(track.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = onToggleFavorite) {
                Icon(
                    if (isFavorite) Icons.Default.Star else Icons.Outlined.StarBorder,
                    contentDescription = if (isFavorite) "Remove from favorites" else "Add to favorites",
                    tint = if (isFavorite) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f),
                    modifier = Modifier.size(20.dp)
                )
            }
            Box {
                DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                    DropdownMenuItem(text = { Text("Delete", color = MaterialTheme.colorScheme.error) }, onClick = { showMenu = false; onDelete() }, leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) })
                }
            }
        }
    }
}

// ── Local podcasts content ──────────────────────────────────

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun LocalPodcastsContent(
    podcasts: List<OfflineDownloader.LocalPodcast>,
    selected: OfflineDownloader.LocalPodcast?,
    downloader: OfflineDownloader,
    player: MusicPlayer,
    tracker: LocalProgressTracker,
    onNavChange: (OfflineDownloader.LocalPodcast?) -> Unit,
    onDeleteDialog: (DeleteTarget) -> Unit
) {
    // Recently played LOCAL episodes — Room progress filtered to downloaded
    // files only (the Local tab never touches the server). Refreshes on mount
    // and whenever the list view becomes visible again.
    var recent by remember { mutableStateOf<List<OfflineDownloader.RecentPodcastEpisode>>(emptyList()) }
    LaunchedEffect(selected == null) {
        if (selected == null) recent = downloader.getRecentPodcastEpisodes(downloadedOnly = true)
    }

    if (selected != null) {
        val podcast = selected
        // Playback queue: chronological ascending (matches the Home tab).
        val queue = podcast.episodes.sortedBy { it.publishedAt ?: "" }
        val podcastId = podcast.episodes.firstOrNull()?.podcastId ?: ""
        val resumeIdx = queue.indexOfFirst { it.positionSeconds > 0 && (it.durationSeconds <= 0 || it.positionSeconds < it.durationSeconds - 10) }

        fun playQueue(startIdx: Int, startPosMs: Long) {
            if (queue.isEmpty()) return
            val urls = queue.map { it.file.toURI().toString() }
            val ids = queue.map { it.episodeId }
            val titles = queue.map { it.title }
            player.playQueue(urls, ids, titles, List(queue.size) { podcast.name }, startIdx, startPosMs)
            tracker.start(ids) { itemId, posMs, durMs ->
                val title = queue.firstOrNull { it.episodeId == itemId }?.title ?: ""
                downloader.saveEpisodeProgress(itemId, podcastId, podcast.name, title, posMs / 1000.0, durMs / 1000.0)
            }
        }

        Column(modifier = Modifier.fillMaxSize()) {
            Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { onNavChange(null) }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                    Text("Podcasts", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
                }
                Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
                Text(podcast.name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
            }
            LazyColumn(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                item {
                    Button(onClick = {
                        val startIdx = if (resumeIdx >= 0) resumeIdx else 0
                        val startPosMs = if (resumeIdx >= 0) (queue[resumeIdx].positionSeconds * 1000).toLong() else 0L
                        playQueue(startIdx, startPosMs)
                    }, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)) {
                        Icon(Icons.Default.PlayArrow, contentDescription = "Play")
                    }
                }
                items(queue, key = { it.episodeId }) { ep ->
                    LocalEpisodeRow(
                        episode = ep,
                        onPlay = {
                            val idx = queue.indexOfFirst { it.episodeId == ep.episodeId }.coerceAtLeast(0)
                            val posMs = if (ep.positionSeconds > 0 && (ep.durationSeconds <= 0 || ep.positionSeconds < ep.durationSeconds - 10)) (ep.positionSeconds * 1000).toLong() else 0L
                            playQueue(idx, posMs)
                        },
                        onDelete = { onDeleteDialog(DeleteTarget("Episode", "Delete \"${ep.title}\"?", { downloader.deleteLocalEpisode(ep) })) }
                    )
                }
            }
        }
    } else if (podcasts.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("No local podcasts yet", style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f))
                Text("Download episodes from the\nPodcasts tab to listen offline", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), textAlign = TextAlign.Center)
            }
        }
    } else {
        LazyColumn(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (recent.isNotEmpty()) {
                item {
                    Text("Recently Played", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 4.dp, bottom = 4.dp))
                }
                items(recent, key = { it.episodeId }) { ep ->
                    MediaTile(
                        name = ep.title.ifBlank { ep.podcastName.ifBlank { "Episode" } },
                        subtitle = ep.podcastName.ifBlank { null },
                        coverFile = ep.coverFile,
                        hasCover = ep.coverFile != null,
                        onClick = {
                            val podcast = podcasts.find { it.name == ep.podcastName }
                            val target = podcast?.episodes?.firstOrNull { it.episodeId == ep.episodeId }
                            if (podcast != null && target != null) {
                                val queue = podcast.episodes.sortedBy { it.publishedAt ?: "" }
                                val podcastId = podcast.episodes.firstOrNull()?.podcastId ?: ""
                                val idx = queue.indexOfFirst { it.episodeId == ep.episodeId }.coerceAtLeast(0)
                                val startPosMs = if (ep.positionSeconds > 0 && (ep.durationSeconds <= 0 || ep.positionSeconds < ep.durationSeconds - 10)) (ep.positionSeconds * 1000).toLong() else 0L
                                player.playQueue(queue.map { it.file.toURI().toString() }, queue.map { it.episodeId }, queue.map { it.title }, List(queue.size) { podcast.name }, idx, startPosMs)
                                tracker.start(queue.map { it.episodeId }) { itemId, posMs, durMs ->
                                    val title = queue.firstOrNull { it.episodeId == itemId }?.title ?: ""
                                    downloader.saveEpisodeProgress(itemId, podcastId, podcast.name, title, posMs / 1000.0, durMs / 1000.0)
                                }
                            }
                        }
                    )
                }
            }
            item {
                Spacer(modifier = Modifier.height(8.dp))
                Text("Podcasts", style = MaterialTheme.typography.headlineMedium)
            }
            items(podcasts, key = { it.name }) { podcast ->
                LocalPodcastRow(
                    podcast = podcast,
                    onClick = { onNavChange(podcast) },
                    onDelete = { onDeleteDialog(DeleteTarget("Podcast", "Delete ${podcast.episodes.size} episodes of \"${podcast.name}\"?", { downloader.deleteLocalPodcast(podcast) })) }
                )
            }
        }
    }
}

// ── Local audiobooks content ────────────────────────────────

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun LocalAudiobooksContent(
    authors: List<OfflineDownloader.LocalAuthor>,
    nav: LocalAudiobookNav,
    downloader: OfflineDownloader,
    player: MusicPlayer,
    tracker: LocalProgressTracker,
    onNavChange: (LocalAudiobookNav) -> Unit,
    onDeleteDialog: (DeleteTarget) -> Unit
) {
    val currentAuthor = nav.author
    val currentBook = nav.book

    // Recently played LOCAL books — Room progress filtered to downloaded
    // files only (the Local tab never touches the server). Refreshes on mount
    // and whenever the author list view becomes visible again.
    var recent by remember { mutableStateOf<List<OfflineDownloader.RecentAudiobook>>(emptyList()) }
    LaunchedEffect(currentAuthor == null) {
        if (currentAuthor == null) recent = downloader.getRecentAudiobooks(downloadedOnly = true)
    }

    if (currentAuthor != null && currentBook != null) {
        // ── Book level: files ──
        val book = currentBook
        val queue = book.files
        val bookId = queue.firstOrNull()?.bookId ?: ""
        // Furthest-along in-progress file (chapter order) is the resume point.
        val resumeIdx = queue.indexOfLast { it.positionSeconds > 0 && (it.durationSeconds <= 0 || it.positionSeconds < it.durationSeconds - 10) }

        fun playQueue(startIdx: Int, startPosMs: Long) {
            if (queue.isEmpty()) return
            val urls = queue.map { it.file.toURI().toString() }
            val ids = queue.map { it.fileId }
            val titles = queue.map { it.title }
            player.playQueue(urls, ids, titles, List(queue.size) { book.name }, startIdx, startPosMs)
            tracker.start(ids) { itemId, posMs, durMs ->
                val title = queue.firstOrNull { it.fileId == itemId }?.title ?: ""
                downloader.saveBookFileProgress(itemId, bookId, book.name, currentAuthor.name, title, posMs / 1000.0, durMs / 1000.0)
            }
        }

        Column(modifier = Modifier.fillMaxSize()) {
            Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { onNavChange(LocalAudiobookNav()) }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                    Text("Audiobooks", fontWeight = FontWeight.Normal, style = MaterialTheme.typography.labelLarge)
                }
                Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
                TextButton(onClick = { onNavChange(LocalAudiobookNav(author = currentAuthor)) }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                    Text(currentAuthor.name, fontWeight = FontWeight.Normal, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
                Text(book.name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
            }
            LazyColumn(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                item {
                    Button(onClick = {
                        val startIdx = if (resumeIdx >= 0) resumeIdx else 0
                        val startPosMs = if (resumeIdx >= 0) (queue[resumeIdx].positionSeconds * 1000).toLong() else 0L
                        playQueue(startIdx, startPosMs)
                    }, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)) {
                        Icon(Icons.Default.PlayArrow, contentDescription = "Play")
                    }
                }
                items(queue, key = { it.fileId }) { file ->
                    LocalBookFileRow(
                        file = file,
                        onPlay = {
                            val idx = queue.indexOfFirst { it.fileId == file.fileId }.coerceAtLeast(0)
                            val posMs = if (file.positionSeconds > 0 && (file.durationSeconds <= 0 || file.positionSeconds < file.durationSeconds - 10)) (file.positionSeconds * 1000).toLong() else 0L
                            playQueue(idx, posMs)
                        },
                        onDelete = { onDeleteDialog(DeleteTarget("File", "Delete \"${file.title}\"?", { downloader.deleteLocalBookFile(file) })) }
                    )
                }
            }
        }
    } else if (currentAuthor != null) {
        // ── Author level: books ──
        val author = currentAuthor
        Column(modifier = Modifier.fillMaxSize()) {
            Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { onNavChange(LocalAudiobookNav()) }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                    Text("Audiobooks", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
                }
                Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
                Text(author.name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
            }
            if (author.books.isEmpty()) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text("No books downloaded for this author", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f))
                }
            } else {
                LazyColumn(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    items(author.books, key = { it.name }) { book ->
                        LocalBookRow(
                            book = book,
                            onClick = { onNavChange(LocalAudiobookNav(author = author, book = book)) },
                            onDelete = { onDeleteDialog(DeleteTarget("Book", "Delete \"${book.name}\" and all its files?", { downloader.deleteLocalBook(book) })) }
                        )
                    }
                }
            }
        }
    } else if (authors.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("No local audiobooks yet", style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f))
                Text("Download books from the\nAudiobooks tab to listen offline", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), textAlign = TextAlign.Center)
            }
        }
    } else {
        LazyColumn(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (recent.isNotEmpty()) {
                item {
                    Text("Recently Played", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 4.dp, bottom = 4.dp))
                }
                items(recent, key = { it.bookId }) { r ->
                    MediaTile(
                        name = r.title.ifBlank { r.authorName.ifBlank { "Audiobook" } },
                        subtitle = r.authorName.ifBlank { null },
                        coverFile = r.coverFile,
                        hasCover = r.coverFile != null,
                        onClick = {
                            val author = authors.find { it.name == r.authorName }
                            val book = author?.books?.find { it.name == r.title }
                            val target = book?.files?.firstOrNull { it.fileId == r.fileId }
                            if (author != null && book != null && target != null) {
                                val queue = book.files
                                val bookId = queue.firstOrNull()?.bookId ?: ""
                                val idx = queue.indexOfFirst { it.fileId == r.fileId }.coerceAtLeast(0)
                                val startPosMs = if (r.positionSeconds > 0 && (r.durationSeconds <= 0 || r.positionSeconds < r.durationSeconds - 10)) (r.positionSeconds * 1000).toLong() else 0L
                                player.playQueue(queue.map { it.file.toURI().toString() }, queue.map { it.fileId }, queue.map { it.title }, List(queue.size) { book.name }, idx, startPosMs)
                                tracker.start(queue.map { it.fileId }) { itemId, posMs, durMs ->
                                    val title = queue.firstOrNull { it.fileId == itemId }?.title ?: ""
                                    downloader.saveBookFileProgress(itemId, bookId, book.name, author.name, title, posMs / 1000.0, durMs / 1000.0)
                                }
                            }
                        }
                    )
                }
            }
            item {
                Spacer(modifier = Modifier.height(8.dp))
                Text("Authors", style = MaterialTheme.typography.headlineMedium)
            }
            items(authors, key = { it.name }) { author ->
                LocalAuthorRow(
                    author = author,
                    onClick = { onNavChange(LocalAudiobookNav(author = author)) },
                    onDelete = { onDeleteDialog(DeleteTarget("Author", "Delete all books for \"${author.name}\"?", { downloader.deleteLocalAuthor(author) })) }
                )
            }
        }
    }
}

// ── Local podcast/audiobook row composables ─────────────────

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun LocalPodcastRow(podcast: OfflineDownloader.LocalPodcast, onClick: () -> Unit, onDelete: () -> Unit) {
    var showMenu by remember { mutableStateOf(false) }
    MediaTile(
        name = podcast.name,
        subtitle = "${podcast.episodes.size} episodes",
        coverFile = podcast.coverFile,
        hasCover = podcast.coverFile != null,
        onClick = onClick,
        trailing = {
            Box {
                IconButton(onClick = { showMenu = true }) {
                    Icon(Icons.Default.MoreVert, contentDescription = "Podcast options")
                }
                DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                    DropdownMenuItem(text = { Text("Delete Podcast", color = MaterialTheme.colorScheme.error) }, onClick = { showMenu = false; onDelete() }, leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) })
                }
            }
        }
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun LocalEpisodeRow(episode: OfflineDownloader.LocalEpisode, onPlay: () -> Unit, onDelete: () -> Unit) {
    var showMenu by remember { mutableStateOf(false) }
    Surface(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(8.dp), tonalElevation = 1.dp) {
        Row(modifier = Modifier.combinedClickable(onClick = onPlay, onLongClick = { showMenu = true }).padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(Icons.Default.Podcasts, contentDescription = null, modifier = Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f))
            Column(modifier = Modifier.weight(1f)) {
                Text(episode.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val dateStr = episode.publishedAt?.let { raw ->
                    runCatching {
                        java.time.Instant.parse(raw).atZone(java.time.ZoneId.systemDefault()).format(java.time.format.DateTimeFormatter.ofPattern("MMM d, yyyy"))
                    }.getOrNull()
                } ?: ""
                val meta = listOfNotNull(dateStr.ifBlank { null }, if (episode.positionSeconds > 0) "· Resumed" else null).joinToString(" · ")
                if (meta.isNotBlank()) {
                    Text(meta, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            Box {
                DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                    DropdownMenuItem(text = { Text("Delete", color = MaterialTheme.colorScheme.error) }, onClick = { showMenu = false; onDelete() }, leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) })
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun LocalAuthorRow(author: OfflineDownloader.LocalAuthor, onClick: () -> Unit, onDelete: () -> Unit) {
    var showMenu by remember { mutableStateOf(false) }
    MediaTile(
        name = author.name,
        subtitle = "${author.books.sumOf { it.files.size }} files",
        coverFile = author.imageFile,
        hasCover = author.imageFile != null,
        onClick = onClick,
        trailing = {
            Box {
                IconButton(onClick = { showMenu = true }) {
                    Icon(Icons.Default.MoreVert, contentDescription = "Author options")
                }
                DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                    DropdownMenuItem(text = { Text("Delete Author", color = MaterialTheme.colorScheme.error) }, onClick = { showMenu = false; onDelete() }, leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) })
                }
            }
        }
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun LocalBookRow(book: OfflineDownloader.LocalBook, onClick: () -> Unit, onDelete: () -> Unit) {
    var showMenu by remember { mutableStateOf(false) }
    MediaTile(
        name = book.name,
        subtitle = "${book.files.size} files",
        coverFile = book.coverFile,
        hasCover = book.coverFile != null,
        onClick = onClick,
        trailing = {
            Box {
                IconButton(onClick = { showMenu = true }) {
                    Icon(Icons.Default.MoreVert, contentDescription = "Book options")
                }
                DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                    DropdownMenuItem(text = { Text("Delete Book", color = MaterialTheme.colorScheme.error) }, onClick = { showMenu = false; onDelete() }, leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) })
                }
            }
        }
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun LocalBookFileRow(file: OfflineDownloader.LocalBookFile, onPlay: () -> Unit, onDelete: () -> Unit) {
    var showMenu by remember { mutableStateOf(false) }
    Surface(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(8.dp), tonalElevation = 1.dp) {
        Row(modifier = Modifier.combinedClickable(onClick = onPlay, onLongClick = { showMenu = true }).padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(Icons.Default.Audiotrack, contentDescription = null, modifier = Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f))
            Column(modifier = Modifier.weight(1f)) {
                Text(file.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val durationStr = if (file.durationSeconds > 0) formatDuration(file.durationSeconds) else ""
                val meta = listOfNotNull(durationStr.ifBlank { null }, if (file.positionSeconds > 0) "· Resumed" else null).joinToString(" · ")
                if (meta.isNotBlank()) {
                    Text(meta, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            Box {
                DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                    DropdownMenuItem(text = { Text("Delete", color = MaterialTheme.colorScheme.error) }, onClick = { showMenu = false; onDelete() }, leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) })
                }
            }
        }
    }
}
