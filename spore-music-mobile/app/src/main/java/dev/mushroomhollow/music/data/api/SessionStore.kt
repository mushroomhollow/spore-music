package dev.mushroomhollow.music.data.api

import android.content.Context
import android.content.SharedPreferences

/**
 * Persists the session token + long-lived device token across app restarts
 * using SharedPreferences. The device token is the auto-login credential:
 * when the session cookie expires, the app calls /auth/check with the device
 * token and the server silently issues a fresh session.
 */
object SessionStore {
    private const val PREFS_NAME = "spore_music_session"
    private const val KEY_TOKEN = "device_token"
    private const val KEY_DEVICE_TOKEN = "device_credential"
    private const val KEY_DEVICE_ID = "device_id"

    private var prefs: SharedPreferences? = null

    fun init(context: Context) {
        prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        // Restore saved cookie on init
        val saved = prefs?.getString(KEY_TOKEN, null)
        if (saved != null) {
            CookieStore.cookieHeader = "device_token=$saved"
        }
    }

    /**
     * Stable per-install device identifier (sent as X-Device-ID). Generated
     * once and persisted — never regenerated, so the server recognizes this
     * device across logins and can auto-login it later.
     */
    fun getDeviceId(): String {
        val existing = prefs?.getString(KEY_DEVICE_ID, null)
        if (existing != null) return existing
        val fresh = java.util.UUID.randomUUID().toString()
        prefs?.edit()?.putString(KEY_DEVICE_ID, fresh)?.apply()
        return fresh
    }

    fun saveToken(token: String) {
        prefs?.edit()?.putString(KEY_TOKEN, token)?.apply()
    }

    fun getToken(): String? = prefs?.getString(KEY_TOKEN, null)

    /** Long-lived device credential (X-Device-Token) — the auto-login key. */
    fun saveDeviceToken(token: String) {
        prefs?.edit()?.putString(KEY_DEVICE_TOKEN, token)?.apply()
    }

    fun getDeviceToken(): String? = prefs?.getString(KEY_DEVICE_TOKEN, null)

    fun clear() {
        prefs?.edit()?.remove(KEY_TOKEN)?.remove(KEY_DEVICE_TOKEN)?.apply()
        CookieStore.cookieHeader = null
    }
}
