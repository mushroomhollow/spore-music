package dev.mushroomhollow.music.download

import android.content.Context
import androidx.room.*
import androidx.room.migration.Migration
import kotlinx.coroutines.flow.Flow

// ── Entities ────────────────────────────────────────────────

@Entity(tableName = "downloaded_tracks")
data class DownloadedTrackEntity(
    @PrimaryKey val trackId: String,
    val relativePath: String,
    val artistName: String,
    val albumTitle: String,
    val title: String,
    val trackNumber: Int = 0,
    val discNumber: Int = 1,
    val durationSeconds: Double = 0.0,
    val fileSize: Long = 0,
    val downloadedAt: Long = System.currentTimeMillis()
)

@Entity(
    tableName = "playlist_members",
    foreignKeys = [ForeignKey(
        entity = DownloadedTrackEntity::class,
        parentColumns = ["trackId"],
        childColumns = ["trackId"],
        onDelete = ForeignKey.CASCADE
    )],
    primaryKeys = ["playlistName", "trackId"],
    indices = [Index(value = ["trackId"])]
)
data class PlaylistMemberEntity(
    val playlistName: String,
    val trackId: String,
    val addedAt: Long = System.currentTimeMillis()
)

/** One locally downloaded podcast episode — keyed by server episode id. */
@Entity(tableName = "downloaded_episodes")
data class DownloadedEpisodeEntity(
    @PrimaryKey val episodeId: String,
    val podcastId: String,
    val podcastName: String,
    val title: String,
    val episodeNumber: Int? = null,
    val publishedAt: String? = null,
    val durationSeconds: Double = 0.0,
    val relativePath: String,
    val fileSize: Long = 0,
    val downloadedAt: Long = System.currentTimeMillis()
)

/** One locally downloaded audiobook file — keyed by server file id. */
@Entity(tableName = "downloaded_book_files")
data class DownloadedBookFileEntity(
    @PrimaryKey val fileId: String,
    val bookId: String,
    val bookTitle: String,
    val authorName: String,
    val title: String,
    val chapterNumber: Int? = null,
    val durationSeconds: Double = 0.0,
    val relativePath: String,
    val fileSize: Long = 0,
    val downloadedAt: Long = System.currentTimeMillis()
)

/** Local playback progress for a podcast episode (streamed or downloaded). */
@Entity(tableName = "episode_progress")
data class EpisodeProgressEntity(
    @PrimaryKey val episodeId: String,
    val podcastId: String,
    val podcastName: String = "",
    val title: String = "",
    val durationSeconds: Double = 0.0,
    val positionSeconds: Double = 0.0,
    val updatedAt: Long = System.currentTimeMillis()
)

/** Local playback progress for an audiobook file (streamed or downloaded). */
@Entity(tableName = "book_file_progress")
data class BookFileProgressEntity(
    @PrimaryKey val fileId: String,
    val bookId: String,
    val bookTitle: String = "",
    val authorName: String = "",
    val title: String = "",
    val durationSeconds: Double = 0.0,
    val positionSeconds: Double = 0.0,
    val updatedAt: Long = System.currentTimeMillis()
)

/** Device-local favorite — a track or album starred on this device only. */
@Entity(tableName = "favorite_items")
data class FavoriteItemEntity(
    @PrimaryKey val itemId: String,
    val type: String, // "track" | "album"
    val title: String,
    val artistName: String,
    val albumName: String,
    val createdAt: Long = System.currentTimeMillis()
)

/** Device-local play history for music — one row per track, latest play wins. */
@Entity(tableName = "play_history")
data class PlayHistoryEntity(
    @PrimaryKey val trackId: String,
    val title: String,
    val artistName: String,
    val albumName: String,
    val playedAt: Long = System.currentTimeMillis(),
    /**
     * Times this track has been played on this device. Recency alone cannot rank.
     *
     * The default is declared here as well as in the migration: Room compares the
     * schema it expects against the one it finds, and a DEFAULT that exists in the
     * database but not on the entity fails that comparison when the database opens.
     */
    @ColumnInfo(defaultValue = "1") val playCount: Int = 1
)

/** One artist's total plays, for the local "Most played" sort. */
data class ArtistPlayCount(val artistName: String, val plays: Int)

/** One artist's most recent download, for the local "Recently added" sort. */
data class ArtistDownload(val artistName: String, val at: Long)

// ── DAO ─────────────────────────────────────────────────────

@Dao
interface DownloadDao {
    @Query("SELECT * FROM downloaded_tracks ORDER BY artistName, albumTitle, discNumber, trackNumber")
    suspend fun getAllTracks(): List<DownloadedTrackEntity>

    @Query("SELECT * FROM downloaded_tracks WHERE trackId = :trackId")
    suspend fun getTrack(trackId: String): DownloadedTrackEntity?

