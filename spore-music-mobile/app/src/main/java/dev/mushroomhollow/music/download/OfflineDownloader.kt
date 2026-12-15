package dev.mushroomhollow.music.download

import android.content.Context
import android.os.Environment
import dev.mushroomhollow.music.data.model.BookFile
import dev.mushroomhollow.music.data.model.PodcastEpisode
import dev.mushroomhollow.music.data.model.Track
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

/**
 * Downloads media (tracks, podcast episodes, audiobook files) via HTTP to
 * .part files, then renames to final name on success. Tracks all downloads
 * in a local Room database to prevent duplicates and enable the offline
 * Local Dashboard.
 */
class OfflineDownloader(context: Context, private val dao: DownloadDao) {
    private val appContext = context.applicationContext

    private val musicDir: File
        get() = appContext.getExternalFilesDir(Environment.DIRECTORY_MUSIC)!!

    private val podcastsDir: File
        get() = appContext.getExternalFilesDir(Environment.DIRECTORY_PODCASTS)!!

    private val audiobooksDir: File
        get() = appContext.getExternalFilesDir(Environment.DIRECTORY_AUDIOBOOKS)!!

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(5, TimeUnit.MINUTES) // bounded: a dead tunnel must not hang a batch forever
        .followRedirects(true)
        .connectionPool(okhttp3.ConnectionPool(4, 30, TimeUnit.SECONDS))
        .build()

    private fun sanitizeArtist(artist: String): String =
        artist.replace("/", "_").replace("\\", "_").trim().ifBlank { "Unknown" }

    private fun albumDir(artist: String, album: String): String {
        val a = sanitizeArtist(artist)
        val b = album.replace("/", "_").replace("\\", "_").trim().ifBlank { "Unknown Album" }
        return "$a/$b"
    }

    // ── Download ────────────────────────────────────────────

    suspend fun downloadTrack(
        streamUrl: String,
        fileName: String,
        artistName: String,
        albumTitle: String,
        cookieHeader: String?,
        track: Track,
        coverUrl: String? = null,
        artistImageUrl: String? = null,
        onProgress: ((Float) -> Unit)? = null,
        onError: ((String) -> Unit)? = null,
        onStart: ((Call) -> Unit)? = null
    ): Pair<Boolean, Call?> = withContext(Dispatchers.IO) {
        // Already in DB? Skip re-download.
        if (dao.isDownloaded(track.id) > 0) {
            return@withContext Pair(true, null)
        }
        val relPath = albumDir(artistName, albumTitle)
        val dir = File(musicDir, relPath)
        dir.mkdirs()
        val outputFile = File(dir, fileName)
        val partFile = File(dir, "$fileName.part")
        try {
            val request = Request.Builder()
                .url(streamUrl).header("Accept", "*/*")
                .apply { if (!cookieHeader.isNullOrBlank()) header("Cookie", cookieHeader) }
                .build()
            val call = httpClient.newCall(request)
            // Expose the live Call BEFORE execution so the queue can cancel
            // this download mid-flight (cancel() → call.cancel()).
            onStart?.invoke(call)
            call.execute().use { response ->
                if (!response.isSuccessful) {
                    partFile.delete()
                    onError?.invoke("HTTP ${response.code} ${response.message}")
                    return@withContext Pair(false, call)
                }
                val contentLength = response.body?.contentLength() ?: -1L
                response.body?.byteStream()?.use { input ->
                    FileOutputStream(partFile).use { out ->
                        val buf = ByteArray(8192); var total = 0L; var n: Int
                        while (input.read(buf).also { n = it } != -1) {
                            out.write(buf, 0, n); total += n
                            if (contentLength > 0 && onProgress != null) onProgress(total.toFloat() / contentLength)
                        }
                    }
                } ?: run {
                    partFile.delete()
                    onError?.invoke("Empty response body")
                    return@withContext Pair(false, call)
                }
            }
            if (!partFile.renameTo(outputFile)) {
                partFile.delete()
                onError?.invoke("Could not finalize file (rename failed)")
                return@withContext Pair(false, call)
            }

            // Record in DB — replaces any legacy hash-based entry at this path
            dao.insertTrack(DownloadedTrackEntity(
                trackId = track.id,
                relativePath = "$relPath/$fileName",
                artistName = artistName,
                albumTitle = albumTitle,
                title = track.title,
                trackNumber = track.trackNumber ?: 0,
                discNumber = track.discNumber ?: 1,
                durationSeconds = track.durationSeconds ?: 0.0,
                fileSize = outputFile.length()
            ))
            // Download cover art if provided
            if (coverUrl != null) downloadImage(coverUrl, File(dir, "cover.jpg"), cookieHeader)
            // Download artist image if provided
            if (artistImageUrl != null) {
                downloadImage(artistImageUrl, File(musicDir, "${sanitizeArtist(artistName)}/artist.jpg"), cookieHeader)
            }
            Pair(true, call)
        } catch (e: Exception) {
            e.printStackTrace(); partFile.delete()
            onError?.invoke(e.message ?: "Unknown error")
            Pair(false, null)
        }
    }

