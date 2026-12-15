package dev.mushroomhollow.music.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.DownloadDone
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.derivedStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import dev.mushroomhollow.music.data.api.CookieStore
import dev.mushroomhollow.music.data.model.Podcast
import dev.mushroomhollow.music.data.model.PodcastDetailResponse
import dev.mushroomhollow.music.data.model.PodcastEpisode
import dev.mushroomhollow.music.data.repository.MEDIA_PAGE_SIZE
import dev.mushroomhollow.music.data.repository.MusicRepository
import dev.mushroomhollow.music.download.DownloadDatabase
import dev.mushroomhollow.music.download.DownloadQueue
import dev.mushroomhollow.music.download.LocalProgressTracker
import dev.mushroomhollow.music.download.OfflineDownloader
import dev.mushroomhollow.music.player.MusicPlayer
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private data class PodcastNav(val podcast: Podcast)

@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
@Composable
fun PodcastsTab(
    repository: MusicRepository,
    player: MusicPlayer,
    downloader: OfflineDownloader
) {
    val context = LocalContext.current
    val dao = remember { DownloadDatabase.getInstance(context).downloadDao() }
    val scope = rememberCoroutineScope()
    val tracker = remember { LocalProgressTracker(player) }

    var podcasts by remember { mutableStateOf<List<Podcast>>(emptyList()) }
    var initialLoaded by remember { mutableStateOf(false) }
    var isLoadingMore by remember { mutableStateOf(false) }
    var allLoaded by remember { mutableStateOf(false) }
    var gridError by remember { mutableStateOf<String?>(null) }
    var nav by remember { mutableStateOf<PodcastNav?>(null) }

    // Back steps out of a podcast's episode list to the podcasts list.
    BackHandler(enabled = nav != null) { nav = null }
    var detail by remember { mutableStateOf<PodcastDetailResponse?>(null) }
    var detailError by remember { mutableStateOf<String?>(null) }
    var recentEpisodes by remember { mutableStateOf<List<OfflineDownloader.RecentPodcastEpisode>>(emptyList()) }

    LaunchedEffect(Unit) {
        try {
            podcasts = repository.getPodcasts(limit = MEDIA_PAGE_SIZE, offset = 0)
        } catch (e: Exception) { gridError = e.message }
        initialLoaded = true
    }

    val loadMore = {
        if (!isLoadingMore && !allLoaded) {
            isLoadingMore = true
            scope.launch {
                try {
                    val next = repository.getPodcasts(limit = MEDIA_PAGE_SIZE, offset = podcasts.size)
                    if (next.isEmpty()) allLoaded = true else podcasts = podcasts + next
                } catch (_: Exception) { allLoaded = true }
                isLoadingMore = false
            }
        }
    }

    // Detail load on drill-down
    LaunchedEffect(nav) {
        val current = nav ?: return@LaunchedEffect
        detail = null
        detailError = null
        try {
            detail = repository.getPodcastDetail(current.podcast.id)
        } catch (e: Exception) { detailError = e.message }
    }

    // Load + enrich the Recently Played row whenever the root grid becomes
    // visible again (initial mount + returning from a detail). Local Room rows
    // that lack a title/cover (streamed items, legacy rows) are enriched from
    // the server, then persisted so subsequent loads are fully offline.
    fun loadRecent() {
        scope.launch {
            val local = downloader.getRecentPodcastEpisodes()
            recentEpisodes = local.map { ep ->
                if (ep.coverFile != null && ep.title.isNotBlank()) {
                    ep
                } else {
                    runCatching {
                        val detail = repository.getPodcastDetail(ep.podcastId)
                        val episode = detail.episodes.firstOrNull { it.id == ep.episodeId }
                        val title = episode?.title?.takeIf { it.isNotBlank() } ?: detail.podcast.name
                        downloader.updateEpisodeProgressTitle(ep.episodeId, title)
                        downloader.updatePodcastProgressMeta(ep.podcastId, detail.podcast.name)
                        val cover = if (detail.podcast.hasCoverArt) {
                            downloader.savePodcastCover(detail.podcast.name, repository.imageUrl("podcast", ep.podcastId), CookieStore.cookieHeader)
                        } else null
                        ep.copy(title = title, podcastName = detail.podcast.name, coverFile = cover ?: ep.coverFile)
                    }.getOrElse { ep }
                }
            }
        }
    }

    LaunchedEffect(nav) {
        if (nav == null) loadRecent()
    }

    // Auto-play the exact episode, resuming from its saved position — a
    // recency tap plays, it does not browse. Falls back to opening the
    // podcast on fetch failure (e.g. offline streamed item).
    fun playRecentEpisode(ep: OfflineDownloader.RecentPodcastEpisode) {
        scope.launch {
            runCatching {
                val detail = repository.getPodcastDetail(ep.podcastId)
                val playable = detail.episodes
                    .filter { it.hasFile || downloader.isEpisodeDownloaded(it.id) }
                    .sortedBy { it.publishedAt ?: "" }
                val idx = playable.indexOfFirst { it.id == ep.episodeId }
                if (idx < 0) return@runCatching
                val urls = playable.map { downloader.resolveEpisodeUri(it, it.streamUrl?.let { url -> repository.absoluteUrl(url) } ?: "") }
                val ids = playable.map { it.id }
                val titles = playable.map { it.title }
                val artists = List(playable.size) { ep.podcastName }
                player.playQueue(urls, ids, titles, artists, idx, (ep.positionSeconds * 1000).toLong())
                tracker.start(ids) { itemId, posMs, durMs ->
                    val title = playable.firstOrNull { it.id == itemId }?.title ?: ""
                    downloader.saveEpisodeProgress(itemId, ep.podcastId, ep.podcastName, title, posMs / 1000.0, durMs / 1000.0)
                }
            }.onFailure {
                nav = PodcastNav(Podcast(id = ep.podcastId, name = ep.podcastName, hasCoverArt = ep.coverFile != null))
            }
        }
    }

    // Stop the tracker when this tab leaves composition entirely.
    DisposableEffect(Unit) {
        onDispose { tracker.stop() }
    }

    val currentNav = nav
    if (currentNav != null) {
        PodcastDetailView(
            nav = currentNav,
            detail = detail,
            error = detailError,
            repository = repository,
            player = player,
            downloader = downloader,
            tracker = tracker,
            onBack = { nav = null }
        )
        return
    }

    // ── List: all podcasts ─────────────────────────────────
    val listState = rememberLazyListState()
    val shouldLoadMore by remember {
        derivedStateOf {
            val lastVisible = listState.layoutInfo.visibleItemsInfo.lastOrNull() ?: return@derivedStateOf false
            lastVisible.index >= listState.layoutInfo.totalItemsCount - 4
        }
    }
    LaunchedEffect(shouldLoadMore) {
        if (shouldLoadMore) loadMore()
    }

    if (podcasts.isEmpty() && gridError == null && !initialLoaded) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
        }
        return
    }

    Column(modifier = Modifier.fillMaxSize()) {
        if (gridError != null) {
            Text("Error: $gridError", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(16.dp))
        }
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (recentEpisodes.isNotEmpty()) {
                item {
                    Text("Recently Played", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 4.dp, bottom = 4.dp))
                }
                items(recentEpisodes, key = { it.episodeId }) { ep ->
                    val displayTitle = ep.title.ifBlank { ep.podcastName.ifBlank { "Episode" } }
                    MediaTile(
                        name = displayTitle,
                        subtitle = ep.podcastName.ifBlank { null },
                        coverFile = ep.coverFile,
                        hasCover = ep.coverFile != null,
                        onClick = { playRecentEpisode(ep) }
                    )
                }
            }
            item {
                Spacer(modifier = Modifier.height(8.dp))
                Text("Podcasts", style = MaterialTheme.typography.headlineMedium)
            }
            items(podcasts, key = { it.id }) { podcast ->
                val downloaded = downloader.isPodcastDownloaded(podcast.id)
                MediaTile(
                    name = podcast.name,
                    subtitle = "${podcast.episodeCount} episodes",
                    coverUrl = if (podcast.hasCoverArt) repository.imageUrl("podcast", podcast.id) else null,
                    hasCover = podcast.hasCoverArt,
                    onClick = { nav = PodcastNav(podcast) },
                    trailing = if (downloaded) {
                        {
                            Icon(Icons.Default.DownloadDone, contentDescription = "Downloaded", modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.primary)
                        }
                    } else null
                )
            }
            if (podcasts.isEmpty()) {
                item {
                    Text(
                        "No podcasts yet",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f),
                        modifier = Modifier.padding(vertical = 32.dp)
                    )
                }
            }
        }
    }
}

