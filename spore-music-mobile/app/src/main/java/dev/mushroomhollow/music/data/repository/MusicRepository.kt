package dev.mushroomhollow.music.data.repository

import dev.mushroomhollow.music.data.api.SporeMusicApi
import dev.mushroomhollow.music.data.model.*

/** Number of artists fetched per page on the home dashboard. */
const val ARTISTS_PAGE_SIZE = 10

/** Number of podcasts/audiobooks fetched per page on their grid tabs. */
const val MEDIA_PAGE_SIZE = 20

/**
 * Repository that wraps the API and provides a clean interface
 * for ViewModels and screens to consume.
 */
class MusicRepository(
    private val api: SporeMusicApi = SporeMusicApi()
) {
    suspend fun getArtists(limit: Int = ARTISTS_PAGE_SIZE, offset: Int = 0): List<Artist> {
        return api.getArtists(limit, offset).artists
    }

    suspend fun getArtistDetail(id: String): ArtistDetailResponse {
        return api.getArtist(id)
    }

    suspend fun getAlbumDetail(id: String): AlbumDetailResponse {
        return api.getAlbum(id)
    }

    suspend fun getAlbumTracks(albumId: String): List<Track> {
        return api.getTracks(albumId = albumId).tracks
    }

    /**
     * A random sample of tracks from across the ENTIRE library.
     *
     * /api/tracks is server-paginated (title ASC, max 500/page), so we draw
     * from random offsets rather than fetching everything: page 0 gives the
     * total count, then [count] tracks are pulled via ceil-divided random
     * offsets (server clamps offset past the end to an empty page, which we
     * simply skip). Each call returns a different sample — callers get a
     * fresh shuffle every time without any server-side randomness.
     */
    suspend fun fetchRandomTracks(count: Int = 50): List<Track> {
        val first = api.getTracks(limit = 1, offset = 0)
        val total = first.total
        if (total == 0) return emptyList()

        val tracks = mutableListOf<Track>()
        var attempts = 0
        while (tracks.size < count && attempts < count * 3) {
            val maxOffset = (total - 1).coerceAtLeast(0)
            val page = api.getTracks(limit = 25, offset = (0..maxOffset).random())
            tracks += page.tracks
            attempts++
            if (page.tracks.isEmpty()) break   // offset clamped past end
        }
        return tracks.distinctBy { it.id }.shuffled()
    }

    suspend fun getArtistTracks(artistId: String): List<Track> {
        return api.getTracks(artistId = artistId).tracks
    }

    suspend fun search(query: String): SearchResponse {
        return api.search(query)
    }

    suspend fun getRecentlyPlayed(limit: Int = 12): List<RecentItem> {
        return api.getRecentlyPlayed(limit).items
    }

    suspend fun getFavorites(): FavoritesResponse {
        return api.getFavorites()
    }

    suspend fun getPlaylists(): List<Playlist> {
        return api.getPlaylists().playlists
    }

    suspend fun getPlaylistDetail(id: String): PlaylistDetailResponse {
        return api.getPlaylist(id)
    }

    suspend fun createPlaylist(name: String): Playlist {
        return api.createPlaylist(name)
    }

    suspend fun addTrackToPlaylist(playlistId: String, trackId: String) {
        api.addTrackToPlaylist(playlistId, trackId)
    }

    suspend fun removeTrackFromPlaylist(playlistId: String, trackId: String) {
        api.removeTrackFromPlaylist(playlistId, trackId)
    }

    suspend fun deletePlaylist(playlistId: String) {
        api.deletePlaylist(playlistId)
    }

    fun streamUrl(trackId: String): String = api.streamUrl(trackId)

    fun imageUrl(type: String, id: String): String = api.imageUrl(type, id)

    /** Resolve a server-provided relative path (stream_url/progress_url) against the base URL. */
    fun absoluteUrl(path: String): String = api.absoluteUrl(path)

    suspend fun getPodcasts(limit: Int = MEDIA_PAGE_SIZE, offset: Int = 0): List<Podcast> {
        return api.getPodcasts(limit, offset).podcasts
    }

    suspend fun getPodcastDetail(id: String): PodcastDetailResponse {
        return api.getPodcastDetail(id)
    }

    suspend fun getAudiobooks(limit: Int = MEDIA_PAGE_SIZE, offset: Int = 0): List<AudiobookAuthor> {
        return api.getAudiobooks(limit, offset).authors
    }

    suspend fun getAuthorDetail(id: String): AuthorDetailResponse {
        return api.getAuthorDetail(id)
    }

    suspend fun getBookDetail(id: String): BookDetailResponse {
        return api.getBookDetail(id)
    }
}