    /**
     * Download a podcast episode to `Podcasts/{podcastName}/`.
     * The server's stream endpoint resolves the file's content type, so the
     * extension is derived from the response (the episode payload does not
     * carry file_name/file_format).
     */
    suspend fun downloadEpisode(
        streamUrl: String,
        baseName: String,
        podcastId: String,
        podcastName: String,
        cookieHeader: String?,
        episode: PodcastEpisode,
        coverUrl: String? = null,
        onProgress: ((Float) -> Unit)? = null,
        onError: ((String) -> Unit)? = null,
        onStart: ((Call) -> Unit)? = null
    ): Pair<Boolean, Call?> = withContext(Dispatchers.IO) {
        if (dao.isEpisodeDownloaded(episode.id) > 0) {
            return@withContext Pair(true, null)
        }
        val dir = File(podcastsDir, sanitizeArtist(podcastName))
        dir.mkdirs()
        val partFile = File(dir, "$baseName.part")
        try {
            val request = Request.Builder()
                .url(streamUrl).header("Accept", "*/*")
                .apply { if (!cookieHeader.isNullOrBlank()) header("Cookie", cookieHeader) }
                .build()
            val call = httpClient.newCall(request)
            onStart?.invoke(call)
            call.execute().use { response ->
                if (!response.isSuccessful) {
                    partFile.delete()
                    onError?.invoke("HTTP ${response.code} ${response.message}")
                    return@withContext Pair(false, call)
                }
                val outputFile = File(dir, baseName + extensionFromContentType(response.header("Content-Type")))
                val contentLength = response.body?.contentLength() ?: -1L
                response.body?.byteStream()?.use { input ->
                    FileOutputStream(partFile).use { out ->
                        val buf = ByteArray(8192); var total = 0L; var n: Int
                        while (input.read(buf).also { n = it } != -1) {
                            out.write(buf, 0, n); total += n
                            if (contentLength > 0 && onProgress != null) onProgress(total.toFloat() / contentLength)
                        }
                    }
                } ?: run {
                    partFile.delete()
                    onError?.invoke("Empty response body")
                    return@withContext Pair(false, call)
                }
                if (!partFile.renameTo(outputFile)) {
                    partFile.delete()
                    onError?.invoke("Could not finalize file (rename failed)")
                    return@withContext Pair(false, call)
                }
                val relPath = "${sanitizeArtist(podcastName)}/${outputFile.name}"
                dao.insertEpisode(DownloadedEpisodeEntity(
                    episodeId = episode.id,
                    podcastId = podcastId,
                    podcastName = podcastName,
                    title = episode.title,
                    episodeNumber = episode.episodeNumber,
                    publishedAt = episode.publishedAt,
                    durationSeconds = episode.durationSeconds ?: 0.0,
                    relativePath = relPath,
                    fileSize = outputFile.length()
                ))
                if (coverUrl != null) downloadImage(coverUrl, File(dir, "cover.jpg"), cookieHeader)
                Pair(true, call)
            }
        } catch (e: Exception) {
            e.printStackTrace(); partFile.delete()
            onError?.invoke(e.message ?: "Unknown error")
            Pair(false, null)
        }
    }