    @Query("SELECT COUNT(*) FROM downloaded_tracks WHERE trackId = :trackId")
    suspend fun isDownloaded(trackId: String): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertTrack(track: DownloadedTrackEntity)

    @Query("DELETE FROM downloaded_tracks WHERE trackId = :trackId")
    suspend fun deleteTrack(trackId: String)

    @Query("DELETE FROM downloaded_tracks")
    suspend fun clearAll()

    @Query("SELECT * FROM downloaded_tracks WHERE artistName = :artist AND albumTitle = :album ORDER BY discNumber, trackNumber")
    suspend fun getAlbumTracks(artist: String, album: String): List<DownloadedTrackEntity>

    @Query("SELECT COUNT(*) FROM downloaded_tracks WHERE artistName = :artist AND albumTitle = :album")
    suspend fun getAlbumTrackCount(artist: String, album: String): Int

    /** Playlist queries */

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun addToPlaylist(member: PlaylistMemberEntity)

    @Query("SELECT COUNT(*) FROM playlist_members WHERE playlistName = :playlistName AND trackId = :trackId")
    suspend fun isInPlaylist(playlistName: String, trackId: String): Int

    @Query("DELETE FROM playlist_members WHERE playlistName = :playlistName AND trackId = :trackId")
    suspend fun removeFromPlaylist(playlistName: String, trackId: String)

    @Query("""
        SELECT dt.* FROM playlist_members pm 
        JOIN downloaded_tracks dt ON pm.trackId = dt.trackId 
        WHERE pm.playlistName = :playlistName 
        ORDER BY pm.addedAt
    """)
    suspend fun getPlaylistTracks(playlistName: String): List<DownloadedTrackEntity>

    @Query("SELECT DISTINCT playlistName FROM playlist_members ORDER BY playlistName")
    suspend fun getPlaylistNames(): List<String>

    @Query("DELETE FROM playlist_members WHERE playlistName = :playlistName")
    suspend fun deletePlaylist(playlistName: String)

    /** Podcast episodes */

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertEpisode(episode: DownloadedEpisodeEntity)

    @Query("DELETE FROM downloaded_episodes WHERE episodeId = :episodeId")
    suspend fun deleteEpisode(episodeId: String)

    @Query("SELECT COUNT(*) FROM downloaded_episodes WHERE episodeId = :episodeId")
    suspend fun isEpisodeDownloaded(episodeId: String): Int

    @Query("SELECT * FROM downloaded_episodes WHERE episodeId = :episodeId")
    suspend fun getEpisode(episodeId: String): DownloadedEpisodeEntity?

    @Query("SELECT * FROM downloaded_episodes ORDER BY podcastName, downloadedAt")
    suspend fun getAllEpisodes(): List<DownloadedEpisodeEntity>

    @Query("SELECT COUNT(*) FROM downloaded_episodes WHERE podcastId = :podcastId")
    suspend fun countEpisodesForPodcast(podcastId: String): Int

    /** Audiobook files */

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertBookFile(file: DownloadedBookFileEntity)

    @Query("DELETE FROM downloaded_book_files WHERE fileId = :fileId")
    suspend fun deleteBookFile(fileId: String)

    @Query("SELECT COUNT(*) FROM downloaded_book_files WHERE fileId = :fileId")
    suspend fun isBookFileDownloaded(fileId: String): Int

    @Query("SELECT * FROM downloaded_book_files WHERE fileId = :fileId")
    suspend fun getBookFile(fileId: String): DownloadedBookFileEntity?

    @Query("SELECT * FROM downloaded_book_files ORDER BY authorName, bookTitle, chapterNumber, title")
    suspend fun getAllBookFiles(): List<DownloadedBookFileEntity>

    @Query("SELECT COUNT(*) FROM downloaded_book_files WHERE bookId = :bookId")
    suspend fun countFilesForBook(bookId: String): Int

    /** Playback progress (local) */

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertEpisodeProgress(progress: EpisodeProgressEntity)

    @Query("SELECT * FROM episode_progress WHERE episodeId = :episodeId")
    suspend fun getEpisodeProgress(episodeId: String): EpisodeProgressEntity?

    @Query("SELECT * FROM episode_progress WHERE podcastId = :podcastId ORDER BY updatedAt DESC")
    suspend fun getPodcastProgress(podcastId: String): List<EpisodeProgressEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertBookFileProgress(progress: BookFileProgressEntity)

    @Query("SELECT * FROM book_file_progress WHERE fileId = :fileId")
    suspend fun getBookFileProgress(fileId: String): BookFileProgressEntity?

