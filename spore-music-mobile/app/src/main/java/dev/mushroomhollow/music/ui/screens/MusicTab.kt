package dev.mushroomhollow.music.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.DownloadDone
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.derivedStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import dev.mushroomhollow.music.data.api.CookieStore
import dev.mushroomhollow.music.data.model.Album
import dev.mushroomhollow.music.data.model.Artist
import dev.mushroomhollow.music.data.model.Track
import dev.mushroomhollow.music.data.repository.ARTISTS_PAGE_SIZE
import dev.mushroomhollow.music.data.repository.MusicRepository
import dev.mushroomhollow.music.download.DownloadQueue
import dev.mushroomhollow.music.download.OfflineDownloader
import dev.mushroomhollow.music.player.MusicPlayer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import dev.mushroomhollow.music.ui.components.PlayGlyphButton
import dev.mushroomhollow.music.ui.components.ShuffleGlyphButton
import dev.mushroomhollow.music.ui.components.SortMenu

private data class MusicNav(
    val artist: Artist? = null,
    val albums: List<Album> = emptyList(),
    val albumId: String? = null,
    val albumTitle: String = "",
    val albumArtistName: String = "",
    val albumArtistId: String? = null,
    val albumHasCoverArt: Boolean = false,
    val tracks: List<Track> = emptyList()
)

/** A short seed for a reproducible random artist order: the list and the queue must agree. */
private fun newSortSeed(): String = (0..Int.MAX_VALUE).random().toString(36)

