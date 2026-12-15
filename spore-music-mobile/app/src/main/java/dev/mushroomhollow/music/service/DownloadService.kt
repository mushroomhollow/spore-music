package dev.mushroomhollow.music.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import dev.mushroomhollow.music.MainActivity
import dev.mushroomhollow.music.download.DownloadQueue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Foreground service that keeps the process alive and the CPU awake while the
 * download queue is active.
 *
 * Without it, Android suspends background processes during sleep/Doze and
 * in-flight downloads abort with "Software caused connection abort" — the
 * TCP stack drops the connection the moment the CPU sleeps. Holding a partial
 * wake lock keeps the network stack running so downloads finish even with the
 * screen off.
 *
 * Started by DownloadAllButton when a batch begins; stops itself once no
 * items are queued or downloading.
 */
class DownloadService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var wakeLock: PowerManager.WakeLock? = null
    private var watchJob: Job? = null

    private val notificationManager: NotificationManager
        get() = getSystemService(NotificationManager::class.java)

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        acquireWakeLock()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIFICATION_ID, buildNotification(null))
        if (watchJob == null) {
            watchJob = scope.launch { watchQueue() }
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    /** Poll the queue, keep the notification live, and stop when nothing is active. */
    private suspend fun CoroutineScope.watchQueue() {
        while (isActive) {
            val items = DownloadQueue.items
            val active = items.firstOrNull { it.status == DownloadQueue.Status.DOWNLOADING }
            val remaining = items.count {
                it.status == DownloadQueue.Status.QUEUED || it.status == DownloadQueue.Status.DOWNLOADING
            }
            if (remaining == 0) {
                stopSelf()
                break
            }
            notificationManager.notify(NOTIFICATION_ID, buildNotification(active, remaining))
            delay(500)
        }
    }

    private fun buildNotification(active: DownloadQueue.Item?, remaining: Int = 0): Notification {
        val pendingIntent = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val progress = active?.progress ?: 0f
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(active?.title ?: "Preparing download…")
            .setContentText(
                buildString {
                    if (active != null) append("${active.artistName} · ${active.albumTitle}")
                    if (remaining > 1) {
                        if (active != null) append(" — ")
                        append("$remaining remaining")
                    }
                }
            )
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, (progress * 100).toInt(), false)
            .build()
    }

    private fun createNotificationChannel() {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Downloads",
                NotificationManager.IMPORTANCE_LOW
            ).apply { setShowBadge(false) }
            notificationManager.createNotificationChannel(channel)
        }
    }

    /** Partial wake lock with a safety timeout so a hung connection can't pin the CPU forever. */
    private fun acquireWakeLock() {
        val pm = getSystemService(PowerManager::class.java)
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "spore-music:downloads").apply {
            setReferenceCounted(false)
            acquire(MAX_WAKE_LOCK_MS)
        }
    }

    override fun onDestroy() {
        watchJob?.cancel()
        scope.cancel()
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_ID = "spore_music_downloads"
        private const val NOTIFICATION_ID = 1002
        private const val MAX_WAKE_LOCK_MS = 2 * 60 * 60 * 1000L // 2h safety cap
    }
}
