import { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Play, Trash2 } from 'lucide-react';
import { fetchPodcast, deletePodcast, deletePodcastEpisode } from '../api/podcasts';
import { usePlayer } from '../modules/player/PlayerContext';
import { getTileColor } from '../utils/theme';
import ConfirmDeleteModal from '../modules/library/ConfirmDeleteModal';
import MediaListRow from '../modules/library/MediaListRow';
import ExternalLinksEditor from '../modules/library/ExternalLinksEditor';
import ScanStatusLine from '../modules/library/ScanStatusLine';
import useScanStatus from '../modules/library/useScanStatus';

const FINISHED_THRESHOLD_SECONDS = 10;

import { formatDuration } from '../utils/formatDuration';

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function PodcastDetailPage({ podcastId, onNavigate, user }) {
  const [podcast, setPodcast] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteEpisode, setDeleteEpisode] = useState(null);
  const [deletingEpisode, setDeletingEpisode] = useState(false);
  const colorCache = useRef({});
  const isAdmin = user?.role === 'admin';
  const player = usePlayer();
  const { statuses } = useScanStatus();

  const refresh = () => {
    fetchPodcast(podcastId)
      .then(data => {
        setPodcast(data.podcast || null);
        setEpisodes(data.episodes || []);
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (!podcastId) return;
    setLoading(true);
    setError(null);

    fetchPodcast(podcastId)
      .then(data => {
        setPodcast(data.podcast || null);
        setEpisodes(data.episodes || []);
      })
      .catch(err => {
        console.error('Failed to load podcast:', err);
        setError('Could not load podcast details.');
      })
      .finally(() => setLoading(false));
  }, [podcastId]);

  const getColor = (id) => {
    if (!colorCache.current[id]) {
      colorCache.current[id] = getTileColor(id);
    }
    return colorCache.current[id];
  };

  // Episodes that can play (have a file), oldest → newest (chronological)
  const playableAsc = episodes
    .filter(ep => ep.has_file)
    .slice()
    .sort((a, b) =>
      (a.published_at || '').localeCompare(b.published_at || '') ||
      (a.episode_number || 0) - (b.episode_number || 0) ||
      (a.title || '').localeCompare(b.title || '')
    );

  const isFinished = (ep) =>
    ep.position_seconds > 0 &&
    ep.duration_seconds != null &&
    ep.position_seconds >= ep.duration_seconds - FINISHED_THRESHOLD_SECONDS;

  // Most recently listened episode that was started but not finished
  const resumeCandidate = () => {
    let best = null;
    for (const ep of playableAsc) {
      if (ep.position_seconds > 0 && !isFinished(ep)) {
        if (!best || (ep.progress_updated_at || '') > (best.progress_updated_at || '')) {
          best = ep;
        }
      }
    }
    return best;
  };

  // Build a chronological queue starting at fromEpisode (inclusive).
  // Only the starting episode resumes (resumeAt); the rest play from 0.
  const buildQueue = (fromEpisode, resumeAt) => {
    const startIdx = fromEpisode ? playableAsc.findIndex(e => e.id === fromEpisode.id) : 0;
    if (startIdx === -1) return [];
    return playableAsc.slice(startIdx).map((ep, i) => ({
      id: ep.id,
      title: ep.title,
      artist_name: podcast?.name || 'Podcast',
      stream_url: ep.stream_url,
      progress_url: ep.progress_url,
      resume_at: i === 0 ? (resumeAt ?? null) : null,
    }));
  };

  const handlePlay = () => {
    if (playableAsc.length === 0) return;
    const resume = resumeCandidate();
    if (resume) {
      const queue = buildQueue(resume, resume.position_seconds);
      if (queue.length > 0) player.play(queue);
    } else {
      // Nothing in progress — start from the newest episode
      const newest = playableAsc[playableAsc.length - 1];
      const queue = buildQueue(newest, null);
      if (queue.length > 0) player.play(queue);
    }
  };

  const handlePlayEpisode = (ep) => {
    if (!ep.has_file) return;
    const resumeAt = ep.position_seconds > 0 && !isFinished(ep) ? ep.position_seconds : null;
    const queue = buildQueue(ep, resumeAt);
    if (queue.length > 0) player.play(queue);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deletePodcast(deleteTarget.id);
      setDeleteTarget(null);
      onNavigate('podcasts');
    } catch (err) {
      console.error('Failed to delete podcast:', err);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteEpisode = async () => {
    if (!deleteEpisode || deletingEpisode) return;
    setDeletingEpisode(true);
    try {
      await deletePodcastEpisode(deleteEpisode.id);
      setDeleteEpisode(null);
      refresh();
    } catch (err) {
      console.error('Failed to delete episode:', err);
      setDeleteEpisode(null);
    } finally {
      setDeletingEpisode(false);
    }
  };

  if (loading) {
    return (
      <div className="sm-loading">
        Loading podcast...
      </div>
    );
  }

  if (error || !podcast) {
    return (
      <div className="sm-error-state">
        <p className="text-danger text-sm">{error || 'Podcast not found.'}</p>
        <button
          onClick={() => onNavigate('podcasts')}
          className="sm-btn-primary"
        >
          <ArrowLeft size={16} /> Back
        </button>
      </div>
    );
  }

  return (
    <div className="sm-page">
      {/* Back button */}
      <div className="sm-breadcrumb">
        <span className="text-dark">{podcast.name}</span>
      </div>

      <ScanStatusLine library="podcasts" dirPrefix={podcast.name} statuses={statuses} />

      {/* Content column — width-matched to the album detail track list */}
      <div className="flex-1 min-w-0 md:max-w-2xl">
      {/* Header */}
      <div className="flex gap-6 mb-6">
        {podcast.has_cover_art ? (
          <div
            className="w-32 h-32 md:w-40 md:h-40 rounded-2xl shrink-0 bg-cover bg-center shadow-lg"
            style={{ backgroundImage: `url(/api/images/podcast/${podcast.id})` }}
          />
        ) : (
          <div
            className="w-32 h-32 md:w-40 md:h-40 rounded-2xl shrink-0 shadow-lg"
            style={{ backgroundColor: getColor(podcast.id) }}
          />
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-2xl font-bold text-dark truncate">{podcast.name}</h1>
            {isAdmin && (
              <button
                onClick={() => setDeleteTarget(podcast)}
                className="p-1.5 rounded-lg text-danger/60 hover:text-danger hover:bg-danger/10 transition-colors shrink-0"
                title="Delete podcast"
              >
                <Trash2 size={18} /><span className="ml-0.5 text-[10px] leading-none">*</span>
              </button>
            )}
          </div>
          <div className="text-accent1 text-xs">
            <span>{podcast.episode_count} episode{podcast.episode_count !== 1 ? 's' : ''} on this system</span>
          </div>
          <div className="mt-1 text-accent1 text-xs">
            <ExternalLinksEditor
              entityType="podcast"
              entityId={podcast.id}
              source="Audible"
              links={podcast.external_links || []}
              description="The Audible link is used to fetch this podcast's cover."
              canEdit={isAdmin}
              onChanged={refresh}
              placeholder="Paste Audible podcast URL"
            />
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-col items-start gap-3 mb-6">
        <button
          onClick={handlePlay}
          disabled={playableAsc.length === 0}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-warn text-light font-bold text-sm hover:bg-dark transition-colors shadow-md disabled:opacity-50"
        >
          <Play size={16} />
          Play
        </button>
      </div>

      {/* Episodes (newest first) */}
      <h2 className="text-sm font-bold text-dark mb-3 uppercase tracking-wider">Episodes</h2>
      {episodes.length === 0 ? (
        <p className="text-accent1/50 text-sm">No episodes found for this podcast.</p>
      ) : (
        <div className="space-y-1">
          {episodes.map((ep, idx) => {
            const inProgress = ep.has_file && ep.position_seconds > 0 && !isFinished(ep);
            return (
              <MediaListRow
                key={ep.id}
                index={idx + 1}
                title={ep.title}
                meta={
                  <>
                    {!ep.has_file
                      ? <span className="text-danger/60">unavailable — no file</span>
                      : <span className="text-accent1/70">{formatDate(ep.published_at)}</span>}
                    {ep.has_file && inProgress && <span className="text-accent1/70"> · Resumed</span>}
                  </>
                }
                duration={formatDuration(ep.duration_seconds, '--:--')}
                dimmed={!ep.has_file}
                playbackProgress={ep.has_file && ep.position_seconds > 0 && ep.duration_seconds
                  ? Math.min(100, Math.round((ep.position_seconds / ep.duration_seconds) * 100))
                  : null}
                onClick={() => handlePlayEpisode(ep)}
                actions={[
                  {
                    key: 'play',
                    icon: <Play size={16} fill="currentColor" />,
                    title: 'Play episode',
                    tone: 'accent',
                    hidden: !ep.has_file,
                    onClick: () => handlePlayEpisode(ep),
                  },
                  ...(isAdmin ? [{
                    key: 'delete',
                    icon: <><Trash2 size={16} /><span className="ml-0.5 text-[10px] leading-none">*</span></>,
                    title: ep.has_file ? 'Delete episode and file' : 'Remove episode',
                    tone: 'danger',
                    onClick: () => setDeleteEpisode(ep),
                  }] : []),
                ]}
              />
            );
          })}
        </div>
      )}
      </div>

      {/* ── Delete Podcast Confirmation Modal ── */}
      {deleteTarget && (
        <ConfirmDeleteModal
          title="Delete Podcast"
          message={<>Permanently delete <strong>{deleteTarget.name}</strong>? This will remove the podcast folder and any files on the server.</>}
          busy={deleting}
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      {/* ── Delete Episode Confirmation Modal ── */}
      {deleteEpisode && (
        <ConfirmDeleteModal
          title="Delete Episode"
          message={<>Permanently delete <strong>{deleteEpisode.title}</strong>?{deleteEpisode.has_file ? ' The downloaded file will be removed from the server.' : ''}</>}
          busy={deletingEpisode}
          onConfirm={handleDeleteEpisode}
          onCancel={() => setDeleteEpisode(null)}
        />
      )}
    </div>
  );
}
