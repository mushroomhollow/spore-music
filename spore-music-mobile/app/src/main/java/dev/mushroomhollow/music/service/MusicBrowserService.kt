package dev.mushroomhollow.music.service

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import dev.mushroomhollow.music.MainActivity
import dev.mushroomhollow.music.player.MusicPlayer

/**
 * Media playback + Android Auto in a single service.
 *
 * MediaLibraryService extends MediaSessionService, so it serves as both the
 * playback session (transport controls, lockscreen, Android Auto now-playing)
 * and the browse service (the car's app list). The shared ExoPlayer from
 * [MusicPlayer] is used, so anything playing in the app is controllable from
 * the car: play / pause / next / previous.
 *
 * The browse tree is intentionally minimal — Android Auto is used to control
 * whatever is already playing, not to browse the library.
 */
class MusicBrowserService : MediaLibraryService() {

    private var mediaSession: MediaLibrarySession? = null

    override fun onCreate() {
        super.onCreate()

        createNotificationChannel()

        val player = MusicPlayer.getInstance(this).player

        val intent = Intent(this, MainActivity::class.java)
        val pendingIntent = PendingIntent.getActivity(
            this, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        // startForeground() here satisfies the foreground-service contract when
        // the service is started via startForegroundService() from playback.
        // Without it the system throws ForegroundServiceDidNotStartInTimeException
        // ~5s after play() starts the service. Media3 then takes over the
        // notification content through the session's notification provider.
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Spore Music")
            .setContentText("Playing music")
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .build()
        startForeground(NOTIFICATION_ID, notification)

        mediaSession = MediaLibrarySession.Builder(this, player, callback)
            .setSessionActivity(pendingIntent)
            .build()
    }

    /** Minimal library: a root that has no children. Transport controls work regardless. */
    private val callback = object : MediaLibrarySession.Callback {
        override fun onGetLibraryRoot(
            session: MediaLibrarySession,
            controller: MediaSession.ControllerInfo,
            params: MediaLibraryService.LibraryParams?
        ): ListenableFuture<LibraryResult<MediaItem>> {
            val rootItem = MediaItem.Builder()
                .setMediaId(BROWSER_ROOT)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle("Spore Music")
                        // Media3 1.5.1 LibraryResult.ofItem asserts BOTH flags
                        // must be specified: a browsable container root is
                        // browsable and not playable.
                        .setIsBrowsable(true)
                        .setIsPlayable(false)
                        .build()
                )
                .build()
            return Futures.immediateFuture(LibraryResult.ofItem(rootItem, null))
        }

        override fun onGetChildren(
            session: MediaLibrarySession,
            controller: MediaSession.ControllerInfo,
            parentId: String,
            page: Int,
            pageSize: Int,
            params: MediaLibraryService.LibraryParams?
        ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
            // No browse tree by design — the car controls whatever is playing.
            return Futures.immediateFuture(LibraryResult.ofItemList(emptyList(), null))
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession {
        return requireNotNull(mediaSession)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Music Playback",
                NotificationManager.IMPORTANCE_LOW
            ).apply { setShowBadge(false) }
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(channel)
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val player = MusicPlayer.getInstance(this).player
        if (!player.playWhenReady || player.mediaItemCount == 0) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        mediaSession?.release()
        mediaSession = null
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_ID = "spore_music_playback"
        private const val NOTIFICATION_ID = 1001
        private const val BROWSER_ROOT = "__ROOT__"
    }
}
