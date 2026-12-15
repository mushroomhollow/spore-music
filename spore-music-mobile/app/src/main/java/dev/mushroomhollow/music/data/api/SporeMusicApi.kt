package dev.mushroomhollow.music.data.api

import dev.mushroomhollow.music.BuildConfig
import dev.mushroomhollow.music.data.model.*
import io.ktor.client.*
import io.ktor.client.call.*
import io.ktor.client.plugins.*
import io.ktor.client.plugins.contentnegotiation.*
import io.ktor.client.plugins.cookies.*
import io.ktor.client.plugins.logging.*
import io.ktor.client.request.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

@Serializable
data class LoginRequest(val username: String, val password: String)

@Serializable
data class LoginResponse(
    val success: Boolean = false,
    val user: AuthUser? = null,
    @SerialName("device_token") val deviceToken: String? = null,
    @SerialName("server_version") val serverVersion: String? = null,
)

@Serializable
data class AuthUser(
    val id: String = "",
    val username: String = "",
    @SerialName("display_name") val displayName: String = "",
    val role: String = "member",
)

@Serializable
data class AuthCheckResponse(
    val status: String = "",
    val user: AuthUser? = null,
    @SerialName("device_token") val deviceToken: String? = null,
    @SerialName("server_version") val serverVersion: String? = null,
)

@Serializable
data class CodeCheckResponse(
    val success: Boolean = false,
    @SerialName("reg_token") val regToken: String? = null,
    val type: String? = null,
)

/** Result of /api/auth/check — drives which screen the app shows. */
sealed class AuthCheckResult {
    data class AutoLoggedIn(val user: AuthUser?) : AuthCheckResult()
    object LoginRequired : AuthCheckResult()
    object CodeRequired : AuthCheckResult()
    object Blacklisted : AuthCheckResult()
    object Unknown : AuthCheckResult()
}

@Serializable
data class CreatePlaylistRequest(val name: String)

/**
 * API client for the Spore-Music backend.
 * Uses Ktor HttpClient with kotlinx.serialization.
 */
class SporeMusicApi {

    /**
     * Base URL of the Home server. Runtime-configurable from Settings →
     * Server URL (persisted via [ServerConfig]); defaults to the compile-time
     * BuildConfig.API_BASE_URL. Read per-request, so streams, covers, and
     * downloads follow a server switch immediately.
     */
    var baseUrl: String = ServerConfig.currentUrl()

    /**
     * Invoked when the server rejects the session (HTTP 401) on any
     * non-login endpoint. Wired to AuthManager.logout() so a stale/expired
     * session signs the user out and returns to the login screen.
     */
    var onUnauthorized: (() -> Unit)? = null

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    private val client = HttpClient {
        install(HttpCookies) {
            storage = AcceptAllCookiesStorage()
        }
        install(ContentNegotiation) {
            json(this@SporeMusicApi.json)
        }
        install(Logging) {
            level = if (BuildConfig.DEBUG) LogLevel.HEADERS else LogLevel.NONE
        }
        install(HttpTimeout) {
            requestTimeoutMillis = 120_000
            connectTimeoutMillis = 10_000
            socketTimeoutMillis = 120_000
        }
        defaultRequest {
            url(baseUrl)
            CookieStore.cookieHeader?.let {
                header(HttpHeaders.Cookie, it)
            }
            // Stable device identity + auto-login credential
            header("X-Device-ID", SessionStore.getDeviceId())
            SessionStore.getDeviceToken()?.let {
                header("X-Device-Token", it)
            }
        }
        // Auto sign-out on a rejected session (401) — except on the login
        // endpoint (401 = bad credentials) and theme endpoints (themes must
        // stay usable locally; a failed sync must never bounce to login).
        HttpResponseValidator {
            validateResponse { response ->
                val path = response.call.request.url.encodedPath
                val isAuthExempt = path.endsWith("/api/auth/login") || path.startsWith("/api/themes")
                if (response.status == HttpStatusCode.Unauthorized && !isAuthExempt) {
                    onUnauthorized?.invoke()
                }
            }
        }
    }

    /**
     * Extract and store the session cookie from a response for use
     * by Coil (images) and ExoPlayer (streaming) which make independent HTTP requests.
     */
    private fun storeSessionCookie(response: io.ktor.client.statement.HttpResponse) {
        val setCookie = response.headers[HttpHeaders.SetCookie] ?: return
        // Parse "device_token=abc123" from "device_token=abc123; Path=/; HttpOnly..."
        val tokenPart = setCookie.split(";").firstOrNull()?.trim() ?: return
        if (tokenPart.startsWith("device_token=")) {
            CookieStore.cookieHeader = tokenPart
            // Persist the token value for next app launch
            val tokenValue = tokenPart.removePrefix("device_token=")
            SessionStore.saveToken(tokenValue)
        }
    }