    /**
     * Download an audiobook file to `Audiobooks/{author}/{book}/`.
     * Book files carry a real file name (with extension) from the server.
     */
    suspend fun downloadBookFile(
        streamUrl: String,
        fileName: String,
        bookId: String,
        bookTitle: String,
        authorName: String,
        cookieHeader: String?,
        file: BookFile,
        coverUrl: String? = null,
        onProgress: ((Float) -> Unit)? = null,
        onError: ((String) -> Unit)? = null,
        onStart: ((Call) -> Unit)? = null
    ): Pair<Boolean, Call?> = withContext(Dispatchers.IO) {
        if (dao.isBookFileDownloaded(file.id) > 0) {
            return@withContext Pair(true, null)
        }
        val dir = File(audiobooksDir, "${sanitizeArtist(authorName)}/${sanitizeTitle(bookTitle)}")
        dir.mkdirs()
        val outputFile = File(dir, fileName)
        val partFile = File(dir, "$fileName.part")
        try {
            val request = Request.Builder()
                .url(streamUrl).header("Accept", "*/*")
                .apply { if (!cookieHeader.isNullOrBlank()) header("Cookie", cookieHeader) }
                .build()
            val call = httpClient.newCall(request)
            onStart?.invoke(call)
            call.execute().use { response ->
                if (!response.isSuccessful) {
                    partFile.delete()
                    onError?.invoke("HTTP ${response.code} ${response.message}")
                    return@withContext Pair(false, call)
                }
                val contentLength = response.body?.contentLength() ?: -1L
                response.body?.byteStream()?.use { input ->
                    FileOutputStream(partFile).use { out ->
                        val buf = ByteArray(8192); var total = 0L; var n: Int
                        while (input.read(buf).also { n = it } != -1) {
                            out.write(buf, 0, n); total += n
                            if (contentLength > 0 && onProgress != null) onProgress(total.toFloat() / contentLength)
                        }
                    }
                } ?: run {
                    partFile.delete()
                    onError?.invoke("Empty response body")
                    return@withContext Pair(false, call)
                }
                if (!partFile.renameTo(outputFile)) {
                    partFile.delete()
                    onError?.invoke("Could not finalize file (rename failed)")
                    return@withContext Pair(false, call)
                }
                val relPath = "${sanitizeArtist(authorName)}/${sanitizeTitle(bookTitle)}/${outputFile.name}"
                dao.insertBookFile(DownloadedBookFileEntity(
                    fileId = file.id,
                    bookId = bookId,
                    bookTitle = bookTitle,
                    authorName = authorName,
                    title = file.title,
                    chapterNumber = file.chapterNumber,
                    durationSeconds = file.durationSeconds ?: 0.0,
                    relativePath = relPath,
                    fileSize = outputFile.length()
                ))
                if (coverUrl != null) downloadImage(coverUrl, File(dir, "cover.jpg"), cookieHeader)
                Pair(true, call)
            }
        } catch (e: Exception) {
            e.printStackTrace(); partFile.delete()
            onError?.invoke(e.message ?: "Unknown error")
            Pair(false, null)
        }
    }

    /** Add an already-downloaded track to a playlist (no re-download). */
    suspend fun linkToPlaylist(trackId: String, playlistName: String) {
        dao.addToPlaylist(PlaylistMemberEntity(playlistName = playlistName, trackId = trackId))
    }

    /** True when the track is linked into the given local playlist. */
    fun isInPlaylist(trackId: String, playlistName: String): Boolean =
        kotlinx.coroutines.runBlocking { dao.isInPlaylist(playlistName, trackId) > 0 }

    /** Download an image file (cover art / artist image) alongside the tracks. */
    private suspend fun downloadImage(imageUrl: String, destFile: File, cookieHeader: String?) {
        withContext(Dispatchers.IO) {
            if (destFile.exists()) return@withContext
            destFile.parentFile?.mkdirs()
            try {
                val request = Request.Builder().url(imageUrl).header("Accept", "image/*")
                    .apply { if (!cookieHeader.isNullOrBlank()) header("Cookie", cookieHeader) }
                    .build()
                httpClient.newCall(request).execute().use { resp ->
                    if (!resp.isSuccessful) return@withContext
                    resp.body?.byteStream()?.use { input ->
                        FileOutputStream(destFile).use { output -> input.copyTo(output) }
                    }
                }
            } catch (_: Exception) { }
        }
    }

    // ── Query helpers ───────────────────────────────────────

    fun isTrackDownloaded(trackId: String): Boolean =
        kotlinx.coroutines.runBlocking { dao.isDownloaded(trackId) > 0 }

    fun isEpisodeDownloaded(episodeId: String): Boolean =
        kotlinx.coroutines.runBlocking { dao.isEpisodeDownloaded(episodeId) > 0 }

    fun isBookFileDownloaded(fileId: String): Boolean =
        kotlinx.coroutines.runBlocking { dao.isBookFileDownloaded(fileId) > 0 }

    /** True when at least one episode of the podcast is downloaded (grid badge). */
    fun isPodcastDownloaded(podcastId: String): Boolean =
        kotlinx.coroutines.runBlocking { dao.countEpisodesForPodcast(podcastId) > 0 }

