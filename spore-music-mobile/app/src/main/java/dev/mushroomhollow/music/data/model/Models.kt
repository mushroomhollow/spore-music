package dev.mushroomhollow.music.data.model

import dev.mushroomhollow.music.ui.CustomTheme

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class Artist(
    val id: String,
    val name: String,
    @SerialName("has_cover_art") val hasCoverArt: Boolean = false,
    val aliases: List<String> = emptyList(),
    @SerialName("external_ids") val externalIds: List<ExternalId> = emptyList(),
    @SerialName("album_count") val albumCount: Int = 0,
    @SerialName("track_count") val trackCount: Int = 0,
    @SerialName("missing_tracks") val missingTracks: Int = 0
)

@Serializable
data class Album(
    val id: String,
    val title: String,
    @SerialName("artist_id") val artistId: String? = null,
    @SerialName("artist_name") val artistName: String? = null,
    val year: Int? = null,
    @SerialName("has_cover_art") val hasCoverArt: Boolean = false,
    @SerialName("track_count") val trackCount: Int = 0,
    @SerialName("missing_tracks") val missingTracks: Int = 0
)

@Serializable
data class Track(
    val id: String,
    val title: String,
    @SerialName("artist_id") val artistId: String? = null,
    @SerialName("artist_name") val artistName: String? = null,
    @SerialName("album_id") val albumId: String? = null,
    @SerialName("album_title") val albumTitle: String? = null,
    @SerialName("track_number") val trackNumber: Int? = null,
    @SerialName("disc_number") val discNumber: Int? = null,
    @SerialName("duration_seconds") val durationSeconds: Double? = null,
    @SerialName("relative_path") val relativePath: String? = null,
    @SerialName("has_cover_art") val hasCoverArt: Boolean = false
)

@Serializable
data class ExternalId(
    val service: String,
    @SerialName("external_id") val externalId: String,
    val url: String,
    val label: String? = null
)

// API response wrappers
@Serializable
data class ArtistDetailResponse(
    val artist: Artist,
    val albums: List<Album> = emptyList()
)

@Serializable
data class AlbumDetailResponse(
    val album: Album,
    @SerialName("external_ids") val externalIds: List<ExternalId> = emptyList()
)

@Serializable
data class TrackListResponse(
    val tracks: List<Track> = emptyList(),
    val total: Int = 0,
    @SerialName("hasMore") val hasMore: Boolean = false
)

@Serializable
data class ArtistListResponse(
    val artists: List<Artist> = emptyList()
)

@Serializable
data class SearchResponse(
    val results: List<SearchResult> = emptyList(),
    val total: Int = 0,
    val hasMore: Boolean = false
)

@Serializable
data class SearchResult(
    val priority: Int = 0,
    val type: String = "",
    val id: String = "",
    val title: String = "",
    val subtitle: String? = null
)

@Serializable
data class RecentItem(
    val id: String,
    val type: String, // "album", "playlist", or "track"
    val name: String,
    @SerialName("artist_name") val artistName: String? = null,
    @SerialName("artist_id") val artistId: String? = null,
    @SerialName("has_cover_art") val hasCoverArt: Boolean = false,
    @SerialName("track_album_id") val trackAlbumId: String? = null,
    val playedAt: String? = null
)

@Serializable
data class RecentResponse(
    val items: List<RecentItem> = emptyList()
)

// ── Playlist models ────────────────────────────────────────

@Serializable
data class Playlist(
    val id: String,
    val name: String,
    val description: String? = null,
    @SerialName("track_count") val trackCount: Int = 0,
    @SerialName("last_played_at") val lastPlayedAt: String? = null
)

@Serializable
data class PlaylistListResponse(
    val playlists: List<Playlist> = emptyList()
)

@Serializable
data class PlaylistDetailResponse(
    val playlist: Playlist,
    val tracks: List<Track> = emptyList()
)

@Serializable
data class PlaylistCreateResponse(
    val playlist: Playlist
)

// ── Favorites models ────────────────────────────────────────

@Serializable
data class FavoritesResponse(
    val albums: List<FavoriteAlbum> = emptyList(),
    val tracks: List<FavoriteTrack> = emptyList()
)

@Serializable
data class FavoriteAlbum(
    val id: String,
    val title: String,
    @SerialName("artist_id") val artistId: String? = null,
    @SerialName("artist_name") val artistName: String? = null,
    @SerialName("has_cover_art") val hasCoverArt: Boolean = false
)

