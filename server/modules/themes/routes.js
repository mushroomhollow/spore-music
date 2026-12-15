// ─── Themes Routes ──────────────────────────────────────────────
// CRUD endpoints for user-created custom color themes.
// Mounted at /api/themes

const express = require('express');
const router = express.Router();
const { requireSession } = require('../auth/middleware');
const { listThemes, getTheme, createTheme, updateTheme, deleteTheme, NEW_KEYS } = require('./service');

// ─── GET /api/themes ─────────────────────────────────────────────
router.get('/', requireSession, async (req, res) => {
  try {
    const themes = await listThemes(req.session.user_id);
    res.json({ themes });
  } catch (error) {
    console.error('[Themes] List error:', error);
    res.status(500).json({ error: 'Failed to list themes' });
  }
});

// ─── GET /api/themes/:id ─────────────────────────────────────────
router.get('/:id', requireSession, async (req, res) => {
  try {
    const theme = await getTheme(req.params.id);
    if (!theme) return res.status(404).json({ error: 'Theme not found' });
    if (theme.user_id !== req.session.user_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    res.json({ theme });
  } catch (error) {
    console.error('[Themes] Get error:', error);
    res.status(500).json({ error: 'Failed to get theme' });
  }
});

// ─── POST /api/themes ────────────────────────────────────────────
router.post('/', requireSession, async (req, res) => {
  try {
    const { name, colors, dark_mode } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Theme name is required' });
    }
    if (name.trim().length > 100) {
      return res.status(400).json({ error: 'Theme name too long (max 100)' });
    }
    if (!colors || typeof colors !== 'object') {
      return res.status(400).json({ error: 'Colors object is required' });
    }

    const theme = await createTheme(req.session.user_id, name.trim(), colors, !!dark_mode);
    res.status(201).json({ theme });
  } catch (error) {
    console.error('[Themes] Create error:', error);
    res.status(500).json({ error: 'Failed to create theme' });
  }
});

// ─── PUT /api/themes/:id ─────────────────────────────────────────
router.put('/:id', requireSession, async (req, res) => {
  try {
    const existing = await getTheme(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Theme not found' });
    if (existing.user_id !== req.session.user_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const { name, colors, dark_mode } = req.body;
    console.log('[Themes] PUT /api/themes/' + req.params.id, 'name:', name, 'dark_mode:', dark_mode, 'colors:', JSON.stringify(colors).substring(0, 100));
    if (name !== undefined && !name.trim()) {
      return res.status(400).json({ error: 'Theme name cannot be empty' });
    }

    const theme = await updateTheme(req.params.id, name?.trim(), colors, dark_mode !== undefined ? !!dark_mode : undefined);
    res.json({ theme });
  } catch (error) {
    console.error('[Themes] Update error:', error);
    res.status(500).json({ error: 'Failed to update theme' });
  }
});

// ─── DELETE /api/themes/:id ──────────────────────────────────────
router.delete('/:id', requireSession, async (req, res) => {
  try {
    const existing = await getTheme(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Theme not found' });
    if (existing.user_id !== req.session.user_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    await deleteTheme(req.params.id);
    res.json({ success: true });
  } catch (error) {
    console.error('[Themes] Delete error:', error);
    res.status(500).json({ error: 'Failed to delete theme' });
  }
});

module.exports = router;
