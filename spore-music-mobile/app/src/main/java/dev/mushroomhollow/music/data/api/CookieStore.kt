package dev.mushroomhollow.music.data.api

/**
 * Shared cookie store for passing the session cookie
 * from Ktor (login) to Coil (images) and ExoPlayer (streaming).
 */
object CookieStore {
    /** Raw Cookie header value, e.g. "device_token=abc123" */
    var cookieHeader: String? = null
}
