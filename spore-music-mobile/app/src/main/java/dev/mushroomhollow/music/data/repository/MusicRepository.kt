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
    suspend fun getArtists(
        limit: Int = ARTISTS_PAGE_SIZE,
        offset: Int = 0,
        sort: String = "name",
        filter: String = "all",
        seed: String? = null
    ): List<Artist> {
        return api.getArtists(limit, offset, sort, filter, seed).artists
    }

    /**
     * Every playable track, in the order the All Artists list is sorted. [seed] makes a
     * random order reproducible across the two calls.
     */
    suspend fun getArtistQueue(
        sort: String,
        filter: String,
        shuffle: Boolean = false,
        seed: String? = null
    ): List<Track> {
        return api.getArtistQueue(sort, filter, shuffle, seed).tracks
    }

    suspend fun getArtistDetail(id: String): ArtistDetailResponse {
        return api.getArtist(id)
    }

    suspend fun getAlbumDetail(id: String): AlbumDetailResponse {
        return api.getAlbum(id)
    }

    /** Album tracks in disc/track order, or shuffled by the server when asked. */
    suspend fun getAlbumTracks(albumId: String, shuffle: Boolean = false, limit: Int = 999): List<Track> {
        return api.getTracks(albumId = albumId, limit = limit, shuffle = shuffle).tracks
    }

    /**
     * A random sample of tracks from across the ENTIRE library.
     *
     * The server orders it: one request with shuffle=1 returns [count] rows sorted
     * by random(), so every track has the same chance of being in the queue. Drawing
     * offsets against the title-ordered list instead — what this used to do — returns
     * alphabetical neighbours, which plays as a run of titles from one letter rather
     * than as a shuffle.
     */
    suspend fun fetchRandomTracks(count: Int = 50): List<Track> {
        return api.getTracks(limit = count, shuffle = true).tracks
    }

    /**
     * This artist's tracks, in the order the server returns them — shuffled when
     * [shuffle] is set, so nothing on the device reorders the queue.
     */
    suspend fun getArtistTracks(artistId: String, shuffle: Boolean = false, limit: Int = 999): List<Track> {
        return api.getTracks(artistId = artistId, limit = limit, shuffle = shuffle).tracks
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

    /** Playlist detail; [shuffle] asks the server for a random track order. */
    suspend fun getPlaylistDetail(id: String, shuffle: Boolean = false): PlaylistDetailResponse {
        return api.getPlaylist(id, shuffle)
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
