-- Spore-Music Auth v2 Migration
-- Target: device-token auto-login, audit trail, IP reputation fix.
--
-- Changes:
--  ip_addresses: whitelisted DEFAULT true → false (fixes inverted ladder),
--                add last_auth_at
--  devices:      add user_id, last_seen_at, last_ip
--  NEW device_tokens: long-lived hashed device credentials (auto-login key)
--  NEW login_audit:   login/security event log
--
-- Review before running. Additive only — no data loss.
-- Run against the dev DB (spore_music_dev) first; prod (spore_music) only on
-- explicit deploy.

BEGIN;

-- ── 1. ip_addresses ───────────────────────────────────────────
-- New IPs are NOT trusted by default. Trust is earned via last_auth_at
-- on successful login (see routes).
ALTER TABLE ip_addresses ALTER COLUMN whitelisted SET DEFAULT false;
ALTER TABLE ip_addresses ADD COLUMN IF NOT EXISTS last_auth_at TIMESTAMPTZ;

-- ── 2. devices ────────────────────────────────────────────────
-- Bind devices to a user + track last-seen so the admin UI can list them.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_ip VARCHAR(45);

-- ── 3. device_tokens ──────────────────────────────────────────
-- Long-lived auto-login credential. Only the sha256 hash is stored;
-- the raw token is returned to the client exactly once at issue time.
CREATE TABLE IF NOT EXISTS device_tokens (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    token_hash VARCHAR(64) UNIQUE NOT NULL,
    device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_ip VARCHAR(45),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ,
    UNIQUE (device_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_device_tokens_hash ON device_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_device_tokens_user ON device_tokens(user_id);

-- ── 4. login_audit ────────────────────────────────────────────
-- Every auth-relevant event: logins (success/fail), code redemption,
-- registration, auto-login, logout, revocation, blacklist events.
CREATE TABLE IF NOT EXISTS login_audit (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    ip VARCHAR(45),
    device_id VARCHAR(255),
    event VARCHAR(40) NOT NULL,
    detail TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_login_audit_created ON login_audit(created_at DESC);

COMMIT;
