package dev.mushroomhollow.music.ui.navigation

object Routes {
    const val LOCAL = "local"
    const val HOME = "home"
    const val SETTINGS = "settings"
    const val THEME = "theme"
    const val DOWNLOAD_QUEUE = "download_queue"
    const val DOWNLOAD_DEBUG = "download_debug"
    const val SERVER_SETTINGS = "server_settings"
    const val CREATE_THEME = "create_theme"
    const val EDIT_THEME = "edit_theme/{index}"

    /** Bottom-nav tab routes. */
    val TABS = listOf(LOCAL, SETTINGS, HOME)

    fun editTheme(index: Int) = "edit_theme/$index"
}
