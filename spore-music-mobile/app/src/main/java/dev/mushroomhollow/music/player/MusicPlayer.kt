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
            }
        })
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

        val mediaItems = trackUrls.mapIndexed { index, url ->
            MediaItem.Builder()
                .setUri(url)
                .setMediaId(url)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle(currentQueueTitles.getOrNull(index) ?: "")
                        .build()
                )
                .build()
        }
        exoPlayer.setMediaItems(mediaItems, startIndex, 0L)
        exoPlayer.prepare()
        exoPlayer.play()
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

        // Attach full MediaMetadata so the MediaSession (and Android Auto's
        // Now Playing card + up-next queue) shows real title/artist/album.
        val mediaItems = streamUrls.mapIndexed { index, url ->
            val track = tracks.getOrNull(index)
            MediaItem.Builder()
                .setUri(url)
                .setMediaId(track?.id ?: url)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle(track?.title ?: "")
                        .setArtist(track?.artistName ?: "")
                        .setAlbumTitle(track?.albumTitle ?: "")
                        .setTrackNumber(track?.trackNumber ?: 0)
                        .build()
                )
                .build()
        }
        // startPositionMs lets podcasts/audiobooks resume mid-item; only the
        // starting item seeks (subsequent items play from 0 — web semantics).
        exoPlayer.setMediaItems(mediaItems, startIndex, startPositionMs)
        exoPlayer.prepare()
        exoPlayer.play()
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

        val mediaItems = urls.mapIndexed { index, url ->
            MediaItem.Builder()
                .setUri(url)
                .setMediaId(ids.getOrNull(index) ?: url)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle(titles.getOrNull(index) ?: "")
                        .setArtist(artists.getOrNull(index) ?: "")
                        .build()
                )
                .build()
        }
        exoPlayer.setMediaItems(mediaItems, startIndex, startPositionMs)
        exoPlayer.prepare()
        exoPlayer.play()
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