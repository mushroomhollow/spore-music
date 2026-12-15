package dev.mushroomhollow.music.data.api

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * What the auth screen should show. Populated by checkAuth() so a brand-new
 * device (code_required) sees the access-code entry, a known device/network
 * (login_required) sees username+password, and a blocked IP sees the blocked
 * message instead of an endless login loop.
 */
enum class AuthMode { CHECKING, LOGIN, CODE, BLOCKED }

/**
 * Manages authentication state and login/logout operations.
 * Restores session from SharedPreferences on init, then verifies it against
 * the server via /auth/check — which also silently re-authenticates via the
 * long-lived device token when the session cookie has expired.
 */
class AuthManager(private val api: SporeMusicApi) {

    private val _isLoggedIn = MutableStateFlow(false)
    val isLoggedIn: StateFlow<Boolean> = _isLoggedIn.asStateFlow()

    private val _mode = MutableStateFlow(AuthMode.CHECKING)
    val mode: StateFlow<AuthMode> = _mode.asStateFlow()

    init {
        // Auto-restore session from saved token
        if (SessionStore.getToken() != null) {
            _isLoggedIn.value = true
        }
    }

    /**
     * Verify/refresh the session against the server. Called on app start and
     * when a request comes back 401. Returns true if a session now exists
     * (either the saved cookie was still valid or the device token silently
     * re-authenticated). A network failure (Unknown) leaves the current state
     * untouched so an offline start doesn't bounce a valid session to login.
     */
    suspend fun reauth(): Boolean {
        when (val result = api.checkAuth()) {
            is AuthCheckResult.AutoLoggedIn -> { _isLoggedIn.value = true }
            is AuthCheckResult.LoginRequired -> {
                _isLoggedIn.value = false
                _mode.value = AuthMode.LOGIN
            }
            is AuthCheckResult.CodeRequired -> {
                _isLoggedIn.value = false
                _mode.value = AuthMode.CODE
            }
            is AuthCheckResult.Blacklisted -> {
                _isLoggedIn.value = false
                _mode.value = AuthMode.BLOCKED
            }
            is AuthCheckResult.Unknown -> { /* keep current state */ }
        }
        return _isLoggedIn.value
    }

    /** Attempt login, returns true on success. */
    suspend fun login(username: String, password: String): Boolean {
        val ok = api.login(username, password)
        if (ok) _isLoggedIn.value = true
        return ok
    }

    /**
     * Validate an access code. On success the server recognizes this device —
     * switch to the login form so the user signs in with their account.
     * Returns true if the code was valid.
     */
    suspend fun redeemCode(code: String): Boolean {
        val ok = api.checkCode(code)
        if (ok) _mode.value = AuthMode.LOGIN
        return ok
    }

    /** User explicitly switches to the username/password form. */
    fun forceLoginMode() {
        _mode.value = AuthMode.LOGIN
    }

    fun logout() {
        _isLoggedIn.value = false
        _mode.value = AuthMode.LOGIN
        SessionStore.clear()
    }
}