@Composable
fun MusicTab(
    repository: MusicRepository,
    player: MusicPlayer,
    downloader: OfflineDownloader,
    artists: List<Artist>,
    isLoadingMore: Boolean,
    errorMessage: String?,
    onLoadMore: () -> Unit,
    allArtistsLoaded: Boolean = false,
    drilldown: Drilldown? = null,
    onDrilldownHandled: () -> Unit = {}
) {
    val scope = rememberCoroutineScope()
    var musicNav by remember { mutableStateOf(MusicNav()) }
    val artistListState = rememberLazyListState()

    // Sort and filter are server-side: the artist list is paginated, so reordering
    // only what happens to be loaded would sort a page, not the library.
    var sortBy by remember { mutableStateOf("name") }
    var filterBy by remember { mutableStateOf("all") }
    var sortedArtists by remember { mutableStateOf<List<Artist>?>(null) }
    // One seed per random selection, sent to both the list and the queue so the two
    // agree on the order. Without it each request draws its own permutation.
    var sortSeed by remember { mutableStateOf(newSortSeed()) }
    var queueBusy by remember { mutableStateOf(false) }
    val defaultOrder = sortBy == "name" && filterBy == "all"

    LaunchedEffect(sortBy, filterBy) {
        if (sortBy == "name" && filterBy == "all") {
            sortedArtists = null
            return@LaunchedEffect
        }
        queueBusy = true
        try {
            sortedArtists = repository.getArtists(
                limit = 500,
                offset = 0,
                sort = sortBy,
                filter = filterBy,
                seed = sortSeed.takeIf { sortBy == "random" }
            )
        } catch (_: Exception) {
            sortedArtists = emptyList()
        } finally {
            // finally, not a plain assignment: switching sort twice quickly cancels
            // this effect, and a stuck flag would leave Play and Shuffle disabled.
            queueBusy = false
        }
    }

    // Play and Shuffle take the whole list in the order shown; the server builds the
    // queue so nothing here reorders it.
    val playAllArtists: (Boolean) -> Unit = { shuffle ->
        scope.launch {
            try {
                val list = repository.getArtistQueue(
                    sortBy, filterBy, shuffle,
                    seed = sortSeed.takeIf { sortBy == "random" }
                )
                // resolveUri hits the download database per track (and blocks on it), so
                // a whole-library queue resolves off the main thread — 5000 of those on
                // it is an ANR, not a slow start.
                val playable = withContext(Dispatchers.IO) {
                    list.mapNotNull { t ->
                        t.relativePath?.let { t to downloader.resolveUri(t, repository.streamUrl(t.id)) }
                    }
                }
                if (playable.isNotEmpty()) {
                    player.playWithMetadata(playable.map { it.second }, playable.map { it.first })
                }
            } catch (_: Exception) { }
        }
    }

    // Back walks up one breadcrumb level: tracks → album list → artist list.
    // Lower priority than nothing, higher than the sub-tab step in
    // DashboardScreen, which is composed before this tab.
    BackHandler(enabled = musicNav.artist != null) {
        musicNav = if (musicNav.albumId != null) {
            musicNav.copy(albumId = null, tracks = emptyList())
        } else {
            MusicNav()
        }
    }

    val loadMore = remember {
        derivedStateOf {
            if (musicNav.artist != null) return@derivedStateOf false
            val lastVisibleItem = artistListState.layoutInfo.visibleItemsInfo.lastOrNull()
                ?: return@derivedStateOf false
            lastVisibleItem.index >= artistListState.layoutInfo.totalItemsCount - 4
        }
    }
    LaunchedEffect(loadMore.value) {
        if (loadMore.value) onLoadMore()
    }
    LaunchedEffect(drilldown) {
        if (drilldown != null) {
            try {
                when (drilldown) {
                    is Drilldown.Artist -> {
                        val detail = repository.getArtistDetail(drilldown.id)
                        musicNav = MusicNav(artist = detail.artist, albums = detail.albums)
                    }
                    is Drilldown.Album -> {
                        val detail = repository.getAlbumDetail(drilldown.id)
                        val alb = detail.album
                        val artistDetail = alb.artistId?.let { repository.getArtistDetail(it) }
                        val tracks = repository.getAlbumTracks(drilldown.id).sortedWith(
                            compareBy<Track> { it.discNumber ?: 1 }.thenBy { it.trackNumber ?: 0 }
                        )
                        musicNav = MusicNav(
                            artist = artistDetail?.artist,
                            albums = artistDetail?.albums ?: emptyList(),
                            albumId = drilldown.id,
                            albumTitle = alb.title,
                            albumArtistName = alb.artistName ?: "",
                            albumArtistId = alb.artistId,
                            albumHasCoverArt = alb.hasCoverArt,
                            tracks = tracks
                        )
                    }
                    else -> {}
                }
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
            onClick = { musicNav = MusicNav() },
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
            modifier = Modifier.height(32.dp)
        ) {
            Text(
                "All Artists",
                fontWeight = if (musicNav.artist == null) FontWeight.Bold else FontWeight.Normal,
                style = MaterialTheme.typography.labelLarge
            )
        }
        musicNav.artist?.let { artist ->
            Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
            TextButton(
                onClick = { musicNav = musicNav.copy(albumId = null, tracks = emptyList()) },
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                modifier = Modifier.height(32.dp)
            ) {
                Text(
                    artist.name,
                    fontWeight = if (musicNav.albumId == null) FontWeight.Bold else FontWeight.Normal,
                    style = MaterialTheme.typography.labelLarge,
                    maxLines = 1, overflow = TextOverflow.Ellipsis
                )
            }
        }
        if (musicNav.albumId != null) {
            Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
            Text(
                musicNav.albumTitle,
                fontWeight = FontWeight.Bold,
                style = MaterialTheme.typography.labelLarge,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 8.dp)
            )
        }
    }

    // ── Sort / filter / play ──────────────────────────────
    if (musicNav.artist == null) {
        SortFilterBar(
            sortBy = sortBy,
            filterBy = filterBy,
            busy = queueBusy,
            onSort = {
                // The seed first, so the reload that follows uses it.
                if (it == "random") sortSeed = newSortSeed()
                sortBy = it
            },
            onFilter = { filterBy = it },
            onPlay = { playAllArtists(false) },
            onShuffle = { playAllArtists(true) }
        )
    }

    // ── Content ───────────────────────────────────────────
    if (musicNav.artist == null) {
        ArtistListView(
            sortedArtists ?: artists,
            isLoadingMore,
            errorMessage,
            allArtistsLoaded,
            artistListState,
            repository,
            splitSections = defaultOrder
        ) { artist ->
            scope.launch {
                try {
                    val detail = repository.getArtistDetail(artist.id)
                    musicNav = MusicNav(artist = detail.artist, albums = detail.albums)
                } catch (_: Exception) { }
            }
        }
    } else if (musicNav.albumId == null) {
        ArtistAlbumsView(musicNav, repository, player, downloader, scope) { album, tracks ->
            musicNav = musicNav.copy(
                albumId = album.id,
                albumTitle = album.title,
                albumArtistName = album.artistName ?: musicNav.artist!!.name,
                albumArtistId = album.artistId ?: musicNav.artist!!.id,
                albumHasCoverArt = album.hasCoverArt,
                tracks = tracks
            )
        }
    } else {
        AlbumTracksView(musicNav, repository, player, downloader)
    }
}