    /** True when at least one file of the book is downloaded (grid badge). */
    fun isBookDownloaded(bookId: String): Boolean =
        kotlinx.coroutines.runBlocking { dao.countFilesForBook(bookId) > 0 }

    fun getAlbumTrackCount(artist: String, album: String): Int =
        kotlinx.coroutines.runBlocking { dao.getAlbumTrackCount(artist, album) }

    fun isAlbumDirectoryPopulated(artist: String, album: String): Boolean =
        getAlbumTrackCount(artist, album) > 0

    /** Return file URI if track is downloaded locally, else the stream URL. */
    fun resolveUri(track: Track, streamUrl: String): String {
        if (!isTrackDownloaded(track.id)) return streamUrl
        val entity = kotlinx.coroutines.runBlocking { dao.getTrack(track.id) } ?: return streamUrl
        return File(musicDir, entity.relativePath).toURI().toString()
    }

    /** Return file URI if the episode is downloaded locally, else the stream URL. */
    fun resolveEpisodeUri(episode: PodcastEpisode, streamUrl: String): String {
        if (!isEpisodeDownloaded(episode.id)) return streamUrl
        val entity = kotlinx.coroutines.runBlocking { dao.getEpisode(episode.id) } ?: return streamUrl
        return File(podcastsDir, entity.relativePath).toURI().toString()
    }

    /** Return file URI if the book file is downloaded locally, else the stream URL. */
    fun resolveBookFileUri(file: BookFile, streamUrl: String): String {
        if (!isBookFileDownloaded(file.id)) return streamUrl
        val entity = kotlinx.coroutines.runBlocking { dao.getBookFile(file.id) } ?: return streamUrl
        return File(audiobooksDir, entity.relativePath).toURI().toString()
    }

    // ── Local playback progress (Room-backed) ───────────────

    suspend fun saveEpisodeProgress(
        episodeId: String,
        podcastId: String,
        podcastName: String,
        title: String,
        positionSeconds: Double,
        durationSeconds: Double
    ) {
        dao.upsertEpisodeProgress(EpisodeProgressEntity(
            episodeId = episodeId,
            podcastId = podcastId,
            podcastName = podcastName,
            title = title,
            durationSeconds = durationSeconds,
            positionSeconds = positionSeconds.coerceAtLeast(0.0)
        ))
    }

    suspend fun saveBookFileProgress(
        fileId: String,
        bookId: String,
        bookTitle: String,
        authorName: String,
        title: String,
        positionSeconds: Double,
        durationSeconds: Double
    ) {
        dao.upsertBookFileProgress(BookFileProgressEntity(
            fileId = fileId,
            bookId = bookId,
            bookTitle = bookTitle,
            authorName = authorName,
            title = title,
            durationSeconds = durationSeconds,
            positionSeconds = positionSeconds.coerceAtLeast(0.0)
        ))
    }

    fun getEpisodeResumePosition(podcastId: String): Pair<String, Double>? =
        kotlinx.coroutines.runBlocking {
            // Most recently updated in-progress episode (not finished).
            dao.getPodcastProgress(podcastId)
                .firstOrNull { p -> p.positionSeconds > 0 && (p.durationSeconds <= 0 || p.positionSeconds < p.durationSeconds - 10) }
                ?.let { it.episodeId to it.positionSeconds }
        }

    fun getBookResumePosition(bookId: String): Pair<String, Double>? =
        kotlinx.coroutines.runBlocking {
            // Most recently updated in-progress file (not finished).
            dao.getBookProgress(bookId)
                .firstOrNull { p -> p.positionSeconds > 0 && (p.durationSeconds <= 0 || p.positionSeconds < p.durationSeconds - 10) }
                ?.let { it.fileId to it.positionSeconds }
        }

    fun getEpisodeProgress(episodeId: String): EpisodeProgressEntity? =
        kotlinx.coroutines.runBlocking { dao.getEpisodeProgress(episodeId) }

    fun getBookFileProgress(fileId: String): BookFileProgressEntity? =
        kotlinx.coroutines.runBlocking { dao.getBookFileProgress(fileId) }

    // ── Local favorites + play history (Local Dashboard) ────
    // Device-local only — nothing here touches the server.

    suspend fun setFavorite(itemId: String, type: String, title: String, artistName: String, albumName: String) {
        dao.upsertFavorite(FavoriteItemEntity(itemId = itemId, type = type, title = title, artistName = artistName, albumName = albumName))
    }

    suspend fun unsetFavorite(itemId: String) {
        dao.removeFavorite(itemId)
    }

