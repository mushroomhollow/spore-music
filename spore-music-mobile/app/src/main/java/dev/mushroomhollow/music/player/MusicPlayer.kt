package dev.mushroomhollow.music.player

import android.content.Context
import android.content.Intent
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import dev.mushroomhollow.music.data.api.CookieStore
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Singleton-style audio player using Media3 ExoPlayer.
 * Manages a queue of tracks, playback state, and metadata.
 */
class MusicPlayer private constructor(context: Context) {

    private val appContext = context.applicationContext

    private val dataSourceFactory = DefaultDataSource.Factory(
        context,
        object : HttpDataSource.Factory {
            override fun createDataSource(): HttpDataSource {
                return DefaultHttpDataSource.Factory().apply {
                    CookieStore.cookieHeader?.let { cookie ->
                        setDefaultRequestProperties(mapOf("Cookie" to cookie))
                    }
                }.createDataSource()
            }
            override fun setDefaultRequestProperties(
                defaultRequestProperties: Map<String, String>
            ): HttpDataSource.Factory = this
        }
    )

    private val exoPlayer: ExoPlayer = ExoPlayer.Builder(context)
        .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build(),
            true // handleAudioFocus — ExoPlayer manages focus; USAGE_MEDIA + MUSIC is the
            // documented Android Auto config (default CONTENT_TYPE_UNKNOWN is not routed
            // to the media channel by some head units)
        )
        .build()

    // ── Session artwork ──────────────────────────────────────────
    // Android Auto, the notification and the lock screen draw art from the session's
    // MediaMetadata and from nowhere else, and they cannot fetch it themselves — the
    // image endpoint needs this app's session cookie. Every queued entry keeps a Key,
    // and whichever one starts playing has its cover resolved and attached.
    private val artwork by lazy { Artwork(appContext) }
    private val artworkKeys = mutableListOf<Artwork.Key?>()
    private var artworkInFlight: String? = null
    private var artworkJob: Job? = null
    private val artworkScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    /** Everything needed to build — and later rebuild, with art — one queue entry. */
    private data class QueueEntry(
        val uri: String,
        val mediaId: String,
        val title: String,
        val artist: String = "",
        val album: String = "",
        val trackNumber: Int = 0
    )

    private val queueEntries = mutableListOf<QueueEntry>()

    private fun itemFor(entry: QueueEntry, art: ByteArray? = null): MediaItem {
        val metadata = MediaMetadata.Builder()
            .setTitle(entry.title)
            .setArtist(entry.artist)
            .setAlbumTitle(entry.album)
            .setTrackNumber(entry.trackNumber)
            .apply { if (art != null) setArtworkData(art, MediaMetadata.PICTURE_TYPE_FRONT_COVER) }
            .build()
        return MediaItem.Builder()
            .setUri(entry.uri)
            .setMediaId(entry.mediaId)
            .setMediaMetadata(metadata)
            .build()
    }

    // Reactive state for Compose
    var isPlaying by mutableStateOf(false)
        private set
    var currentPositionMs by mutableStateOf(0L)
        private set
    var durationMs by mutableStateOf(0L)
        private set

    init {
        exoPlayer.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                isPlaying = exoPlayer.isPlaying
                durationMs = exoPlayer.duration
            }
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                this@MusicPlayer.isPlaying = isPlaying
            }
            override fun onPositionDiscontinuity(
                oldPosition: Player.PositionInfo,
                newPosition: Player.PositionInfo,
                reason: Int
            ) {
                durationMs = exoPlayer.duration
            }
            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                // Called when the current media item changes — auto-advance,
                // skip next/prev, seek, or playlist change.
                updateCurrentTrack()
                attachArtwork(exoPlayer.currentMediaItemIndex)
                prefetchArtwork(exoPlayer.currentMediaItemIndex)
            }
        })
    }

    /**
     * Attach the current entry's cover to its session metadata.
     *
     * This is the fallback, not the main path: [prefetchArtwork] attaches art to the
     * items ahead of the playhead before they start, so the playing item normally
     * already carries art and nothing is replaced mid-track. What is left for this
     * function is the one case prefetch cannot cover — a streamed album on its first
     * play, where no cover is cached yet — and there the replacement happens once per
     * album rather than once per track.
     *
     * It runs off the main thread so pressing play never waits on a fetch, and the
     * artworkData guard keeps a second pass from rebuilding an item that has art.
     */
    private fun attachArtwork(index: Int) {
        if (index < 0 || index >= exoPlayer.mediaItemCount) return
        val key = artworkKeys.getOrNull(index) ?: return
        if (exoPlayer.getMediaItemAt(index).mediaMetadata.artworkData != null) return

        val mediaId = exoPlayer.getMediaItemAt(index).mediaId
        if (artworkInFlight == mediaId) return
        artworkInFlight = mediaId

        artworkScope.launch {
            try {
                val bytes = artwork.bytes(key) ?: return@launch
                val now = exoPlayer.currentMediaItemIndex
                if (now < 0 || now >= exoPlayer.mediaItemCount) return@launch
                val entry = queueEntries.getOrNull(now) ?: return@launch
                if (entry.mediaId != mediaId) return@launch
                exoPlayer.replaceMediaItem(now, itemFor(entry, bytes))
            } finally {
                if (artworkInFlight == mediaId) artworkInFlight = null
            }
        }
    }

    /**
     * Resolve art for the items just ahead of [from] and attach it to them.
     *
     * Replacing a media item that is *not* the current one cannot disturb playback:
     * only that item's source is rebuilt, and it is not running. So each track starts
     * with its cover already in the session metadata and the car draws it from the
     * first frame, instead of being replaced while it plays.
     *
     * The window is deliberately small. A "play all artists" queue can be thousands of
     * tracks, and resolving an album cover a thousand tracks early is a request for a
     * picture nobody is about to see.
     */
    private fun prefetchArtwork(from: Int, ahead: Int = 8) {
        if (from < 0) return
        artworkJob?.cancel()
        artworkJob = artworkScope.launch {
            for (index in from until minOf(from + ahead, queueEntries.size)) {
                if (index == exoPlayer.currentMediaItemIndex) continue
                val entry = queueEntries.getOrNull(index) ?: continue
                val key = artworkKeys.getOrNull(index) ?: continue
                if (index >= exoPlayer.mediaItemCount) continue
                if (exoPlayer.getMediaItemAt(index).mediaMetadata.artworkData != null) continue

                val bytes = artwork.bytes(key) ?: continue

                // The queue may have been replaced while the cover was being fetched.
                if (queueEntries.getOrNull(index)?.mediaId != entry.mediaId) continue
                if (index >= exoPlayer.mediaItemCount) continue
                exoPlayer.replaceMediaItem(index, itemFor(entry, bytes))
            }
        }
    }

    /** Update reactive state from the current ExoPlayer position. */
    private fun updateCurrentTrack() {
        val newIndex = exoPlayer.currentMediaItemIndex
        if (newIndex >= 0 && newIndex != currentIndex) {
            currentIndex = newIndex
            currentTrackId = currentQueue.getOrNull(newIndex)
            if (currentTrackList.isNotEmpty()) {
                val track = currentTrackList.getOrNull(newIndex)
                currentTrackTitle = track?.title
                currentTrackArtist = track?.artistName
            } else {
                currentTrackTitle = currentQueueTitles.getOrNull(newIndex)
                currentTrackArtist = currentQueueArtists.getOrNull(newIndex)
            }
        }
    }

    var currentQueue: List<String> = emptyList() // track IDs or file URIs
    var currentQueueTitles: List<String> = emptyList() // display titles for queue screen
    var currentQueueArtists: List<String> = emptyList() // display artists for queue playback
    var currentIndex by mutableStateOf(-1)
    var currentTrackTitle by mutableStateOf<String?>(null)
    var currentTrackArtist by mutableStateOf<String?>(null)
    // Track id of the currently playing item (null for bare-URL queues).
    // Lets UI actions like add-to-playlist act on the current song.
    var currentTrackId by mutableStateOf<String?>(null)
    // Where the current queue came from: 'server' (Home) or 'local'
    // (device downloads). Add-to-playlist uses this to pick which playlist
    // store to target. Null = unknown/bare-URL queue (no add button).
    var currentTrackSource by mutableStateOf<String?>(null)
    private var currentTrackList: List<dev.mushroomhollow.music.data.model.Track> = emptyList()

    val player: Player get() = exoPlayer

    fun play(trackUrls: List<String>, startIndex: Int = 0, trackIds: List<String>? = null, source: String? = null) {
        currentQueue = trackIds ?: trackUrls
        currentIndex = startIndex
        currentTrackId = trackIds?.getOrNull(startIndex)
        currentTrackSource = source
        currentTrackList = emptyList() // clear streaming metadata
        currentQueueTitles = trackUrls.map { uri ->
            val raw = java.net.URLDecoder.decode(
                uri.substringAfterLast("/").substringBeforeLast("."),
                "UTF-8"
            )
            raw.replace(Regex("""^\d+\s*[-–—]\s*"""), "")
        }

        queueEntries.clear()
        queueEntries.addAll(trackUrls.mapIndexed { index, url ->
            QueueEntry(uri = url, mediaId = url, title = currentQueueTitles.getOrNull(index) ?: "")
        })
        artworkKeys.clear()
        artworkKeys.addAll(trackUrls.map { artwork.keyForUri(it) })

        exoPlayer.setMediaItems(queueEntries.map { itemFor(it) }, startIndex, 0L)
        exoPlayer.prepare()
        exoPlayer.play()
        attachArtwork(startIndex)
        prefetchArtwork(startIndex)
        currentTrackTitle = currentQueueTitles.getOrNull(startIndex)
        startForegroundService()
    }

    private fun startForegroundService() {
        val intent = Intent(appContext, dev.mushroomhollow.music.service.MusicBrowserService::class.java)
        appContext.startForegroundService(intent)
    }

    /** Play with track metadata for the mini player bar. */
    fun playWithMetadata(
        streamUrls: List<String>,
        tracks: List<dev.mushroomhollow.music.data.model.Track>,
        startIndex: Int = 0,
        startPositionMs: Long = 0
    ) {
        currentQueue = tracks.map { it.id }
        currentIndex = startIndex
        currentTrackList = tracks
        currentQueueTitles = tracks.map { it.title }
        currentTrackId = tracks.getOrNull(startIndex)?.id
        currentTrackSource = "server"

        // Full metadata so the MediaSession (Android Auto's Now Playing card and the
        // up-next queue) shows real title/artist/album, and each entry remembers where
        // its cover would come from.
        queueEntries.clear()
        queueEntries.addAll(streamUrls.mapIndexed { index, url ->
            val track = tracks.getOrNull(index)
            QueueEntry(
                uri = url,
                mediaId = track?.id ?: url,
                title = track?.title ?: "",
                artist = track?.artistName ?: "",
                album = track?.albumTitle ?: "",
                trackNumber = track?.trackNumber ?: 0
            )
        })
        artworkKeys.clear()
        artworkKeys.addAll(tracks.map { t ->
            artwork.keyForEntity("album", t.albumId) ?: artwork.keyForEntity("artist", t.artistId)
        })

        // startPositionMs lets podcasts/audiobooks resume mid-item; only the
        // starting item seeks (subsequent items play from 0 — web semantics).
        exoPlayer.setMediaItems(queueEntries.map { itemFor(it) }, startIndex, startPositionMs)
        exoPlayer.prepare()
        exoPlayer.play()
        attachArtwork(startIndex)
        prefetchArtwork(startIndex)
        currentTrackTitle = tracks.getOrNull(startIndex)?.title
        currentTrackArtist = tracks.getOrNull(startIndex)?.artistName
        startForegroundService()
    }

    /**
     * Generic queue playback for non-Track media (podcast episodes, audiobook
     * files). Parallel lists: [urls], [ids] (server ids — also media ids),
     * [titles], [artists]. Only the starting item resumes at
     * [startPositionMs]; the rest start from 0.
     */
    fun playQueue(
        urls: List<String>,
        ids: List<String>,
        titles: List<String>,
        artists: List<String>,
        startIndex: Int = 0,
        startPositionMs: Long = 0
    ) {
        currentQueue = ids
        currentIndex = startIndex
        currentTrackList = emptyList()
        currentQueueTitles = titles
        currentQueueArtists = artists
        currentTrackId = ids.getOrNull(startIndex)
        currentTrackSource = "local"

        queueEntries.clear()
        queueEntries.addAll(urls.mapIndexed { index, url ->
            QueueEntry(
                uri = url,
                mediaId = ids.getOrNull(index) ?: url,
                title = titles.getOrNull(index) ?: "",
                artist = artists.getOrNull(index) ?: ""
            )
        })
        artworkKeys.clear()
        artworkKeys.addAll(urls.map { artwork.keyForUri(it) })

        exoPlayer.setMediaItems(queueEntries.map { itemFor(it) }, startIndex, startPositionMs)
        exoPlayer.prepare()
        exoPlayer.play()
        attachArtwork(startIndex)
        prefetchArtwork(startIndex)
        currentTrackTitle = titles.getOrNull(startIndex)
        currentTrackArtist = artists.getOrNull(startIndex)
        startForegroundService()
    }

    fun playNext() {
        if (currentIndex < currentQueue.size - 1) {
            exoPlayer.seekToNextMediaItem()
            currentIndex = exoPlayer.currentMediaItemIndex
            currentTrackId = currentQueue.getOrNull(currentIndex)
            if (currentTrackList.isNotEmpty()) {
                val track = currentTrackList.getOrNull(currentIndex)
                currentTrackTitle = track?.title
                currentTrackArtist = track?.artistName
            } else {
                currentTrackTitle = currentQueueTitles.getOrNull(currentIndex)
                currentTrackArtist = currentQueueArtists.getOrNull(currentIndex)
            }
        }
    }

    fun playPrevious() {
        if (currentIndex > 0) {
            exoPlayer.seekToPreviousMediaItem()
            currentIndex = exoPlayer.currentMediaItemIndex
            currentTrackId = currentQueue.getOrNull(currentIndex)
            if (currentTrackList.isNotEmpty()) {
                val track = currentTrackList.getOrNull(currentIndex)
                currentTrackTitle = track?.title
                currentTrackArtist = track?.artistName
            } else {
                currentTrackTitle = currentQueueTitles.getOrNull(currentIndex)
                currentTrackArtist = currentQueueArtists.getOrNull(currentIndex)
            }
        }
    }

    fun togglePlayPause() {
        if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
    }

    fun seekTo(positionMs: Long) {
        exoPlayer.seekTo(positionMs)
    }

    fun release() {
        exoPlayer.release()
    }

    companion object {
        @Volatile
        private var instance: MusicPlayer? = null

        fun getInstance(context: Context): MusicPlayer {
            return instance ?: synchronized(this) {
                instance ?: MusicPlayer(context.applicationContext).also { instance = it }
            }
        }
    }
}