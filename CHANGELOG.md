# Changelog

## v1.1.0 — Custom Themes & Dark Mode Toggle

### New Features
- **Custom themes** with 8-color-slot system (Dark, Light, Dark Accent 1/2, Light Accent 1/2, Warn, Danger)
- **Dark mode toggle** per custom theme — swaps dark/light color roles
- **Color picker editor** with hex input and preset swatches in Settings > Preferences
- **Mobile app theme sync** — custom themes auto-sync between web app and Android app
- **Mobile app theme editing** — edit existing custom themes with pre-filled fields

### Improvements
- **New CSS variable naming** — removed `retro-` prefix, renamed to semantic names (`dark`, `light`, `accent1`, `surface1`, etc.)
- **Tab-based navigation** replaced sidebar + bottom nav on web app
- **Player bar** now uses theme-aware colors
- **Card overlay labels** (artist, album, playlist titles) always render white for readability
- **Server-authoritative theme sync** on mobile — changes from web app appear on mobile automatically
- **Lifecycle-aware refresh** — theme list refreshes on every screen resume

### Bug Fixes
- Mobile theme save now awaits server sync before navigating back
- Fixed mixed-type map serialization error in mobile API calls
- Themes no longer overwritten by stale server data during sync

### Infrastructure
- Database: `custom_themes` table with `dark_mode` column
- New API endpoints: `GET/POST/PUT/DELETE /api/themes`
- Version bumped to 1.1.0
