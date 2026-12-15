package dev.mushroomhollow.music.player

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import dev.mushroomhollow.music.data.api.CookieStore
import dev.mushroomhollow.music.data.api.ServerConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/**
 * Album art for the media session — the picture the car, the notification and the
 * lock screen draw.
 *
 * Those surfaces read artwork from the session's MediaMetadata and from nowhere else,
 * and they cannot fetch it themselves: /api/images/... requires this app's session
 * cookie. So the bytes are resolved here and attached to whichever item is playing.
 *
 * Two sources, cheapest first:
 *  - a local file plays with the cover.jpg sitting in its own folder — that is where
 *    the downloader puts it — so downloaded playback needs no network at all;
 *  - a streamed track asks the server once per image and keeps the answer under
 *    filesDir/artwork, so the second play of an album is served from disk.
 *
 * Everything is downscaled before it is handed over. artworkData travels through a
 * binder transaction, and a multi-megabyte JPEG in a queue is how you get
 * TransactionTooLargeException.
 */
class Artwork(context: Context) {

    /** What one queue entry's art is: a file beside the media, or a server image. */
    data class Key(val localFile: File?, val imageUrl: String?)

    private val cacheDir = File(context.filesDir, "artwork").apply { mkdirs() }

    /**
     * Resolved answers for this process, keyed by file path or image URL.
     *
     * A 12-track album is one cover asked for twelve times; without this the queue
     * would decode the same JPEG repeatedly. An empty array records "asked, there is
     * none" so a 404 is not retried for every track on the album.
     */
    private val memo = java.util.concurrent.ConcurrentHashMap<String, ByteArray>()

    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    /** Long edge of the stored image. Covers are drawn a few hundred dp wide at most. */
    private val maxPx = 512

    /**
     * Art for something the server serves by id: album, artist, podcast, book, author.
     * Null when there is no id or no server configured, so the caller simply has none.
     */
    fun keyForEntity(kind: String, id: String?): Key? {
        if (id.isNullOrBlank()) return null
        val base = ServerConfig.currentUrl() ?: return null
        return Key(null, "$base/api/images/$kind/$id")
    }

    /**
     * Art for a queue entry given its media URI. Only a local file has art on the
     * device: the folder it lives in carries cover.jpg when the album was downloaded.
     */
    fun keyForUri(uri: String): Key {
        if (!uri.startsWith("file://")) return Key(null, null)
        val path = runCatching { Uri.parse(uri).path }.getOrNull() ?: return Key(null, null)
        val parent = File(path).parentFile ?: return Key(null, null)
        val beside = File(parent, "cover.jpg")
        return if (beside.exists()) Key(beside, null) else Key(null, null)
    }

    /** Resolve and shrink the art, or null if there is none to be had. */
    suspend fun bytes(key: Key): ByteArray? {
        val memoKey = key.localFile?.absolutePath ?: key.imageUrl ?: return null
        memo[memoKey]?.let { return it.takeIf { bytes -> bytes.isNotEmpty() } }

        val shrunk = withContext(Dispatchers.IO) {
            val raw = when {
                key.localFile != null && key.localFile.exists() ->
                    runCatching { key.localFile.readBytes() }.getOrNull()
                key.imageUrl != null ->
                    cached(key.imageUrl) ?: fetch(key.imageUrl)?.also { cache(key.imageUrl, it) }
                else -> null
            }
            raw?.let { shrink(it) }
        }
        memo[memoKey] = shrunk ?: ByteArray(0)
        return shrunk
    }


    private fun fetch(url: String): ByteArray? = runCatching {
        val builder = Request.Builder().url(url).get()
        CookieStore.cookieHeader?.let { builder.header("Cookie", it) }
        http.newCall(builder.build()).execute().use { response ->
            if (response.isSuccessful) response.body?.bytes() else null
        }
    }.getOrNull()

    private fun cacheName(url: String): String =
        MessageDigest.getInstance("SHA-1").digest(url.toByteArray())
            .joinToString("") { "%02x".format(it) } + ".img"

    private fun cached(url: String): ByteArray? =
        File(cacheDir, cacheName(url))
            .takeIf { it.exists() }
            ?.let { runCatching { it.readBytes() }.getOrNull() }

    private fun cache(url: String, bytes: ByteArray) {
        runCatching { File(cacheDir, cacheName(url)).writeBytes(bytes) }
    }

    /** Downscale to [maxPx] on the long edge and re-encode small enough to embed. */
    private fun shrink(raw: ByteArray): ByteArray? = runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(raw, 0, raw.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null

        var sample = 1
        while (bounds.outWidth / sample > maxPx || bounds.outHeight / sample > maxPx) sample *= 2

        val bitmap = BitmapFactory.decodeByteArray(
            raw, 0, raw.size, BitmapFactory.Options().apply { inSampleSize = sample }
        ) ?: return@runCatching null

        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
        bitmap.recycle()
        out.toByteArray()
    }.getOrNull()
}