    // ── Artists ────────────────────────────────────────────────

    suspend fun getArtists(
        limit: Int = 10,
        offset: Int = 0,
        sort: String = "name",
        filter: String = "all",
        seed: String? = null
    ): ArtistListResponse {
        return client.get("/api/artists") {
            parameter("limit", limit)
            parameter("offset", offset)
            parameter("sort", sort)
            parameter("filter", filter)
            // Only meaningful for sort=random: the same seed gives the same order as
            // the queue request, so Play plays what the list shows.
            seed?.let { parameter("seed", it) }
        }.body()
    }

    /** Every playable track, in the order the All Artists list is sorted. */
    suspend fun getArtistQueue(
        sort: String = "name",
        filter: String = "all",
        shuffle: Boolean = false,
        seed: String? = null
    ): TrackListResponse {
        return client.get("/api/artists/queue") {
            parameter("sort", sort)
            parameter("filter", filter)
            if (shuffle) parameter("shuffle", 1)
            seed?.let { parameter("seed", it) }
        }.body()
    }

    suspend fun getArtist(id: String): ArtistDetailResponse {
        return client.get("/api/artists/$id").body()
    }

    // ── Albums ─────────────────────────────────────────────────

    suspend fun getAlbum(id: String): AlbumDetailResponse {
        return client.get("/api/albums/$id").body()
    }

    // ── Tracks ─────────────────────────────────────────────────

    suspend fun getTracks(
        albumId: String? = null,
        artistId: String? = null,
        limit: Int = 999,
        offset: Int? = null,
        shuffle: Boolean = false
    ): TrackListResponse {
        return client.get("/api/tracks") {
            albumId?.let { parameter("album_id", it) }
            artistId?.let { parameter("artist_id", it) }
            parameter("limit", limit)
            offset?.let { parameter("offset", it) }
            if (shuffle) parameter("shuffle", 1)
        }.body()
    }

    // ── Search ──────────────────────────────────────────────────

    suspend fun search(query: String): SearchResponse {
        return client.get("/api/search") {
            parameter("q", query)
        }.body()
    }

    // ── Playlists ───────────────────────────────────────────────

    suspend fun getPlaylists(): PlaylistListResponse {
        return client.get("/api/playlists").body()
    }

    suspend fun getPlaylist(id: String, shuffle: Boolean = false): PlaylistDetailResponse {
        return client.get("/api/playlists/$id") {
            if (shuffle) parameter("shuffle", 1)
        }.body()
    }

    suspend fun createPlaylist(name: String): Playlist {
        return client.post("/api/playlists") {
            contentType(ContentType.Application.Json)
            setBody(CreatePlaylistRequest(name.trim()))
        }.body<PlaylistCreateResponse>().playlist
    }

    suspend fun addTrackToPlaylist(playlistId: String, trackId: String) {
        client.post("/api/playlists/$playlistId/tracks") {
            contentType(ContentType.Application.Json)
            setBody(mapOf("track_id" to trackId))
        }
    }

    suspend fun removeTrackFromPlaylist(playlistId: String, trackId: String) {
        client.delete("/api/playlists/$playlistId/tracks/$trackId")
    }

    suspend fun deletePlaylist(playlistId: String) {
        client.delete("/api/playlists/$playlistId")
    }

    // ── Recently Played ─────────────────────────────────────────

    suspend fun getRecentlyPlayed(limit: Int = 12): RecentResponse {
        return client.get("/api/recent") {
            parameter("limit", limit)
        }.body()
    }

    // ── Favorites ──────────────────────────────────────────────

    suspend fun getFavorites(): FavoritesResponse {
        return client.get("/api/favorites").body()
    }

    // ── Stream URL builder ──────────────────────────────────────

    fun streamUrl(trackId: String): String = "$baseUrl/api/stream/$trackId"

    fun imageUrl(type: String, id: String): String = "$baseUrl/api/images/$type/$id"

    /** Resolve a server-provided RELATIVE path (stream_url/progress_url) against the base URL. */
    fun absoluteUrl(path: String): String = "$baseUrl$path"

    // ── Podcasts ────────────────────────────────────────────────

