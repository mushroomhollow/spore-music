const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Spore-Music is a public repository: a stranger clones it and runs it with no
// console, no key and no interest in reporting anything. These tests are the
// gate that keeps that true — they read the files a stranger actually gets, and
// run the server's configuration in the state a fresh clone has.

const SERVER_DIR = path.join(__dirname, '..');
const REPO_DIR = path.join(SERVER_DIR, '..');

function readEnvExample(relPath) {
  return fs.readFileSync(path.join(REPO_DIR, relPath), 'utf8');
}

/** The literal `KEY=value` lines, ignoring comments. */
function envLines(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

test('the shipped .env.example leaves reporting off and unaddressed', () => {
  for (const file of ['.env.example', 'docker/.env.example']) {
    const lines = envLines(readEnvExample(file));
    assert.ok(lines.includes('METRICS_ENABLED=false'), `${file} must ship METRICS_ENABLED=false`);
    assert.ok(lines.includes('METRICS_URL='), `${file} must ship an empty METRICS_URL`);
    assert.ok(lines.includes('METRICS_KEY='), `${file} must ship an empty METRICS_KEY`);
    assert.ok(lines.includes('METRICS_INCLUDE_USERS=false'), `${file} must ship attribution off`);
  }
});

test('a fresh clone configures no console, no URL and no key', () => {
  const env = { ...process.env };
  for (const name of ['METRICS_ENABLED', 'METRICS_URL', 'METRICS_KEY', 'METRICS_PERIOD', 'METRICS_INCLUDE_USERS']) {
    delete env[name];
  }
  // The settings file this machine may have is not part of a clone.
  env.SPORE_MUSIC_CONFIG = path.join(os.tmpdir(), 'spore-music-no-such-config.json');
  env.NODE_ENV = 'production';

  const out = execFileSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(require("./config").metrics))'], {
    cwd: SERVER_DIR,
    env,
    encoding: 'utf8',
  });
  const metrics = JSON.parse(out);

  assert.equal(metrics.enabled, false, 'reporting is off');
  assert.equal(metrics.url, '', 'there is no default console address');
  assert.equal(metrics.key, '', 'no key is shipped');
  assert.equal(metrics.includeUsers, false, 'and nobody is named');
});

test('no console address appears anywhere a stranger would read', () => {
  // Built from pieces so this file does not itself trip the check.
  const needle = '192' + '.168';

  const roots = [
    path.join(SERVER_DIR, 'lib'),
    path.join(SERVER_DIR, 'modules'),
    path.join(SERVER_DIR, 'index.js'),
    path.join(REPO_DIR, 'client', 'src'),
    path.join(REPO_DIR, 'config'),
    path.join(REPO_DIR, 'docs'),
    path.join(REPO_DIR, 'docker'),
    path.join(REPO_DIR, '.env.example'),
    path.join(REPO_DIR, 'README.md'),
    path.join(REPO_DIR, 'CHANGELOG.md'),
  ];

  const skipDirs = new Set(['node_modules', '.venv', 'data', 'logs', 'test', '__pycache__']);
  const offenders = [];

  const walk = (target) => {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(target)) {
        if (skipDirs.has(entry)) continue;
        walk(path.join(target, entry));
      }
      return;
    }
    const text = fs.readFileSync(target, 'utf8');
    if (text.includes(needle)) offenders.push(path.relative(REPO_DIR, target));
  };

  for (const root of roots) {
    assert.ok(fs.existsSync(root), `${root} should exist`);
    walk(root);
  }

  assert.deepEqual(offenders, [], 'the console address is configuration, never a literal');
});
