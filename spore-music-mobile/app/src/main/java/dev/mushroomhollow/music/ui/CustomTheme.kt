package dev.mushroomhollow.music.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import dev.mushroomhollow.music.data.api.SporeMusicApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/** A user-created theme matching the web app's 8-color-slot schema. */
@Serializable
data class CustomTheme(
    val name: String,
    /** Server-side UUID. null until first sync. */
    val serverId: String? = null,
    val dark: String = "#066176",
    val light: String = "#FBFEDF",
    val dark_accent1: String = "#099396",
    val light_accent1: String = "#EAD4AB",
    val dark_accent2: String = "#93D2BD",
    val light_accent2: String = "#D4C9A8",
    val warn: String = "#F3702A",
    val danger: String = "#E04237",
    val isDark: Boolean = false
) {
    fun toColorScheme(): ThemeColors {
        // Match the web app's applyCustomTheme logic:
        // When isDark=true, swap dark<->light and accent pairs
        return if (isDark) darkThemeColors() else lightThemeColors()
    }

    private fun lightThemeColors() = ThemeColors(
        primary = parseColor(dark_accent1),
        background = parseColor(light),
        surface = parseColor(light_accent1),
        surfaceVariant = parseColor(light_accent2),
        onSurface = parseColor(dark),
        accent = parseColor(dark_accent2),
        error = parseColor(danger)
    )

    private fun darkThemeColors() = ThemeColors(
        primary = parseColor(light_accent1),
        background = parseColor(dark),
        surface = parseColor(dark_accent1),
        surfaceVariant = parseColor(dark_accent2),
        onSurface = parseColor(light),
        accent = parseColor(light_accent2),
        error = parseColor(danger)
    )

    /** Convert to the JSON format the server API expects. */
    fun toServerColors(): Map<String, String> = mapOf(
        "dark" to dark, "light" to light,
        "dark_accent1" to dark_accent1, "light_accent1" to light_accent1,
        "dark_accent2" to dark_accent2, "light_accent2" to light_accent2,
        "warn" to warn, "danger" to danger
    )

    companion object {
        /** Build a CustomTheme from the server API response format. */
        fun fromServer(name: String, serverId: String, colors: Map<String, String>, darkMode: Boolean): CustomTheme {
            fun c(k: String, fallback: String) = colors[k] ?: fallback
            return CustomTheme(
                name = name,
                serverId = serverId,
                dark = c("dark", "#066176"),
                light = c("light", "#FBFEDF"),
                dark_accent1 = c("dark_accent1", "#099396"),
                light_accent1 = c("light_accent1", "#EAD4AB"),
                dark_accent2 = c("dark_accent2", "#93D2BD"),
                light_accent2 = c("light_accent2", "#D4C9A8"),
                warn = c("warn", "#F3702A"),
                danger = c("danger", "#E04237"),
                isDark = darkMode
            )
        }
    }
}

data class ThemeColors(
    val primary: Color,
    val background: Color,
    val surface: Color,
    val surfaceVariant: Color,
    val onSurface: Color,
    val accent: Color,
    val error: Color
)

private fun parseColor(hex: String): Color {
    val h = hex.removePrefix("#")
    val r = h.substring(0, 2).toInt(16)
    val g = h.substring(2, 4).toInt(16)
    val b = h.substring(4, 6).toInt(16)
    return Color(r, g, b)
}

/** Manages custom themes with SharedPreferences persistence + server sync. */
object CustomThemeStore {
    private const val PREFS = "spore_music_themes"
    private const val KEY_THEMES = "custom_themes"
    private const val KEY_SELECTED = "selected_theme"

    private val json = Json { ignoreUnknownKeys = true; prettyPrint = false }

    var customThemes by mutableStateOf<List<CustomTheme>>(emptyList())
        private set

    var selectedIndex by mutableStateOf(-1)
        private set

    var isSyncing by mutableStateOf(false)
        private set

    /** When false (no valid session/connection), theme operations stay local
     * and never touch the server. Driven by the app shell from auth state. */
    var serverSyncEnabled by mutableStateOf(false)

    fun init(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val stored = prefs.getString(KEY_THEMES, null)
        customThemes = if (stored != null) {
            try { json.decodeFromString<List<CustomTheme>>(stored) } catch (_: Exception) { emptyList() }
        } else emptyList()
        selectedIndex = prefs.getInt(KEY_SELECTED, -1)
    }

