package dev.mushroomhollow.music.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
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
import dev.mushroomhollow.music.data.model.AudiobookAuthor
import dev.mushroomhollow.music.data.model.AudiobookBook
import dev.mushroomhollow.music.data.model.AuthorDetailResponse
import dev.mushroomhollow.music.data.model.BookDetailResponse
import dev.mushroomhollow.music.data.model.BookFile
import dev.mushroomhollow.music.data.repository.MEDIA_PAGE_SIZE
import dev.mushroomhollow.music.data.repository.MusicRepository
import dev.mushroomhollow.music.download.DownloadDatabase
import dev.mushroomhollow.music.download.DownloadQueue
import dev.mushroomhollow.music.download.LocalProgressTracker
import dev.mushroomhollow.music.download.OfflineDownloader
import dev.mushroomhollow.music.player.MusicPlayer
import kotlinx.coroutines.launch

private data class AudiobookNav(
    val author: AudiobookAuthor? = null,
    val book: AudiobookBook? = null
)

@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
@Composable
fun AudiobooksTab(
    repository: MusicRepository,
    player: MusicPlayer,
    downloader: OfflineDownloader
) {
    val context = LocalContext.current
    val dao = remember { DownloadDatabase.getInstance(context).downloadDao() }
    val scope = rememberCoroutineScope()
    val tracker = remember { LocalProgressTracker(player) }

    var authors by remember { mutableStateOf<List<AudiobookAuthor>>(emptyList()) }
    var initialLoaded by remember { mutableStateOf(false) }
    var isLoadingMore by remember { mutableStateOf(false) }
    var allLoaded by remember { mutableStateOf(false) }
    var gridError by remember { mutableStateOf<String?>(null) }
    var nav by remember { mutableStateOf(AudiobookNav()) }

    // Back walks up one breadcrumb level: book -> author -> audiobooks list.
    BackHandler(enabled = nav.author != null) {
        nav = if (nav.book != null) AudiobookNav(author = nav.author) else AudiobookNav()
    }
    var authorDetail by remember { mutableStateOf<AuthorDetailResponse?>(null) }
    var bookDetail by remember { mutableStateOf<BookDetailResponse?>(null) }
    var detailError by remember { mutableStateOf<String?>(null) }
    var recentAudiobooks by remember { mutableStateOf<List<OfflineDownloader.RecentAudiobook>>(emptyList()) }

    LaunchedEffect(Unit) {
        try {
            authors = repository.getAudiobooks(limit = MEDIA_PAGE_SIZE, offset = 0)
        } catch (e: Exception) { gridError = e.message }
        initialLoaded = true
    }

    val loadMore = {
        if (!isLoadingMore && !allLoaded) {
            isLoadingMore = true
            scope.launch {
                try {
                    val next = repository.getAudiobooks(limit = MEDIA_PAGE_SIZE, offset = authors.size)
                    if (next.isEmpty()) allLoaded = true else authors = authors + next
                } catch (_: Exception) { allLoaded = true }
                isLoadingMore = false
            }
        }
    }

    LaunchedEffect(nav.author?.id) {
        val id = nav.author?.id ?: return@LaunchedEffect
        authorDetail = null
        detailError = null
        try {
            authorDetail = repository.getAuthorDetail(id)
        } catch (e: Exception) { detailError = e.message }
    }

    LaunchedEffect(nav.book?.id) {
        val id = nav.book?.id ?: return@LaunchedEffect
        bookDetail = null
        detailError = null
        try {
            bookDetail = repository.getBookDetail(id)
        } catch (e: Exception) { detailError = e.message }
    }

    // Load + enrich the Recently Played row whenever the root grid becomes
    // visible again (initial mount + returning from a detail). Local Room rows
    // that lack a title/cover (streamed items, legacy rows) are enriched from
    // the server, then persisted so subsequent loads are fully offline.
    fun loadRecent() {
        scope.launch {
            val local = downloader.getRecentAudiobooks()
            recentAudiobooks = local.map { r ->
                if (r.coverFile != null && r.title.isNotBlank()) {
                    r
                } else {
                    runCatching {
                        val detail = repository.getBookDetail(r.bookId)
                        val title = detail.book.title.ifBlank { r.title }
                        val author = detail.book.authorName?.takeIf { it.isNotBlank() } ?: r.authorName
                        downloader.updateBookProgressMeta(r.bookId, title, author)
                        val cover = if (detail.book.hasCoverArt) {
                            downloader.saveBookCover(author, title, repository.imageUrl("book", r.bookId), CookieStore.cookieHeader)
                        } else null
                        r.copy(title = title, authorName = author, coverFile = cover ?: r.coverFile)
                    }.getOrElse { r }
                }
            }
        }
    }

    LaunchedEffect(nav) {
        if (nav.author == null) loadRecent()
    }

    // Auto-play the book from its in-progress file (resume) — a recency tap
    // plays, it does not browse. Falls back to opening the book on fetch
    // failure (e.g. offline streamed item).
    fun playRecentBook(r: OfflineDownloader.RecentAudiobook) {
        scope.launch {
            runCatching {
                val detail = repository.getBookDetail(r.bookId)
                val queue = detail.files.filter { it.hasFile || downloader.isBookFileDownloaded(it.id) }
                val idx = queue.indexOfFirst { it.id == r.fileId }
                if (idx < 0) return@runCatching
                val urls = queue.map { downloader.resolveBookFileUri(it, it.streamUrl?.let { url -> repository.absoluteUrl(url) } ?: "") }
                val ids = queue.map { it.id }
                val titles = queue.map { it.title }
                val artists = List(queue.size) { r.title }
                player.playQueue(urls, ids, titles, artists, idx, (r.positionSeconds * 1000).toLong())
                tracker.start(ids) { itemId, posMs, durMs ->
                    val title = queue.firstOrNull { it.id == itemId }?.title ?: ""
                    downloader.saveBookFileProgress(itemId, r.bookId, r.title, r.authorName, title, posMs / 1000.0, durMs / 1000.0)
                }
            }.onFailure {
                nav = AudiobookNav(
                    author = AudiobookAuthor(id = "", name = r.authorName),
                    book = AudiobookBook(id = r.bookId, title = r.title)
                )
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose { tracker.stop() }
    }

    // ── Author detail ──────────────────────────────────────
    val currentAuthor = nav.author
    if (currentAuthor != null && nav.book == null) {
        AuthorDetailView(
            author = currentAuthor,
            detail = authorDetail,
            error = detailError,
            repository = repository,
            downloader = downloader,
            onBack = { nav = AudiobookNav() },
            onBookClick = { book -> nav = AudiobookNav(author = currentAuthor, book = book) }
        )
        return
    }

    // ── Book detail ────────────────────────────────────────
    val currentBook = nav.book
    if (currentAuthor != null && currentBook != null) {
        BookDetailView(
            author = currentAuthor,
            book = currentBook,
            detail = bookDetail,
            error = detailError,
            repository = repository,
            player = player,
            downloader = downloader,
            tracker = tracker,
            onBack = { nav = AudiobookNav(author = currentAuthor) }
        )
        return
    }

    // ── Root: author list ──────────────────────────────────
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

    if (authors.isEmpty() && gridError == null && !initialLoaded) {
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
            if (recentAudiobooks.isNotEmpty()) {
                item {
                    Text("Recently Played", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 4.dp, bottom = 4.dp))
                }
                items(recentAudiobooks, key = { it.bookId }) { recent ->
                    val displayTitle = recent.title.ifBlank { recent.authorName.ifBlank { "Audiobook" } }
                    MediaTile(
                        name = displayTitle,
                        subtitle = recent.authorName.ifBlank { null },
                        coverFile = recent.coverFile,
                        hasCover = recent.coverFile != null,
                        onClick = { playRecentBook(recent) }
                    )
                }
            }
            item {
                Spacer(modifier = Modifier.height(8.dp))
                Text("Authors", style = MaterialTheme.typography.headlineMedium)
            }
            items(authors, key = { it.id }) { author ->
                MediaTile(
                    name = author.name,
                    subtitle = "${author.bookCount} books",
                    coverUrl = if (author.hasCoverArt) repository.imageUrl("author", author.id) else null,
                    hasCover = author.hasCoverArt,
                    onClick = { nav = AudiobookNav(author = author) }
                )
            }
            if (authors.isEmpty()) {
                item {
                    Text(
                        "No audiobooks yet",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f),
                        modifier = Modifier.padding(vertical = 32.dp)
                    )
                }
            }
        }
    }
}