    fun isFavorite(itemId: String): Boolean =
        kotlinx.coroutines.runBlocking { dao.isFavorite(itemId) > 0 }

    fun getFavorites(): List<FavoriteItemEntity> =
        kotlinx.coroutines.runBlocking { dao.getFavorites() }

    /** Record that a local track started playing (recently-played feed). */
    suspend fun recordPlay(track: LocalTrack, artistName: String, albumName: String) {
        val now = System.currentTimeMillis()
        // Bump an existing row rather than replacing it: a replace would reset the
        // count to 1 and "most played" would never see a second play.
        val bumped = dao.bumpPlayCount(track.trackId, now)
        if (bumped == 0) {
            dao.upsertPlayHistory(
                PlayHistoryEntity(
                    trackId = track.trackId,
                    title = track.title,
                    artistName = artistName,
                    albumName = albumName,
                    playedAt = now
                )
            )
        }
    }

    /** Plays per artist, for the local "Most played" sort. */
    suspend fun getLocalArtistPlayCounts(): Map<String, Int> =
        dao.getArtistPlayCounts().associate { it.artistName to it.plays }

    /** Latest download per artist, for the local "Recently added" sort. */
    suspend fun getLocalArtistLatestDownload(): Map<String, Long> =
        dao.getArtistLatestDownload().associate { it.artistName to it.at }

    fun getRecentPlays(limit: Int = 8): List<PlayHistoryEntity> =
        kotlinx.coroutines.runBlocking { dao.getRecentPlays(limit) }

    /** Album cover file for a locally downloaded album, if present. */
    fun albumCoverFile(artistName: String, albumName: String): File? =
        File(musicDir, "${albumDir(artistName, albumName)}/cover.jpg").takeIf { it.exists() }

    /** Persist server-enriched display metadata back into progress rows. */
    suspend fun updateEpisodeProgressTitle(episodeId: String, title: String) {
        dao.updateEpisodeProgressTitle(episodeId, title)
    }

    suspend fun updatePodcastProgressMeta(podcastId: String, podcastName: String) {
        dao.updatePodcastProgressMeta(podcastId, podcastName)
    }

    suspend fun updateBookProgressMeta(bookId: String, bookTitle: String, authorName: String) {
        dao.updateBookProgressMeta(bookId, bookTitle, authorName)
    }

    /** Download the podcast cover into its local dir; returns the file if present. */
    suspend fun savePodcastCover(podcastName: String, coverUrl: String, cookieHeader: String?): File? {
        val dest = File(File(podcastsDir, sanitizeArtist(podcastName)), "cover.jpg")
        downloadImage(coverUrl, dest, cookieHeader)
        return dest.takeIf { it.exists() }
    }

    /** Download the book cover into its local dir; returns the file if present. */
    suspend fun saveBookCover(authorName: String, bookTitle: String, coverUrl: String, cookieHeader: String?): File? {
        val dest = File(File(File(audiobooksDir, sanitizeArtist(authorName)), sanitizeTitle(bookTitle)), "cover.jpg")
        downloadImage(coverUrl, dest, cookieHeader)
        return dest.takeIf { it.exists() }
    }

    // ── Local library (DB-backed) ────────────────────────────

    suspend fun getLocalLibrary(): List<LocalArtist> = withContext(Dispatchers.IO) {
        dao.getAllTracks().groupBy { it.artistName }.map { (artist, albumGroups) ->
            LocalArtist(
                name = artist,
                albums = albumGroups.groupBy { it.albumTitle }.map { (album, tracks) ->
                    LocalAlbum(
                        name = album,
                        tracks = tracks.map { t ->
                            LocalTrack(
                                title = t.title,
                                file = File(musicDir, t.relativePath),
                                trackNumber = t.trackNumber,
                                discNumber = t.discNumber,
                                trackId = t.trackId
                            )
                        }
                    )
                },
                imageFile = File(musicDir, "${sanitizeArtist(artist)}/artist.jpg").takeIf { it.exists() }
            )
        }
    }

    suspend fun getLocalPlaylists(): List<LocalPlaylist> = withContext(Dispatchers.IO) {
        dao.getPlaylistNames().map { name ->
            val tracks = dao.getPlaylistTracks(name).map { t ->
                LocalTrack(
                    title = t.title,
                    file = File(musicDir, t.relativePath),
                    trackNumber = t.trackNumber,
                    discNumber = t.discNumber,
                    trackId = t.trackId
                )
            }
            LocalPlaylist(name = name, tracks = tracks)
        }
    }

