package dev.mushroomhollow.music.data.api

import android.content.Context
import dev.mushroomhollow.music.BuildConfig
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File

/**
 * One saved server connection: its URL plus the server version captured from
 * the auth handshake (server_version in /api/auth/check + login responses).
 */
@Serializable
data class ServerInfo(
    val url: String = "",
    val version: String = ""
)

/**
 * Runtime Home-server configuration.
 *
 * The Home tab streams from the server at this URL. Unlike the compile-time
 * default (BuildConfig.API_BASE_URL), the user can point the app at any
 * self-hosted Spore-Music backend from Settings → Server URL.
 *
 * Persisted to a real local config file (filesDir/server_config.json) so the
 * chosen server survives app reloads. Also keeps a history of previously used
 * servers (most recent first, deduped, capped) — each entry tracks the server
 * version reported during authentication.
 */
object ServerConfig {

    private const val FILE_NAME = "server_config.json"
    private const val MAX_HISTORY = 10

    @Serializable
    private data class Config(
        val currentUrl: String = "",
        val currentVersion: String = "",
        val history: List<ServerInfo> = emptyList()
    )

    /** Pre-versioning layout: history was a plain list of URL strings. */
    @Serializable
    private data class LegacyConfig(
        val currentUrl: String = "",
        val history: List<String> = emptyList()
    )

    private var file: File? = null
    private var cached: Config? = null

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    fun init(context: Context) {
        if (file != null) return
        file = File(context.filesDir, FILE_NAME)
        cached = load()
        // Seed the compile-time default as the initial server + history entry
        // when no config file exists yet.
        if (cached?.currentUrl.isNullOrBlank()) {
            setServer(BuildConfig.API_BASE_URL)
        }
    }

    private fun load(): Config {
        val f = file ?: return Config()
        return try {
            if (!f.exists()) {
                Config()
            } else {
                try {
                    json.decodeFromString<Config>(f.readText())
                } catch (_: Exception) {
                    // Old layout (string history list) — migrate it forward.
                    val legacy = json.decodeFromString<LegacyConfig>(f.readText())
                    Config(
                        currentUrl = legacy.currentUrl,
                        history = legacy.history.map { ServerInfo(url = it) }
                    )
                }
            }
        } catch (_: Exception) {
            Config()
        }
    }

    private fun persist(config: Config) {
        val f = file ?: return
        try {
            f.writeText(json.encodeToString(config))
        } catch (_: Exception) {
            // Best-effort — a failed write just means the next launch falls
            // back to the previous config/default.
        }
    }

    /** Normalize a user-entered URL: trim, strip trailing slash, default scheme. */
    private fun normalize(raw: String): String {
        var url = raw.trim()
        if (url.isEmpty()) return ""
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            url = "https://$url"
        }
        while (url.endsWith("/")) url = url.dropLast(1)
        return url
    }

    /** The active server URL (falls back to the compile-time default). */
    fun currentUrl(): String = cached?.currentUrl?.takeIf { it.isNotBlank() }
        ?: BuildConfig.API_BASE_URL

    /** Version of the active server, captured from the auth handshake ("" = unknown). */
    fun currentVersion(): String = cached?.currentVersion ?: ""

    /** Previously used servers, most recent first. */
    fun history(): List<ServerInfo> = cached?.history ?: emptyList()

    /**
     * Switch to a new server URL: updates the active server, bumps it to the
     * top of the history (deduped, capped at [MAX_HISTORY]), then persists.
     */
    fun setServer(rawUrl: String) {
        val url = normalize(rawUrl)
        if (url.isEmpty()) return
        val config = cached ?: Config()
        val previous = config.history.firstOrNull { it.url == url }
        val history = buildList {
            add(ServerInfo(url = url, version = previous?.version ?: ""))
            addAll(config.history.filter { it.url != url })
        }.take(MAX_HISTORY)
        cached = Config(
            currentUrl = url,
            currentVersion = previous?.version ?: "",
            history = history
        )
        persist(cached!!)
    }

    /**
     * Record the version the current server reported during authentication.
     * Stored on the active server entry (and reflected in history).
     */
    fun recordServerVersion(version: String) {
        if (version.isBlank()) return
        val config = cached ?: Config()
        val current = config.currentUrl
        if (current.isBlank() || config.currentVersion == version) return
        cached = Config(
            currentUrl = current,
            currentVersion = version,
            history = config.history.map {
                if (it.url == current) it.copy(version = version) else it
            }
        )
        persist(cached!!)
    }
}
