-- About table — server identity/version handshake.
-- Single-row table (id is constrained to 1). Populated at deploy time via
-- server/scripts/bump-version.js. Only `version` + `released_at` are filled
-- for now; title/description/base_url are reserved for the /api/about
-- "hello, this is who I am" handshake.
CREATE TABLE IF NOT EXISTS about (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    version TEXT NOT NULL DEFAULT '0.0.1',
    released_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    base_url TEXT NOT NULL DEFAULT ''
);

INSERT INTO about (id) VALUES (1)
ON CONFLICT (id) DO NOTHING;