// ── Author detail (books grid) ─────────────────────────────

@Composable
private fun AuthorDetailView(
    author: AudiobookAuthor,
    detail: AuthorDetailResponse?,
    error: String?,
    repository: MusicRepository,
    downloader: OfflineDownloader,
    onBack: () -> Unit,
    onBookClick: (AudiobookBook) -> Unit
) {
    Column(modifier = Modifier.fillMaxSize()) {
        Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onBack, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                Text("Audiobooks", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
            }
            Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
            Text(author.name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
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
                // Mirror the web client: books with server files in a
                // "Downloaded" section, file-less books in "No Files".
                val withFiles = detailValue.books.filter { it.fileCount > 0 }
                val noFiles = detailValue.books.filter { it.fileCount == 0 }
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    if (withFiles.isNotEmpty()) {
                        item {
                            Text("Downloaded", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
                        }
                        items(withFiles, key = { it.id }) { book ->
                            BookTile(book, repository, downloader) { onBookClick(book) }
                        }
                    }
                    if (noFiles.isNotEmpty()) {
                        item {
                            Text("No Files", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
                        }
                        items(noFiles, key = { it.id }) { book ->
                            BookTile(book, repository, downloader) { onBookClick(book) }
                        }
                    }
                    if (detailValue.books.isEmpty()) {
                        item {
                            Text(
                                "No books for this author yet",
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f),
                                modifier = Modifier.padding(vertical = 32.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}

// ── Book detail (files) ────────────────────────────────────

/** Shared book tile — cover/placeholder, file-count subtitle, download badge. */
@Composable
private fun BookTile(
    book: AudiobookBook,
    repository: MusicRepository,
    downloader: OfflineDownloader,
    onClick: () -> Unit
) {
    val downloaded = downloader.isBookDownloaded(book.id)
    MediaTile(
        name = book.title,
        subtitle = if (book.fileCount > 0) "${book.fileCount} files" else "No files",
        coverUrl = if (book.hasCoverArt) repository.imageUrl("book", book.id) else null,
        hasCover = book.hasCoverArt,
        onClick = onClick,
        trailing = if (downloaded) {
            {
                Icon(Icons.Default.DownloadDone, contentDescription = "Downloaded", modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.primary)
            }
        } else null
    )
}

@Composable
private fun BookDetailView(
    author: AudiobookAuthor,
    book: AudiobookBook,
    detail: BookDetailResponse?,
    error: String?,
    repository: MusicRepository,
    player: MusicPlayer,
    downloader: OfflineDownloader,
    tracker: LocalProgressTracker,
    onBack: () -> Unit
) {
    Column(modifier = Modifier.fillMaxSize()) {
        Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onBack, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                Text("Audiobooks", fontWeight = FontWeight.Normal, style = MaterialTheme.typography.labelLarge)
            }
            Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
            TextButton(onClick = onBack, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), modifier = Modifier.height(32.dp)) {
                Text(author.name, fontWeight = FontWeight.Normal, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(">", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge)
            Text(book.title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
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
                val files = detailValue.files
                // Prefer the loaded detail for header facts — nav carries only
                // a stub (e.g. from a Recently Played tile with unknown cover).
                val loadedBook = detailValue.book
                val loadedAuthorName = loadedBook.authorName ?: author.name
                // Queue = files with a server file OR downloaded locally, in
                // server order (chapter ASC). Resume mid-book supported.
                val queueFiles = files.filter { it.hasFile || downloader.isBookFileDownloaded(it.id) }

                fun resumeSeconds(file: BookFile): Double {
                    val local = downloader.getBookFileProgress(file.id)
                    val serverPos = detailValue.progress?.takeIf { it.bookFileId == file.id }?.positionSeconds ?: 0.0
                    val pos = local?.positionSeconds ?: serverPos
                    val dur = local?.durationSeconds ?: (file.durationSeconds ?: 0.0)
                    return if (pos > 0 && (dur <= 0 || pos < dur - 10)) pos else 0.0
                }

                fun startQueue(startIdx: Int, startPosMs: Long) {
                    if (queueFiles.isEmpty()) return
                    val urls = queueFiles.map { downloader.resolveBookFileUri(it, it.streamUrl?.let { url -> repository.absoluteUrl(url) } ?: "") }
                    val ids = queueFiles.map { it.id }
                    val titles = queueFiles.map { it.title }
                    val artists = List(queueFiles.size) { book.title }
                    player.playQueue(urls, ids, titles, artists, startIdx, startPosMs)
                    tracker.start(ids) { itemId, posMs, durMs ->
                        val title = queueFiles.firstOrNull { it.id == itemId }?.title ?: ""
                        downloader.saveBookFileProgress(itemId, book.id, book.title, author.name, title, posMs / 1000.0, durMs / 1000.0)
                    }
                }

                val resumeCandidate: Pair<BookFile, Double>? = run {
                    downloader.getBookResumePosition(book.id)?.let { (fileId, pos) ->
                        queueFiles.firstOrNull { it.id == fileId }?.let { it to pos }
                    } ?: detailValue.progress?.let { p ->
                        if (p.bookFileId != null && p.positionSeconds > 0 &&
                            (p.durationSeconds <= 0 || p.positionSeconds < p.durationSeconds - 10)
                        ) {
                            queueFiles.firstOrNull { it.id == p.bookFileId }?.let { it to p.positionSeconds }
                        } else null
                    }
                }

                val downloadables = files.filter { it.hasFile }

                LazyColumn(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    item {
                        Row(modifier = Modifier.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(modifier = Modifier.size(64.dp)) {
                                if (loadedBook.hasCoverArt) {
                                    AsyncImage(
                                        model = repository.imageUrl("book", loadedBook.id),
                                        contentDescription = loadedBook.title,
                                        modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(10.dp)),
                                        contentScale = ContentScale.Crop
                                    )
                                } else {
                                    Surface(modifier = Modifier.fillMaxSize(), shape = RoundedCornerShape(10.dp), color = MaterialTheme.colorScheme.primaryContainer) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(loadedBook.title.first().uppercase(), fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onPrimaryContainer)
                                        }
                                    }
                                }
                            }
                            Column {
                                Text(loadedBook.title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                val totalStr = if (loadedBook.totalDurationSeconds > 0) " · ${formatDuration(loadedBook.totalDurationSeconds.toDouble())}" else ""
                                Text("$loadedAuthorName · ${loadedBook.year ?: "Unknown year"} · ${files.size} files$totalStr", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                    item {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = {
                                    val (file, pos) = resumeCandidate ?: (queueFiles.firstOrNull()?.let { it to 0.0 } ?: return@Button)
                                    val idx = queueFiles.indexOfFirst { it.id == file.id }.coerceAtLeast(0)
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
                                    fileName = { file -> downloader.bookFileName(file) },
                                    isDownloaded = { file, _ -> downloader.isBookFileDownloaded(file.id) },
                                    downloadTrack = { file, fileName, onProgress, onError ->
                                        val url = file.streamUrl?.let { repository.absoluteUrl(it) }
                                        if (url == null) {
                                            onError("No stream URL")
                                            false
                                        } else {
                                            val cookie = CookieStore.cookieHeader
                                            val coverUrl = if (loadedBook.hasCoverArt) repository.imageUrl("book", loadedBook.id) else null
                                            val (ok, _) = downloader.downloadBookFile(
                                                url, fileName, book.id, book.title, loadedAuthorName, cookie, file, coverUrl, onProgress, onError
                                            ) { call ->
                                                DownloadQueue.items.find { it.id == file.id }?.call = call
                                            }
                                            ok
                                        }
                                    },
                                    batchArtistName = author.name,
                                    batchAlbumTitle = book.title,
                                    modifier = Modifier.weight(1f)
                                )
                            }
                        }
                    }

                    items(files, key = { it.id }) { file ->
                        BookFileRow(
                            file = file,
                            downloader = downloader,
                            resumeSeconds = resumeSeconds(file),
                            onClick = {
                                val idx = queueFiles.indexOfFirst { it.id == file.id }
                                if (idx >= 0) startQueue(idx, (resumeSeconds(file) * 1000).toLong())
                            }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun BookFileRow(
    file: BookFile,
    downloader: OfflineDownloader,
    resumeSeconds: Double,
    onClick: () -> Unit
) {
    val queueItem = DownloadQueue.items.find { it.id == file.id }
    val isDownloading = queueItem?.status == DownloadQueue.Status.DOWNLOADING
    val isQueued = queueItem?.status == DownloadQueue.Status.QUEUED
    val isDownloaded = !isDownloading && !isQueued && downloader.isBookFileDownloaded(file.id)
    val playable = file.hasFile || isDownloaded

    val meta = listOfNotNull(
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
                        file.title,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        color = if (playable) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f)
                    )
                    val durationStr = file.durationSeconds?.let { formatDuration(it) } ?: ""
                    val sub = listOfNotNull(durationStr.ifBlank { null }, meta.ifBlank { null }).joinToString(" · ")
                    if (sub.isNotBlank()) {
                        Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f), maxLines = 1, overflow = TextOverflow.Ellipsis)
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