// ── Podcast detail ─────────────────────────────────────────

@Composable
private fun PodcastDetailView(
    nav: PodcastNav,
    detail: PodcastDetailResponse?,
    error: String?,
    repository: MusicRepository,
    player: MusicPlayer,
    downloader: OfflineDownloader,
    tracker: LocalProgressTracker,
    onBack: () -> Unit
) {
    val podcast = nav.podcast

    Column(modifier = Modifier.fillMaxSize()) {
        // ── Breadcrumb ──
        Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onBack, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                Text("Podcasts", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
            }
            Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
            Text(podcast.name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
        }

        val detailValue = detail
        when {
            error != null -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("Error: $error", color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp))
            }
            detailValue == null -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
            }
            else -> {
                val episodes = detailValue.episodes
                // Prefer the loaded detail for header facts — nav carries only
                // a stub (e.g. from a Recently Played tile with unknown cover).
                val loadedPodcast = detailValue.podcast
                // Playable = has a server file OR downloaded locally. Queue order
                // is chronological ascending (web semantics — tapping an older
                // episode continues forward in time).
                val playableEpisodes = episodes
                    .filter { it.hasFile || downloader.isEpisodeDownloaded(it.id) }
                    .sortedBy { it.publishedAt ?: "" }
                val downloadables = episodes.filter { it.hasFile }

                fun resumeSeconds(ep: PodcastEpisode): Double {
                    val local = downloader.getEpisodeProgress(ep.id)
                    val pos = local?.positionSeconds ?: ep.positionSeconds
                    val dur = local?.durationSeconds ?: (ep.durationSeconds ?: 0.0)
                    return if (pos > 0 && (dur <= 0 || pos < dur - 10)) pos else 0.0
                }

                fun startQueue(startIdx: Int, startPosMs: Long) {
                    if (playableEpisodes.isEmpty()) return
                    val urls = playableEpisodes.map { downloader.resolveEpisodeUri(it, it.streamUrl?.let { url -> repository.absoluteUrl(url) } ?: "") }
                    val ids = playableEpisodes.map { it.id }
                    val titles = playableEpisodes.map { it.title }
                    val artists = List(playableEpisodes.size) { podcast.name }
                    player.playQueue(urls, ids, titles, artists, startIdx, startPosMs)
                    tracker.start(ids) { itemId, posMs, durMs ->
                        val title = playableEpisodes.firstOrNull { it.id == itemId }?.title ?: ""
                        downloader.saveEpisodeProgress(itemId, podcast.id, podcast.name, title, posMs / 1000.0, durMs / 1000.0)
                    }
                }

                // Resume candidate: most recently updated in-progress episode —
                // local progress first, server-reported position as fallback.
                val resumeCandidate: Pair<PodcastEpisode, Double>? = run {
                    downloader.getEpisodeResumePosition(podcast.id)?.let { (epId, pos) ->
                        playableEpisodes.firstOrNull { it.id == epId }?.let { it to pos }
                    } ?: playableEpisodes
                        .filter { it.positionSeconds > 0 && (it.durationSeconds == null || it.positionSeconds < (it.durationSeconds ?: 0.0) - 10) }
                        .maxByOrNull { it.progressUpdatedAt ?: "" }
                        ?.let { it to it.positionSeconds }
                }

                LazyColumn(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    // ── Header ──
                    item {
                        Row(modifier = Modifier.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(modifier = Modifier.size(64.dp)) {
                                if (loadedPodcast.hasCoverArt) {
                                    AsyncImage(
                                        model = repository.imageUrl("podcast", loadedPodcast.id),
                                        contentDescription = loadedPodcast.name,
                                        modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(10.dp)),
                                        contentScale = ContentScale.Crop
                                    )
                                } else {
                                    Surface(modifier = Modifier.fillMaxSize(), shape = RoundedCornerShape(10.dp), color = MaterialTheme.colorScheme.primaryContainer) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(loadedPodcast.name.first().uppercase(), fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onPrimaryContainer)
                                        }
                                    }
                                }
                            }
                            Column {
                                Text(loadedPodcast.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Text("${loadedPodcast.episodeCount} episodes", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f))
                            }
                        }
                    }
                    item {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = {
                                    val (ep, pos) = resumeCandidate ?: (playableEpisodes.firstOrNull()?.let { it to 0.0 } ?: return@Button)
                                    val idx = playableEpisodes.indexOfFirst { it.id == ep.id }.coerceAtLeast(0)
                                    startQueue(idx, (pos * 1000).toLong())
                                },
                                modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp)
                            ) {
                                Icon(Icons.Default.PlayArrow, contentDescription = null)
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(if (resumeCandidate != null) "Resume" else "Play")
                            }
                            if (downloadables.isNotEmpty()) {
                                DownloadAllButton(
                                    items = downloadables,
                                    itemId = { it.id },
                                    queueTitle = { it.title },
                                    queueArtist = { null },
                                    fileName = { episode -> downloader.podcastEpisodeBaseName(episode) },
                                    isDownloaded = { episode, _ -> downloader.isEpisodeDownloaded(episode.id) },
                                    downloadTrack = { episode, baseName, onProgress, onError ->
                                        val url = episode.streamUrl?.let { repository.absoluteUrl(it) }
                                        if (url == null) {
                                            onError("No stream URL")
                                            false
                                        } else {
                                            val cookie = CookieStore.cookieHeader
                                            val coverUrl = if (loadedPodcast.hasCoverArt) repository.imageUrl("podcast", loadedPodcast.id) else null
                                            val (ok, _) = downloader.downloadEpisode(
                                                url, baseName, podcast.id, podcast.name, cookie, episode, coverUrl, onProgress, onError
                                            ) { call ->
                                                DownloadQueue.items.find { it.id == episode.id }?.call = call
                                            }
                                            ok
                                        }
                                    },
                                    batchArtistName = podcast.name,
                                    batchAlbumTitle = "Episodes",
                                    modifier = Modifier.weight(1f)
                                )
                            }
                        }
                    }

                    // ── Episodes (newest first — server order) ──
                    items(episodes, key = { it.id }) { ep ->
                        PodcastEpisodeRow(
                            episode = ep,
                            podcastName = podcast.name,
                            downloader = downloader,
                            resumeSeconds = resumeSeconds(ep),
                            onClick = {
                                val idx = playableEpisodes.indexOfFirst { it.id == ep.id }
                                if (idx >= 0) startQueue(idx, (resumeSeconds(ep) * 1000).toLong())
                            }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PodcastEpisodeRow(
    episode: PodcastEpisode,
    podcastName: String,
    downloader: OfflineDownloader,
    resumeSeconds: Double,
    onClick: () -> Unit
) {
    val queueItem = DownloadQueue.items.find { it.id == episode.id }
    val isDownloading = queueItem?.status == DownloadQueue.Status.DOWNLOADING
    val isQueued = queueItem?.status == DownloadQueue.Status.QUEUED
    val isDownloaded = !isDownloading && !isQueued && downloader.isEpisodeDownloaded(episode.id)
    val playable = episode.hasFile || isDownloaded

    val dateStr = episode.publishedAt?.let { raw ->
        runCatching {
            Instant.parse(raw).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("MMM d, yyyy"))
        }.getOrNull()
    } ?: ""
    val durationStr = episode.durationSeconds?.let { formatDuration(it) } ?: ""
    val meta = listOfNotNull(
        dateStr.ifBlank { null },
        durationStr.ifBlank { null },
        if (resumeSeconds > 0) "· Resumed" else null
    ).joinToString(" · ")

    Surface(
        modifier = Modifier.fillMaxWidth().then(if (playable) Modifier.clickable(onClick = onClick) else Modifier),
        shape = RoundedCornerShape(10.dp),
        tonalElevation = 1.dp
    ) {
        Column {
            Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        episode.title,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        color = if (playable) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f)
                    )
                    if (meta.isNotBlank()) {
                        Text(meta, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                when {
                    isDownloading -> Icon(Icons.Default.Download, contentDescription = "Downloading", tint = MaterialTheme.colorScheme.primary)
                    isQueued -> Icon(Icons.Default.Download, contentDescription = "Queued", tint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.3f))
                    isDownloaded -> Icon(Icons.Default.DownloadDone, contentDescription = "Downloaded", tint = MaterialTheme.colorScheme.primary)
                    else -> {}
                }
            }
            if (isDownloading) {
                LinearProgressIndicator(
                    progress = { queueItem?.progress ?: 0f },
                    modifier = Modifier.fillMaxWidth().height(3.dp)
                )
            }
        }
    }
}