    @Query("SELECT * FROM book_file_progress WHERE bookId = :bookId ORDER BY updatedAt DESC")
    suspend fun getBookProgress(bookId: String): List<BookFileProgressEntity>

    /** Recently-played feeds: in-progress items, most recently updated first. */

    @Query("""
        SELECT * FROM episode_progress
        WHERE positionSeconds > 0 AND (durationSeconds <= 0 OR positionSeconds < durationSeconds - 10)
        ORDER BY updatedAt DESC
    """)
    suspend fun getRecentEpisodes(): List<EpisodeProgressEntity>

    @Query("""
        SELECT * FROM book_file_progress
        WHERE positionSeconds > 0 AND (durationSeconds <= 0 OR positionSeconds < durationSeconds - 10)
        ORDER BY updatedAt DESC
    """)
    suspend fun getRecentBookFiles(): List<BookFileProgressEntity>

    /**
     * One-time backfill for progress rows written BEFORE the v4 schema added
     * the display fields (they have blank title/podcastName/bookTitle/...).
     * Idempotent: only touches rows whose title is still blank.
     */
    @Query("""
        UPDATE episode_progress SET
            podcastName = COALESCE(
                (SELECT de.podcastName FROM downloaded_episodes de WHERE de.podcastId = episode_progress.podcastId LIMIT 1),
                podcastName),
            title = COALESCE(
                (SELECT de.title FROM downloaded_episodes de WHERE de.episodeId = episode_progress.episodeId LIMIT 1),
                title)
        WHERE title = ''
    """)
    suspend fun backfillEpisodeProgressTitles()

    @Query("""
        UPDATE book_file_progress SET
            bookTitle = COALESCE(
                (SELECT df.bookTitle FROM downloaded_book_files df WHERE df.bookId = book_file_progress.bookId LIMIT 1),
                bookTitle),
            authorName = COALESCE(
                (SELECT df.authorName FROM downloaded_book_files df WHERE df.bookId = book_file_progress.bookId LIMIT 1),
                authorName),
            title = COALESCE(
                (SELECT df.title FROM downloaded_book_files df WHERE df.fileId = book_file_progress.fileId LIMIT 1),
                title)
        WHERE title = ''
    """)
    suspend fun backfillBookFileProgressTitles()

    /** Persist server-enriched display metadata back into progress rows. */
    @Query("UPDATE episode_progress SET title = :title WHERE episodeId = :episodeId")
    suspend fun updateEpisodeProgressTitle(episodeId: String, title: String)

    @Query("UPDATE episode_progress SET podcastName = :podcastName WHERE podcastId = :podcastId")
    suspend fun updatePodcastProgressMeta(podcastId: String, podcastName: String)

    @Query("UPDATE book_file_progress SET bookTitle = :bookTitle, authorName = :authorName WHERE bookId = :bookId")
    suspend fun updateBookProgressMeta(bookId: String, bookTitle: String, authorName: String)

    // ── Local favorites + play history (Local Dashboard) ─────

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertFavorite(item: FavoriteItemEntity)

    @Query("DELETE FROM favorite_items WHERE itemId = :itemId")
    suspend fun removeFavorite(itemId: String)

    @Query("SELECT COUNT(*) FROM favorite_items WHERE itemId = :itemId")
    suspend fun isFavorite(itemId: String): Int

    @Query("SELECT * FROM favorite_items ORDER BY createdAt DESC")
    suspend fun getFavorites(): List<FavoriteItemEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertPlayHistory(entry: PlayHistoryEntity)

    @Query("SELECT * FROM play_history ORDER BY playedAt DESC LIMIT :limit")
    suspend fun getRecentPlays(limit: Int): List<PlayHistoryEntity>

    @Query("UPDATE play_history SET playedAt = :now, playCount = playCount + 1 WHERE trackId = :trackId")
    suspend fun bumpPlayCount(trackId: String, now: Long): Int

    @Query("SELECT artistName, COALESCE(SUM(playCount), 0) AS plays FROM play_history GROUP BY artistName")
    suspend fun getArtistPlayCounts(): List<ArtistPlayCount>

    @Query("SELECT artistName, MAX(downloadedAt) AS at FROM downloaded_tracks GROUP BY artistName")
    suspend fun getArtistLatestDownload(): List<ArtistDownload>

    /** Reactive flows for UI observation */

    @Query("SELECT * FROM downloaded_tracks ORDER BY artistName, albumTitle, discNumber, trackNumber")
    fun observeAllTracks(): Flow<List<DownloadedTrackEntity>>
}

// ── Database ────────────────────────────────────────────────