    suspend fun getPodcasts(limit: Int = 50, offset: Int = 0): PodcastListResponse {
        return client.get("/api/podcasts") {
            parameter("limit", limit)
            parameter("offset", offset)
        }.body()
    }

    suspend fun getPodcastDetail(id: String): PodcastDetailResponse {
        return client.get("/api/podcasts/$id").body()
    }

    // ── Audiobooks ──────────────────────────────────────────────

    suspend fun getAudiobooks(limit: Int = 50, offset: Int = 0): AudiobookListResponse {
        return client.get("/api/audiobooks") {
            parameter("limit", limit)
            parameter("offset", offset)
        }.body()
    }

    suspend fun getAuthorDetail(id: String): AuthorDetailResponse {
        return client.get("/api/audiobooks/authors/$id").body()
    }

    suspend fun getBookDetail(id: String): BookDetailResponse {
        return client.get("/api/audiobooks/books/$id").body()
    }

    // ── Themes ──────────────────────────────────────────────────

    suspend fun getThemes(): List<ServerTheme> {
        return client.get("/api/themes").body<ThemeListResponse>().themes
    }

    suspend fun createTheme(name: String, colors: Map<String, String>, darkMode: Boolean): ServerTheme {
        return client.post("/api/themes") {
            contentType(ContentType.Application.Json)
            setBody(buildJsonObject {
                put("name", name)
                putJsonObject("colors") { colors.forEach { (k, v) -> put(k, v) } }
                put("dark_mode", darkMode)
            })
        }.body<ThemeResponse>().theme
    }

    suspend fun updateTheme(id: String, name: String, colors: Map<String, String>, darkMode: Boolean) {
        client.put("/api/themes/$id") {
            contentType(ContentType.Application.Json)
            setBody(buildJsonObject {
                put("name", name)
                putJsonObject("colors") { colors.forEach { (k, v) -> put(k, v) } }
                put("dark_mode", darkMode)
            })
        }
    }

    suspend fun deleteTheme(id: String) {
        client.delete("/api/themes/$id")
    }

    suspend fun login(username: String, password: String): Boolean {
        return try {
            val response = client.post("/api/auth/login") {
                contentType(ContentType.Application.Json)
                setBody(LoginRequest(username, password))
            }
            if (response.status.isSuccess()) {
                storeSessionCookie(response)
                // Capture the long-lived device token (auto-login credential)
                val body = response.body<LoginResponse>()
                if (body.deviceToken != null) {
                    SessionStore.saveDeviceToken(body.deviceToken)
                }
                // Record the server version from the auth handshake
                body.serverVersion?.let { ServerConfig.recordServerVersion(it) }
                true
            } else {
                false
            }
        } catch (e: Exception) {
            false
        }
    }

    /**
     * Auth status check — the tier ladder the server answers with:
     * auto_login (session or device token valid), login_required,
     * code_required, or blacklisted (403).
     */
    suspend fun checkAuth(): AuthCheckResult {
        return try {
            val response = client.post("/api/auth/check")
            if (response.status == HttpStatusCode.Forbidden) return AuthCheckResult.Blacklisted
            if (!response.status.isSuccess()) return AuthCheckResult.Unknown
            val body = response.body<AuthCheckResponse>()
            // Record the server version from the auth handshake — present on
            // every ladder response, so it lands even before login completes.
            body.serverVersion?.let { ServerConfig.recordServerVersion(it) }
            if (body.status == "auto_login") {
                storeSessionCookie(response)
                // Device-token re-auth rotates the token — store the fresh one
                body.deviceToken?.let { SessionStore.saveDeviceToken(it) }
                AuthCheckResult.AutoLoggedIn(body.user)
            } else if (body.status == "login_required") {
                AuthCheckResult.LoginRequired
            } else {
                AuthCheckResult.CodeRequired
            }
        } catch (e: Exception) {
            AuthCheckResult.Unknown
        }
    }

    /**
     * Validate an access code. On success the server issues a short-lived
     * reg_token; the client then shows the login form (the device is now
     * recognized and the user signs in with their account).
     */
    suspend fun checkCode(code: String): Boolean {
        return try {
            val response = client.post("/api/auth/check-code") {
                contentType(ContentType.Application.Json)
                setBody(buildJsonObject { put("code", code) })
            }
            response.status.isSuccess() && response.body<CodeCheckResponse>().success
        } catch (e: Exception) {
            false
        }
    }

    fun close() {
        client.close()
    }
}
