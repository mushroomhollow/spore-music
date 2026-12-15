package dev.mushroomhollow.music.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** Persists theme preference to SharedPreferences. */
object ThemeManager {
    private const val PREFS = "spore_music_prefs"
    private const val KEY_THEME = "theme_dark"

    var isDarkMode by mutableStateOf(false)
        private set

    /** Load saved preference (call once at app init). */
    fun init(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        isDarkMode = prefs.getBoolean(KEY_THEME, false)
    }

    /** Toggle and persist. */
    fun setDarkMode(enabled: Boolean, context: Context) {
        isDarkMode = enabled
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_THEME, enabled)
            .apply()
    }
}
