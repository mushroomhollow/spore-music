// ─── Settings Routes ──────────────────────────────────────────────
// User preferences endpoints — read and update settings
// for the currently authenticated user.

const express = require('express');
const router = express.Router();
const { requireSession, requireAdmin } = require('../auth/middleware');
const { getPreferences, updatePreferences, getGlobalSettings, updateGlobalSettings } = require('./service');

// ─── GET /api/auth/preferences ────────────────────────────────────
// Get preferences for the current user.
router.get('/preferences', requireSession, async (req, res) => {
  try {
    const prefs = await getPreferences(req.session.user_id);
    res.json({ preferences: prefs });
  } catch (error) {
    console.error('[Settings] Get preferences error:', error);
    res.status(500).json({ error: 'Failed to get preferences' });
  }
});

// ─── PUT /api/auth/preferences ────────────────────────────────────
// Update preferences for the current user.
router.put('/preferences', requireSession, async (req, res) => {
  try {
    const allowedFields = ['music_path', 'playback_mode', 'audio_quality', 'theme', 'preferences'];

    // Validate enum fields
    const validPlaybackModes = ['sequential', 'shuffle', 'repeat_one', 'repeat_all'];
    const validAudioQualities = ['low', 'medium', 'high', 'lossless'];
    const validThemes = ['retro', 'dark'];
    // Custom theme IDs (UUIDs) are also valid
    if (req.body.theme && !validThemes.includes(req.body.theme)) {
      // Accept UUIDs for custom themes
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidRegex.test(req.body.theme)) {
        return res.status(400).json({ error: 'Invalid theme' });
      }
    }

    if (req.body.playback_mode && !validPlaybackModes.includes(req.body.playback_mode)) {
      return res.status(400).json({ error: 'Invalid playback_mode' });
    }
    if (req.body.audio_quality && !validAudioQualities.includes(req.body.audio_quality)) {
      return res.status(400).json({ error: 'Invalid audio_quality' });
    }

    // Filter to only allowed fields
    const filtered = {};
    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        filtered[field] = req.body[field];
      }
    }

    if (Object.keys(filtered).length === 0) {
      return res.status(400).json({ error: 'No valid preferences to update' });
    }

    const prefs = await updatePreferences(req.session.user_id, filtered);
    res.json({ preferences: prefs });
  } catch (error) {
    console.error('[Settings] Update preferences error:', error);
    res.status(500).json({ error: 'Failed to update preferences' });
  }
});

// ─── GET /api/auth/admin-settings ────────────────────────────────
// Get the global admin settings (default music path + restructure toggle).
// Admin only — these settings apply to all users.
router.get('/admin-settings', requireSession, requireAdmin, async (req, res) => {
  try {
    const settings = await getGlobalSettings();
    res.json({ settings });
  } catch (error) {
    console.error('[Settings] Get global settings error:', error);
    res.status(500).json({ error: 'Failed to get settings' });
  }
});

// ─── PUT /api/auth/admin-settings ────────────────────────────────
// Update the global admin settings. Accepts partial update.
// Admin only.
router.put('/admin-settings', requireSession, requireAdmin, async (req, res) => {
  try {
    const settings = await updateGlobalSettings(req.body);
    res.json({ settings });
  } catch (error) {
    console.error('[Settings] Update global settings error:', error);
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

module.exports = router;
