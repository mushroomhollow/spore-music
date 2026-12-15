-- Portable Auth & User Management Schema
-- Copy this file to start any new project with authentication,
-- access codes, session management, and user settings.
-- Run: psql -h localhost -U <user> -d <database> -f schema.sql

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ── Users ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    username VARCHAR(100) UNIQUE NOT NULL,
    display_name VARCHAR(200) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    role VARCHAR(20) NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login TIMESTAMPTZ
);

-- ── IP Addresses (whitelist + blacklist) ─────────────────────
CREATE TABLE IF NOT EXISTS ip_addresses (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ip VARCHAR(45) UNIQUE NOT NULL,
    whitelisted BOOLEAN NOT NULL DEFAULT false,
    blacklisted BOOLEAN NOT NULL DEFAULT false,
    notes TEXT,
    create_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    update_date TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Known Devices ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS devices (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    device_id VARCHAR(255) UNIQUE NOT NULL,
    create_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    update_date TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Sessions ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    token VARCHAR(255) UNIQUE NOT NULL,
    ip_address_id UUID REFERENCES ip_addresses(id) ON DELETE SET NULL,
    device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    create_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    update_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expire_date TIMESTAMPTZ NOT NULL
);

-- ── Access Codes ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS access_codes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code_hash VARCHAR(255) NOT NULL,
    label VARCHAR(200),
    expires_at TIMESTAMPTZ NOT NULL,
    max_uses INTEGER,
    used_count INTEGER NOT NULL DEFAULT 0,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── User Settings ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- A root an admin pinned for this user. Normally empty: the global library
    -- root (Settings → Library, else the deployment config) governs scans,
    -- streams and cover lookups for everyone.
    music_path TEXT,
    theme VARCHAR(20) DEFAULT 'retro',
    last_scan_at TIMESTAMPTZ,
    scan_status VARCHAR(20) DEFAULT 'idle',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Indexes ──────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_ip_addresses_ip ON ip_addresses(ip);
CREATE INDEX IF NOT EXISTS idx_ip_addresses_whitelisted ON ip_addresses(whitelisted);
CREATE INDEX IF NOT EXISTS idx_ip_addresses_blacklisted ON ip_addresses(blacklisted);
CREATE INDEX IF NOT EXISTS idx_devices_device_id ON devices(device_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_access_codes_is_active ON access_codes(is_active);

-- ── No seeded account ────────────────────────────────────────
-- A fresh database has no users at all. The first admin is created through
-- the one-time setup token (see server/modules/setup and docs/INSTALL.md §7),
-- so there is no default credential to leak or leave in place.
