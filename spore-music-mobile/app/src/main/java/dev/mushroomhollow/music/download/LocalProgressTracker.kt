package dev.mushroomhollow.music.download

import dev.mushroomhollow.music.player.MusicPlayer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Auto-saves playback position for the CURRENT media item of a queue into the
 * local Room database (podcasts + audiobooks). Mirrors the web player's
 * progress_url pattern: save every ~5s while playing, and immediately when
 * playback pauses. The item id is derived from the queue's current index, so
 * auto-advance saves each item under its own id.
 *
 * Local-only by design — the Local Dashboard must work fully offline, so
 * resume never depends on the server.
 */
class LocalProgressTracker(private val player: MusicPlayer) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var job: Job? = null
    private var items: List<String> = emptyList()
    private var save: (suspend (itemId: String, positionMs: Long, durationMs: Long) -> Unit)? = null

    /**
     * Start tracking a queue. [items] holds the server ids in the same order
     * as the player queue; [save] persists (itemId, positionMs, durationMs).
     */
    fun start(items: List<String>, save: suspend (String, Long, Long) -> Unit) {
        stop()
        this.items = items
        this.save = save
        job = scope.launch {
            var wasPlaying = player.isPlaying
            var lastSave = System.currentTimeMillis()
            while (isActive) {
                delay(1_000)
                val playing = player.isPlaying
                if (!playing && wasPlaying) {
                    flush() // pause detected → persist position now
                } else if (playing && System.currentTimeMillis() - lastSave >= 5_000) {
                    flush()
                    lastSave = System.currentTimeMillis()
                }
                wasPlaying = playing
            }
        }
    }

    /** Persist the current item's position immediately (pause / cleanup). */
    suspend fun flush() {
        // Only save when the player is still on the queue we track — if the
        // user started a different queue (music album, another podcast), the
        // indices no longer map to our items.
        if (player.currentQueue != items) return
        val id = items.getOrNull(player.currentIndex) ?: return
        // Read ExoPlayer directly — MusicPlayer.currentPositionMs is snapshot
        // state that only the player screen/bar UI poll updates (and only
        // while visible); it is 0 elsewhere and would zero out progress.
        save?.invoke(id, player.player.currentPosition, player.player.duration)
    }

    fun stop() {
        job?.cancel()
        job = null
        items = emptyList()
        save = null
    }
}