@Database(
    entities = [
        DownloadedTrackEntity::class,
        PlaylistMemberEntity::class,
        DownloadedEpisodeEntity::class,
        DownloadedBookFileEntity::class,
        EpisodeProgressEntity::class,
        BookFileProgressEntity::class,
        FavoriteItemEntity::class,
        PlayHistoryEntity::class
    ],
    version = 6,
    exportSchema = false
)
abstract class DownloadDatabase : RoomDatabase() {
    abstract fun downloadDao(): DownloadDao

    companion object {
        @Volatile private var INSTANCE: DownloadDatabase? = null

        /**
         * v2 → v3 adds the podcast/audiobook download + progress tables.
         * ADDITIVE on purpose — existing downloaded music must survive
         * (the dev convention fallbackToDestructiveMigration() would wipe
         * real device downloads).
         */
        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `downloaded_episodes` (" +
                        "`episodeId` TEXT NOT NULL, `podcastId` TEXT NOT NULL, `podcastName` TEXT NOT NULL, " +
                        "`title` TEXT NOT NULL, `episodeNumber` INTEGER, `publishedAt` TEXT, " +
                        "`durationSeconds` REAL NOT NULL, `relativePath` TEXT NOT NULL, " +
                        "`fileSize` INTEGER NOT NULL, `downloadedAt` INTEGER NOT NULL, PRIMARY KEY(`episodeId`))"
                )
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `downloaded_book_files` (" +
                        "`fileId` TEXT NOT NULL, `bookId` TEXT NOT NULL, `bookTitle` TEXT NOT NULL, " +
                        "`authorName` TEXT NOT NULL, `title` TEXT NOT NULL, `chapterNumber` INTEGER, " +
                        "`durationSeconds` REAL NOT NULL, `relativePath` TEXT NOT NULL, " +
                        "`fileSize` INTEGER NOT NULL, `downloadedAt` INTEGER NOT NULL, PRIMARY KEY(`fileId`))"
                )
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `episode_progress` (" +
                        "`episodeId` TEXT NOT NULL, `podcastId` TEXT NOT NULL, " +
                        "`durationSeconds` REAL NOT NULL, `positionSeconds` REAL NOT NULL, " +
                        "`updatedAt` INTEGER NOT NULL, PRIMARY KEY(`episodeId`))"
                )
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `book_file_progress` (" +
                        "`fileId` TEXT NOT NULL, `bookId` TEXT NOT NULL, " +
                        "`durationSeconds` REAL NOT NULL, `positionSeconds` REAL NOT NULL, " +
                        "`updatedAt` INTEGER NOT NULL, PRIMARY KEY(`fileId`))"
                )
            }
        }

        /**
         * v3 → v4 adds display fields to the progress tables so the
         * Recently Played feeds can render titles/covers without server calls.
         */
        val MIGRATION_3_4 = object : Migration(3, 4) {
            override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE `episode_progress` ADD COLUMN `podcastName` TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE `episode_progress` ADD COLUMN `title` TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE `book_file_progress` ADD COLUMN `bookTitle` TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE `book_file_progress` ADD COLUMN `authorName` TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE `book_file_progress` ADD COLUMN `title` TEXT NOT NULL DEFAULT ''")
            }
        }

        /**
         * v4 → v5 adds device-local favorites + play history for the Local
         * Dashboard's Recently Played / Favorites sections (music has no
         * progress tables — playback history is tracked here instead).
         */
        val MIGRATION_4_5 = object : Migration(4, 5) {
            override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `favorite_items` (" +
                        "`itemId` TEXT NOT NULL, `type` TEXT NOT NULL, `title` TEXT NOT NULL, " +
                        "`artistName` TEXT NOT NULL, `albumName` TEXT NOT NULL, " +
                        "`createdAt` INTEGER NOT NULL, PRIMARY KEY(`itemId`))"
                )
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `play_history` (" +
                        "`trackId` TEXT NOT NULL, `title` TEXT NOT NULL, `artistName` TEXT NOT NULL, " +
                        "`albumName` TEXT NOT NULL, `playedAt` INTEGER NOT NULL, PRIMARY KEY(`trackId`))"
                )
            }
        }

        /**
         * v5 → v6 adds playCount to play history. ADDITIVE: an existing download
         * library must survive, and fallbackToDestructiveMigration() would wipe it.
         * Existing rows start at 1 — each one records at least one play.
         */
        val MIGRATION_5_6 = object : Migration(5, 6) {
            override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE play_history ADD COLUMN playCount INTEGER NOT NULL DEFAULT 1")
            }
        }

        fun getInstance(context: Context): DownloadDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    DownloadDatabase::class.java,
                    "music_downloads.db"
                )
                    .addMigrations(MIGRATION_2_3, MIGRATION_3_4, MIGRATION_4_5, MIGRATION_5_6)
                    .fallbackToDestructiveMigration()
                    .build().also { INSTANCE = it }
            }
        }
    }
}