    /** Downloaded podcasts grouped by podcast name, newest download first. */
    suspend fun getLocalPodcasts(): List<LocalPodcast> = withContext(Dispatchers.IO) {
        dao.getAllEpisodes()
            .groupBy { it.podcastName }
            .map { (name, episodes) ->
                LocalPodcast(
                    name = name,
                    episodes = episodes.sortedByDescending { it.downloadedAt }.map { e ->
                        LocalEpisode(
                            title = e.title,
                            file = File(podcastsDir, e.relativePath),
                            episodeId = e.episodeId,
                            podcastId = e.podcastId,
                            durationSeconds = e.durationSeconds,
                            publishedAt = e.publishedAt,
                            positionSeconds = dao.getEpisodeProgress(e.episodeId)?.positionSeconds ?: 0.0
                        )
                    }
                )
            }
    }

    /** Downloaded audiobooks grouped author → book. */
    suspend fun getLocalAudiobooks(): List<LocalAuthor> = withContext(Dispatchers.IO) {
        dao.getAllBookFiles()
            .groupBy { it.authorName }
            .map { (authorName, authorFiles) ->
                LocalAuthor(
                    name = authorName,
                    books = authorFiles.groupBy { it.bookTitle }.map { (bookTitle, files) ->
                        LocalBook(
                            name = bookTitle,
                            files = files.sortedWith(compareBy<DownloadedBookFileEntity> { it.chapterNumber ?: Int.MAX_VALUE }.thenBy { it.title })
                                .map { f ->
                                    LocalBookFile(
                                        title = f.title,
                                        file = File(audiobooksDir, f.relativePath),
                                        fileId = f.fileId,
                                        bookId = f.bookId,
                                        chapterNumber = f.chapterNumber,
                                        durationSeconds = f.durationSeconds,
                                        positionSeconds = dao.getBookFileProgress(f.fileId)?.positionSeconds ?: 0.0
                                    )
                                }
                        )
                    },
                    imageFile = File(audiobooksDir, "${sanitizeArtist(authorName)}/artist.jpg").takeIf { it.exists() }
                )
            }
    }

    /**
     * Recently-played feeds (local Room progress — reflects what was played
     * on THIS device; works offline). One entry per podcast/book, most
     * recently updated in-progress item first — mirrors the web's audiobook
     * feed semantics. [downloadedOnly] restricts to items that have a local
     * file (used by the Local Dashboard's offline Recently Played rows).
     */
    fun getRecentPodcastEpisodes(limit: Int = 8, downloadedOnly: Boolean = false): List<RecentPodcastEpisode> =
        kotlinx.coroutines.runBlocking {
            // Backfill display fields for rows written before the v4 schema.
            dao.backfillEpisodeProgressTitles()
            val rows = dao.getRecentEpisodes()
            val filtered = if (downloadedOnly) {
                val ids = rows.map { it.episodeId }
                val downloadedIds = ids.filter { dao.isEpisodeDownloaded(it) > 0 }.toSet()
                rows.filter { it.episodeId in downloadedIds }
            } else rows
            filtered
                .distinctBy { it.podcastId }
                .take(limit)
                .map { p ->
                    RecentPodcastEpisode(
                        episodeId = p.episodeId,
                        podcastId = p.podcastId,
                        title = p.title,
                        podcastName = p.podcastName,
                        positionSeconds = p.positionSeconds,
                        durationSeconds = p.durationSeconds,
                        coverFile = File(File(podcastsDir, sanitizeArtist(p.podcastName)), "cover.jpg").takeIf { it.exists() },
                        updatedAt = p.updatedAt
                    )
                }
        }

    fun getRecentAudiobooks(limit: Int = 8, downloadedOnly: Boolean = false): List<RecentAudiobook> =
        kotlinx.coroutines.runBlocking {
            // Backfill display fields for rows written before the v4 schema.
            dao.backfillBookFileProgressTitles()
            val rows = dao.getRecentBookFiles()
            val filtered = if (downloadedOnly) {
                val ids = rows.map { it.fileId }
                val downloadedIds = ids.filter { dao.isBookFileDownloaded(it) > 0 }.toSet()
                rows.filter { it.fileId in downloadedIds }
            } else rows
            filtered
                .distinctBy { it.bookId }
                .take(limit)
                .map { f ->
                    RecentAudiobook(
                        fileId = f.fileId,
                        bookId = f.bookId,
                        title = f.bookTitle,
                        authorName = f.authorName,
                        positionSeconds = f.positionSeconds,
                        durationSeconds = f.durationSeconds,
                        coverFile = File(File(File(audiobooksDir, sanitizeArtist(f.authorName)), sanitizeTitle(f.bookTitle)), "cover.jpg").takeIf { it.exists() },
                        updatedAt = f.updatedAt
                    )
                }
        }