// ── Root: artist list ─────────────────────────────────────
@Composable
private fun ArtistListView(
    artists: List<Artist>,
    isLoadingMore: Boolean,
    errorMessage: String?,
    allArtistsLoaded: Boolean,
    listState: androidx.compose.foundation.lazy.LazyListState,
    repository: MusicRepository,
    splitSections: Boolean = true,
    onArtistClick: (Artist) -> Unit
) {
    // Artists with at least one file on disk (some track has a relative_path)
    // vs. those with none — either every track lacks a relative_path or the
    // artist has no tracks at all. No-file artists sink to a separate
    // alphabetical section at the bottom. The server already orders by name,
    // so splitting preserves alphabetical order within each section.
    // The "No Files" section belongs to name order with no filter: under any other
    // sort it would contradict the order on screen, and the filter is what selects
    // those artists now.
    val artistsWithFiles = if (splitSections) artists.filter { it.trackCount - it.missingTracks > 0 } else artists
    val artistsNoFiles = if (splitSections) artists.filter { it.trackCount - it.missingTracks <= 0 } else emptyList()

    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        if (isLoadingMore) {
            item { Box(modifier = Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(modifier = Modifier.size(24.dp), strokeWidth = 2.dp) } }
        }
        if (errorMessage != null) {
            item { Text("Error: $errorMessage", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(vertical = 16.dp)) }
        }
        // The breadcrumb names this list, as it does on the local tab — a heading
        // here would print "All Artists" twice in a row.
        item { Spacer(modifier = Modifier.height(8.dp)) }
        items(artistsWithFiles) { artist ->
            ArtistTile(artist, repository, onArtistClick)
        }
        // No-file artists render only once every artist has loaded — otherwise
        // one early in the alphabet would surface at the bottom before the rest
        // of the with-file list has streamed in.
        if (allArtistsLoaded && artistsNoFiles.isNotEmpty()) {
            item {
                Spacer(modifier = Modifier.height(8.dp))
                Text("No Files", style = MaterialTheme.typography.headlineMedium)
            }
            items(artistsNoFiles) { artist ->
                ArtistTile(artist, repository, onArtistClick)
            }
        }
    }
}

/**
 * Sort, filter, Play and Shuffle for the artist list, all glyphs on the right.
 *
 * The two menus name the current choice; the buttons ask the server for the queue in
 * that same order, so the list and the playback can never disagree.
 */
@Composable
private fun SortFilterBar(
    sortBy: String,
    filterBy: String,
    busy: Boolean,
    onSort: (String) -> Unit,
    onFilter: (String) -> Unit,
    onPlay: () -> Unit,
    onShuffle: () -> Unit
) {
    val sorts = listOf(
        "name" to "Name",
        "releases" to "Newest release",
        "plays" to "Most played",
        "random" to "Random"
    )
    val filters = listOf(
        "all" to "All artists",
        "has_audio" to "With tracks",
        "no_audio" to "No playable tracks"
    )
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        SortMenu(
            label = sorts.firstOrNull { it.first == sortBy }?.second ?: "Name",
            options = sorts,
            onSelect = onSort
        )
        SortMenu(
            label = filters.firstOrNull { it.first == filterBy }?.second ?: "All artists",
            options = filters,
            onSelect = onFilter
        )
        Spacer(modifier = Modifier.weight(1f))
        PlayGlyphButton(
            onClick = onPlay,
            contentDescription = "Play all artists in this order",
            enabled = !busy
        )
        ShuffleGlyphButton(
            onClick = onShuffle,
            contentDescription = "Shuffle all artists",
            enabled = !busy
        )
    }
}

@Composable
private fun ArtistTile(
    artist: Artist,
    repository: MusicRepository,
    onArtistClick: (Artist) -> Unit
) {
    MediaTile(
        name = artist.name,
        subtitle = "${artist.albumCount} albums · ${artist.trackCount} tracks",
        coverUrl = if (artist.hasCoverArt) repository.imageUrl("artist", artist.id) else null,
        hasCover = artist.hasCoverArt,
        onClick = { onArtistClick(artist) }
    )
}

// ── Artist level: albums ──────────────────────────────────
@Composable
private fun ArtistAlbumsView(
    nav: MusicNav,
    repository: MusicRepository,
    player: MusicPlayer,
    downloader: OfflineDownloader,
    scope: kotlinx.coroutines.CoroutineScope,
    onAlbumClick: (Album, List<Track>) -> Unit
) {
    val a = nav.artist!!
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        item {
            Spacer(modifier = Modifier.height(8.dp))
            Button(
                onClick = {
                    scope.launch {
                        try {
                            // The server decides the order (shuffle = true) and this plays
                            // what it was given — no permutation on the device.
                            val allTracks = repository.getArtistTracks(a.id, shuffle = true, limit = 500)
                            // (track, resolved uri) pairs so filtering out
                            // file-less tracks can't misalign urls from tracks.
                            val playable = allTracks.mapNotNull { t ->
                                t.relativePath?.let { t to downloader.resolveUri(t, repository.streamUrl(t.id)) }
                            }
                            if (playable.isNotEmpty()) {
                                player.playWithMetadata(playable.map { it.second }, playable.map { it.first })
                            }
                        } catch (_: Exception) { }
                    }
                },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp)
            ) {
                Icon(Icons.Default.Shuffle, contentDescription = "Shuffle this artist")
            }
        }
        item { Text("Albums", style = MaterialTheme.typography.headlineMedium) }
        items(nav.albums) { album ->
            val yearStr = album.year?.toString()?.let { " · $it" } ?: ""
            MediaTile(
                name = album.title,
                subtitle = "${album.trackCount} tracks$yearStr",
                coverUrl = if (album.hasCoverArt) repository.imageUrl("album", album.id) else null,
                hasCover = album.hasCoverArt,
                trailing = if (downloader.isAlbumDirectoryPopulated(a.name, album.title)) {
                    {
                        Icon(Icons.Default.DownloadDone, contentDescription = "Downloaded", modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.primary)
                    }
                } else null,
                onClick = {
                    scope.launch {
                        try {
                            val tracks = repository.getAlbumTracks(album.id).sortedWith(
                                compareBy<Track> { it.discNumber ?: 1 }.thenBy { it.trackNumber ?: 0 }
                            )
                            onAlbumClick(album, tracks)
                        } catch (_: Exception) { }
                    }
                }
            )
        }
    }
}

