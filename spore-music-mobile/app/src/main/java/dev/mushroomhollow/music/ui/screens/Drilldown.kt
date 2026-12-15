package dev.mushroomhollow.music.ui.screens

/** Describes an inline drilldown target from search results. */
sealed class Drilldown {
    data class Artist(val id: String) : Drilldown()
    data class Album(val id: String) : Drilldown()
    data class Playlist(val id: String) : Drilldown()
}