    /** Fetch themes from server and merge into local store. No-op when no
     * valid connection exists (themes stay local-only). */
    fun fetchFromServer(api: SporeMusicApi, context: Context) {
        if (!serverSyncEnabled) return
        isSyncing = true
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val serverThemes = api.getThemes()
                // Merge: local themes with a serverId get updated, new server themes get added
                val localMap = customThemes.associateBy { it.serverId }
                val merged = mutableListOf<CustomTheme>()
                val seenServerIds = mutableSetOf<String?>()

                for (st in serverThemes) {
                    val local = localMap[st.id]
                    if (local != null) {
                        // Server is authoritative — it has the latest data
                        merged.add(st.toCustomTheme())
                    } else {
                        // New from server
                        merged.add(st.toCustomTheme())
                    }
                    seenServerIds.add(st.id)
                }

                // Keep local themes that have no serverId (not yet synced)
                for (lt in customThemes) {
                    if (lt.serverId == null || lt.serverId !in seenServerIds) {
                        merged.add(lt)
                    }
                }

                customThemes = merged
                save(context)
            } catch (_: Exception) {
                // Silently fail — keep local data
            } finally {
                isSyncing = false
            }
        }
    }

    /** Save (create) a theme locally. Does NOT sync to server — call syncToServer separately. */
    fun add(theme: CustomTheme, context: Context) {
        customThemes = customThemes + theme
        save(context)
    }

    /** Save changes to an existing theme locally. Does NOT sync to server. */
    fun update(index: Int, theme: CustomTheme, context: Context) {
        val list = customThemes.toMutableList()
        if (index < 0 || index >= list.size) return
        list[index] = theme
        customThemes = list
        save(context)
    }

    /** Sync a newly-created theme to the server. Updates the local entry with
     * the server-assigned ID on success. Throws on failure so caller can react. */
    suspend fun syncCreateToServer(api: SporeMusicApi, theme: CustomTheme, context: Context) {
        if (!serverSyncEnabled) return // offline-friendly: stays local until a valid connection exists
        val serverTheme = api.createTheme(theme.name, theme.toServerColors(), theme.isDark)
        val idx = customThemes.indexOfLast { it.name == theme.name && it.serverId == null }
        if (idx >= 0) {
            val updated = customThemes[idx].copy(serverId = serverTheme.id)
            val list = customThemes.toMutableList()
            list[idx] = updated
            customThemes = list
            save(context)
        }
    }

    /**
     * Sync an edited theme to the server. Throws on failure so caller can react.
     */
    suspend fun syncUpdateToServer(api: SporeMusicApi, theme: CustomTheme) {
        if (!serverSyncEnabled) return // offline-friendly: edit stays local
        val sid = theme.serverId ?: throw IllegalStateException("Theme has no serverId — was it never synced?")
        api.updateTheme(sid, theme.name, theme.toServerColors(), theme.isDark)
    }

    fun delete(index: Int, context: Context, api: SporeMusicApi? = null) {
        if (index < 0 || index >= customThemes.size) return
        val removed = customThemes[index]
        val newList = customThemes.toMutableList().apply { removeAt(index) }
        customThemes = newList
        if (selectedIndex == index) selectedIndex = -1
        else if (selectedIndex > index) selectedIndex--
        save(context)
        // Delete from server if it was synced and a valid connection exists
        if (serverSyncEnabled) {
            removed.serverId?.let { sid ->
                api?.let {
                    CoroutineScope(Dispatchers.IO).launch {
                        try { it.deleteTheme(sid) } catch (_: Exception) {}
                    }
                }
            }
        }
    }

    fun select(index: Int, context: Context) {
        selectedIndex = index
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putInt(KEY_SELECTED, index).apply()
    }

    fun selectBuiltIn(context: Context) {
        selectedIndex = -1
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putInt(KEY_SELECTED, -1).apply()
    }

    fun getSelectedColors(): ThemeColors? {
        val idx = selectedIndex
        if (idx < 0 || idx >= customThemes.size) return null
        return customThemes[idx].toColorScheme()
    }

    private fun save(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(KEY_THEMES, json.encodeToString(customThemes)).apply()
    }
}