// ── Album level: tracks ───────────────────────────────────
@Composable
private fun AlbumTracksView(
    nav: MusicNav,
    repository: MusicRepository,
    player: MusicPlayer,
    downloader: OfflineDownloader
) {
    val tracks = nav.tracks
    val scope = rememberCoroutineScope()
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        item {
            Row(modifier = Modifier.padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                if (nav.albumHasCoverArt) {
                    AsyncImage(model = repository.imageUrl("album", nav.albumId!!), contentDescription = nav.albumTitle, modifier = Modifier.size(120.dp), contentScale = ContentScale.Crop)
                } else {
                    Surface(modifier = Modifier.size(120.dp), shape = RoundedCornerShape(12.dp), color = MaterialTheme.colorScheme.primaryContainer) {}
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(nav.albumTitle, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                    Text("${tracks.size} tracks", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f))
                }
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        val urls = tracks.mapNotNull { t -> downloader.resolveUri(t, repository.streamUrl(t.id)) }
                        if (urls.isNotEmpty()) player.playWithMetadata(urls, tracks)
                    },
                    modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.Default.PlayArrow, contentDescription = "Play this album")
                }
                ShuffleGlyphButton(
                    onClick = {
                        scope.launch {
                            try {
                                // Server-ordered (shuffle = true): nothing here permutes.
                                val shuffled = repository.getAlbumTracks(nav.albumId!!, shuffle = true, limit = 500)
                                val playable = shuffled.mapNotNull { t ->
                                    t.relativePath?.let { t to downloader.resolveUri(t, repository.streamUrl(t.id)) }
                                }
                                if (playable.isNotEmpty()) {
                                    player.playWithMetadata(playable.map { it.second }, playable.map { it.first })
                                }
                            } catch (_: Exception) { }
                        }
                    },
                    contentDescription = "Shuffle this album"
                )
                DownloadAllButton(
                    items = tracks,
                    itemId = { it.id },
                    queueTitle = { it.title },
                    queueArtist = { it.artistName },
                    fileName = { track ->
                        val safe = track.title.replace("/", "_").replace("\\", "_")
                        "${track.trackNumber?.toString()?.padStart(2, '0') ?: "00"} - $safe.mp3"
                    },
                    isDownloaded = { track, _ -> downloader.isTrackDownloaded(track.id) },
                    downloadTrack = { track, fn, onProgress, onError ->
                        val cookie = CookieStore.cookieHeader
                        val coverUrl = nav.albumId?.let { repository.imageUrl("album", it) }
                        val artistImageUrl = nav.albumArtistId?.let { repository.imageUrl("artist", it) }
                        val (ok, _) = downloader.downloadTrack(
                            repository.streamUrl(track.id), fn, nav.albumArtistName.ifBlank { track.artistName ?: "Unknown" }, nav.albumTitle, cookie, track, coverUrl, artistImageUrl, onProgress, onError
                        ) { call ->
                            // Register the live Call immediately so a queue
                            // delete can cancel this download mid-flight.
                            DownloadQueue.items.find { it.id == track.id }?.call = call
                        }
                        ok
                    },
                    batchArtistName = nav.albumArtistName,
                    batchAlbumTitle = nav.albumTitle,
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

            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(8.dp),
                tonalElevation = 1.dp
            ) {
                Column {
                    Row(
                        modifier = Modifier
                            .clickable {
                                val urls = tracks.mapNotNull { t -> downloader.resolveUri(t, repository.streamUrl(t.id)) }
                                val startIndex = tracks.indexOf(track)
                                if (urls.isNotEmpty()) player.playWithMetadata(urls, tracks, startIndex)
                            }
                            .padding(start = 12.dp, end = 12.dp, top = if (isDownloading) 4.dp else 12.dp, bottom = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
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
                            Text(formatDuration(track.durationSeconds), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f))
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