    // ── Delete operations ────────────────────────────────────

    suspend fun deleteLocalTrack(track: LocalTrack) {
        withContext(Dispatchers.IO) {
            track.file.delete()
            if (track.trackId.isNotEmpty()) {
                dao.deleteTrack(track.trackId)
            }
        }
    }

    suspend fun deleteLocalAlbum(album: LocalAlbum) {
        album.tracks.forEach { deleteLocalTrack(it) }
        // Remove parent album dir if empty
        album.tracks.firstOrNull()?.file?.parentFile?.delete()
    }

    suspend fun deleteLocalArtist(artist: LocalArtist) {
        artist.albums.forEach { deleteLocalAlbum(it) }
        // Remove artist dir if empty
        val dir = File(musicDir, artist.name.replace("/", "_").replace("\\", "_").trim().ifBlank { "Unknown" })
        dir.deleteRecursively()
    }

    suspend fun deleteLocalPlaylist(playlist: LocalPlaylist) = withContext(Dispatchers.IO) {
        playlist.tracks.forEach { track ->
            // Only delete from playlist table, not the track file itself
            if (track.trackId.isNotEmpty()) {
                dao.removeFromPlaylist(playlist.name, track.trackId)
            }
        }
        dao.deletePlaylist(playlist.name)
    }

    suspend fun deleteLocalEpisode(episode: LocalEpisode) {
        withContext(Dispatchers.IO) {
            episode.file.delete()
            if (episode.episodeId.isNotEmpty()) {
                dao.deleteEpisode(episode.episodeId)
            }
            episode.file.parentFile?.delete() // remove podcast dir if empty
        }
    }

    suspend fun deleteLocalPodcast(podcast: LocalPodcast) {
        podcast.episodes.forEach { deleteLocalEpisode(it) }
        val dir = File(podcastsDir, sanitizeArtist(podcast.name))
        dir.deleteRecursively()
    }

    suspend fun deleteLocalBookFile(file: LocalBookFile) {
        withContext(Dispatchers.IO) {
            file.file.delete()
            if (file.fileId.isNotEmpty()) {
                dao.deleteBookFile(file.fileId)
            }
            file.file.parentFile?.delete() // remove book dir if empty
        }
    }

    suspend fun deleteLocalBook(book: LocalBook) {
        book.files.forEach { deleteLocalBookFile(it) }
        book.files.firstOrNull()?.file?.parentFile?.delete()
    }

    suspend fun deleteLocalAuthor(author: LocalAuthor) {
        author.books.forEach { deleteLocalBook(it) }
        val dir = File(audiobooksDir, sanitizeArtist(author.name))
        dir.deleteRecursively()
    }

    // ── Migration ───────────────────────────────────────────

    /** One-time scan: imports legacy files (pre-DB) into the Room database. */
    suspend fun migrateFromFilesystem() = withContext(Dispatchers.IO) {
        if (dao.getAllTracks().isNotEmpty()) return@withContext
        val audioExts = setOf("mp3", "flac", "m4a", "opus", "ogg")
        for (file in musicDir.walkTopDown().filter { it.extension in audioExts && it.parentFile?.name != ".part" }) {
            val rel = file.relativeTo(musicDir).path
            val parts = rel.split(File.separator)
            if (parts.size < 2) continue
            val (artist, album) = parts[0] to parts[1]
            val fn = parts.last()
            val title = fn.replace(Regex("""^\d+\s*[-–—]\s*"""), "")
                .replace(Regex("""\.\w+$"""), "").take(200)
            val pseudoId = "legacy_${rel.hashCode().toLong().toString(36)}"
            try {
                dao.insertTrack(DownloadedTrackEntity(
                    trackId = pseudoId, relativePath = rel,
                    artistName = artist, albumTitle = album,
                    title = title, discNumber = 1, fileSize = file.length()
                ))
            } catch (_: Exception) { }
        }
    }

    // ── Utility ─────────────────────────────────────────────

    fun getDownloadedTracks(): List<File> =
        musicDir.walkTopDown().filter { it.extension in listOf("flac", "mp3", "m4a", "opus", "ogg") && it.parentFile?.name != ".part" }.toList()

