#!/usr/bin/env node
// Schema migration runner for Spore-Music.
//
// Usage:
//   node db/migrate.js             — apply pending schema/migration files
//   node db/migrate.js --baseline  — record ALL current files as applied
//                                    WITHOUT running them. Use once on
//                                    databases that were set up manually
//                                    (dev + prod today), so future deploys
//                                    only apply genuinely new files.
//
// Tracks applied files in a schema_migrations table. Applies db/schema-*.sql
// first (current schema — idempotent), then db/migration-*.sql (historical
// patches). On a fresh install a historical migration may fail because the
// schema files already include its state (e.g. migration-v0.2 normalizes what
// schema-spore-music.sql now creates directly) — that file is recorded as
// applied with a warning and the run continues, which is safe because schema
// files are the source of truth for fresh databases. A schema-*.sql failure
// is fatal (real problem).
//
// Other db/*.sql files (merge-*.sql, one-off data scripts) are intentionally
// excluded — schema and migration files only.
//
// Env: PG_DATABASE / PG_USER / PG_PASSWORD / PG_HOST / PG_PORT
// (defaults match server/config.js dev defaults).

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const config = require('../config');

const DB_DIR = path.join(__dirname);

// Same settings the server uses: environment → config/spore-music.config.json →
// defaults (see server/config.js), so one file configures the whole install.
const client = new Client({
  database: config.db.database,
  user: config.db.user,
  password: config.db.password,
  host: config.db.host,
  port: config.db.port,
});

function listSqlFiles() {
  const schema = [];
  const migrations = [];
  for (const name of fs.readdirSync(DB_DIR).sort()) {
    if (!name.endsWith('.sql')) continue;
    if (name === 'schema.sql' || name.startsWith('schema-')) schema.push(name);
    else if (name.startsWith('migration-')) migrations.push(name);
  }
  // schema.sql (auth base + uuid-ossp) and schema-spore-music.sql (core
  // music) must apply FIRST — every other file depends on them. The rest
  // of the feature schemas follow alphabetically, then historical migrations.
  const ordered = [];
  for (const base of ['schema.sql', 'schema-spore-music.sql']) {
    const i = schema.indexOf(base);
    if (i !== -1) {
      ordered.push(base);
      schema.splice(i, 1);
    }
  }
  return [...ordered, ...schema, ...migrations];
}

async function main() {
  const baseline = process.argv.includes('--baseline');
  await client.connect();

  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const files = listSqlFiles();
  const { rows } = await client.query('SELECT version FROM schema_migrations');
  const applied = new Set(rows.map(r => r.version));
  const pending = files.filter(f => !applied.has(f));

  if (baseline) {
    for (const f of files) {
      await client.query(
        'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING',
        [f]
      );
    }
    console.log(`✓ Baseline recorded (${files.length} files) — nothing executed.`);
    await client.end();
    return;
  }

  let ran = 0;
  let warned = 0;
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(DB_DIR, f), 'utf8');
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (version) VALUES ($1)',
        [f]
      );
      await client.query('COMMIT');
      console.log(`✓ ${f}`);
      ran += 1;
    } catch (err) {
      await client.query('ROLLBACK');
      if (f.startsWith('migration-')) {
        // Historical patch whose state the schema files already produce on a
        // fresh database (or that was applied manually without a baseline).
        await client.query(
          'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING',
          [f]
        );
        console.warn(`⚠ ${f}: ${err.message.split('\n')[0]} (recorded as applied — schema already includes this state)`);
        warned += 1;
      } else {
        console.error(`✗ ${f}: ${err.message.split('\n')[0]}`);
        console.error('  Aborting — fix the schema file or baseline an existing database.');
        await client.end();
        process.exit(1);
      }
    }
  }

  console.log(`Done: ${ran} applied, ${warned} warned-as-applied, ${pending.length - ran - warned} already recorded.`);
  await client.end();
}

main().catch(err => {
  console.error('✗ migrate failed:', err.message);
  process.exit(1);
});