@Serializable
data class FavoriteTrack(
    val id: String,
    val title: String,
    @SerialName("artist_id") val artistId: String? = null,
    @SerialName("artist_name") val artistName: String? = null,
    @SerialName("album_id") val albumId: String? = null,
    @SerialName("album_title") val albumTitle: String? = null,
    @SerialName("album_has_cover") val albumHasCover: Boolean = false
)

// ── Theme models ─────────────────────────────────────────────

@Serializable
data class ServerTheme(
    val id: String,
    val name: String,
    @SerialName("dark_mode") val darkMode: Boolean = false,
    val colors: Map<String, String> = emptyMap()
) {
    fun toCustomTheme(): CustomTheme = CustomTheme.fromServer(name, id, colors, darkMode)
}

@Serializable
data class ThemeListResponse(
    val themes: List<ServerTheme> = emptyList()
)

@Serializable
data class ThemeResponse(
    val theme: ServerTheme
)

// ── Podcast models ────────────────────────────────────────────

@Serializable
data class Podcast(
    val id: String,
    val name: String,
    @SerialName("has_cover_art") val hasCoverArt: Boolean = false,
    @SerialName("episode_count") val episodeCount: Int = 0
)

@Serializable
data class PodcastEpisode(
    val id: String,
    val title: String,
    @SerialName("episode_number") val episodeNumber: Int? = null,
    @SerialName("published_at") val publishedAt: String? = null,
    @SerialName("duration_seconds") val durationSeconds: Double? = null,
    @SerialName("has_file") val hasFile: Boolean = false,
    @SerialName("position_seconds") val positionSeconds: Double = 0.0,
    @SerialName("progress_updated_at") val progressUpdatedAt: String? = null,
    @SerialName("stream_url") val streamUrl: String? = null,
    @SerialName("progress_url") val progressUrl: String? = null
)

@Serializable
data class PodcastListResponse(
    val podcasts: List<Podcast> = emptyList(),
    val total: Int = 0,
    val hasMore: Boolean = false
)

@Serializable
data class PodcastDetailResponse(
    val podcast: Podcast = Podcast(id = "", name = ""),
    val episodes: List<PodcastEpisode> = emptyList()
)

// ── Audiobook models ──────────────────────────────────────────

@Serializable
data class AudiobookAuthor(
    val id: String,
    val name: String,
    @SerialName("has_cover_art") val hasCoverArt: Boolean = false,
    @SerialName("book_count") val bookCount: Int = 0
)

@Serializable
data class AudiobookListResponse(
    val authors: List<AudiobookAuthor> = emptyList(),
    val total: Int = 0,
    val hasMore: Boolean = false
)

@Serializable
data class AudiobookBook(
    val id: String,
    val title: String,
    val year: Int? = null,
    @SerialName("has_cover_art") val hasCoverArt: Boolean = false,
    @SerialName("author_id") val authorId: String? = null,
    @SerialName("author_name") val authorName: String? = null,
    @SerialName("author_has_cover_art") val authorHasCoverArt: Boolean = false,
    @SerialName("file_count") val fileCount: Int = 0,
    @SerialName("total_duration_seconds") val totalDurationSeconds: Long = 0
)

@Serializable
data class AuthorDetailResponse(
    val author: AudiobookAuthor = AudiobookAuthor(id = "", name = ""),
    val books: List<AudiobookBook> = emptyList()
)

@Serializable
data class BookFile(
    val id: String,
    val title: String,
    @SerialName("chapter_number") val chapterNumber: Int? = null,
    @SerialName("file_name") val fileName: String? = null,
    @SerialName("file_format") val fileFormat: String? = null,
    @SerialName("duration_seconds") val durationSeconds: Double? = null,
    @SerialName("file_size") val fileSize: Long = 0,
    @SerialName("has_file") val hasFile: Boolean = false,
    @SerialName("stream_url") val streamUrl: String? = null,
    @SerialName("progress_url") val progressUrl: String? = null
)

@Serializable
data class BookProgress(
    @SerialName("book_file_id") val bookFileId: String? = null,
    @SerialName("position_seconds") val positionSeconds: Double = 0.0,
    @SerialName("total_position_seconds") val totalPositionSeconds: Double = 0.0,
    @SerialName("duration_seconds") val durationSeconds: Double = 0.0
)

@Serializable
data class BookDetailResponse(
    val book: AudiobookBook = AudiobookBook(id = "", title = ""),
    val files: List<BookFile> = emptyList(),
    val progress: BookProgress? = null
)