    fun getTotalDownloadSize(): Long = getDownloadedTracks().sumOf { it.length() }

    fun deleteTrack(fileName: String, artistName: String, albumTitle: String): Boolean {
        return File(musicDir, "${albumDir(artistName, albumTitle)}/$fileName").delete()
    }

    // ── Naming helpers ──────────────────────────────────────

    private fun sanitizeFileName(name: String): String =
        name.replace(Regex("""[\\/:*?"<>|]"""), "_").trim().ifBlank { "Episode" }

    private fun sanitizeTitle(title: String): String =
        title.replace("/", "_").replace("\\", "_").trim().ifBlank { "Unknown Book" }

    /**
     * Podcast episode base name (no extension — the downloader appends one
     * from the stream's content type). Mirrors the web convention
     * `YYYYMMDD - Title` using the LOCAL date of published_at.
     */
    fun podcastEpisodeBaseName(episode: PodcastEpisode): String {
        val title = sanitizeFileName(episode.title)
        val datePrefix = episode.publishedAt?.let { raw ->
            runCatching {
                Instant.parse(raw).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("yyyyMMdd"))
            }.getOrNull()
        }
        return if (datePrefix != null) "$datePrefix - $title" else title
    }

    /**
     * Audiobook file name: prefer the server's real file name; fall back to
     * sanitized title + format extension.
     */
    fun bookFileName(file: BookFile): String {
        file.fileName?.takeIf { it.isNotBlank() }?.let { return it }
        val ext = file.fileFormat?.takeIf { it.isNotBlank() }?.let { ".${it.lowercase()}" } ?: ".mp3"
        return sanitizeFileName(file.title) + ext
    }

    private fun extensionFromContentType(contentType: String?): String = when {
        contentType == null -> ".mp3"
        contentType.contains("mpeg") || contentType.contains("mp3") -> ".mp3"
        contentType.contains("mp4") || contentType.contains("m4a") -> ".m4a"
        contentType.contains("aac") -> ".aac"
        contentType.contains("ogg") || contentType.contains("opus") -> ".ogg"
        contentType.contains("flac") -> ".flac"
        contentType.contains("wav") -> ".wav"
        else -> ".mp3"
    }

    // ── Data classes (used by LocalScreen) ───────────────────
    data class LocalTrack(val title: String, val file: File, val trackNumber: Int = 0, val discNumber: Int = 1, val trackId: String = "")
    data class LocalAlbum(val name: String, val tracks: List<LocalTrack>) {
        val coverFile: File? get() = tracks.firstOrNull()?.file?.parentFile?.let { File(it, "cover.jpg") }?.takeIf { it.exists() }
    }
    data class LocalArtist(val name: String, val albums: List<LocalAlbum>, val imageFile: File? = null)
    data class LocalPlaylist(val name: String, val tracks: List<LocalTrack>)

    data class LocalEpisode(
        val title: String,
        val file: File,
        val episodeId: String = "",
        val podcastId: String = "",
        val durationSeconds: Double = 0.0,
        val publishedAt: String? = null,
        val positionSeconds: Double = 0.0
    )

    data class LocalPodcast(val name: String, val episodes: List<LocalEpisode>) {
        val coverFile: File? get() = episodes.firstOrNull()?.file?.parentFile?.let { File(it, "cover.jpg") }?.takeIf { it.exists() }
    }

    data class LocalBookFile(
        val title: String,
        val file: File,
        val fileId: String = "",
        val bookId: String = "",
        val chapterNumber: Int? = null,
        val durationSeconds: Double = 0.0,
        val positionSeconds: Double = 0.0
    )

    data class LocalBook(val name: String, val files: List<LocalBookFile>) {
        val coverFile: File? get() = files.firstOrNull()?.file?.parentFile?.let { File(it, "cover.jpg") }?.takeIf { it.exists() }
    }

    data class LocalAuthor(val name: String, val books: List<LocalBook>, val imageFile: File? = null)

    // ── Recency data classes (Recently Played feeds) ────────

    data class RecentPodcastEpisode(
        val episodeId: String,
        val podcastId: String,
        val title: String,
        val podcastName: String,
        val positionSeconds: Double,
        val durationSeconds: Double,
        val coverFile: File?,
        val updatedAt: Long = 0L
    )

    data class RecentAudiobook(
        val fileId: String,
        val bookId: String,
        val title: String,
        val authorName: String,
        val positionSeconds: Double,
        val durationSeconds: Double,
        val coverFile: File? = null,
        val updatedAt: Long = 0L
    )
}
