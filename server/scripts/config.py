"""Shared configuration for Python scripts.
Reads paths and DB credentials from environment variables, falling back to defaults.

Import this instead of hardcoding values in individual scripts.

Usage:
    from config import MUSIC_ROOT, DB, get_logger
    album_dir = os.path.join(MUSIC_ROOT, artist_folder, album_folder)
    conn = psycopg2.connect(DB)
    log = get_logger(__name__)
"""
import os
import sys
import logging
from logging.handlers import RotatingFileHandler

MUSIC_ROOT = os.environ.get('DEFAULT_MUSIC_PATH') or '/srv/spore-music/library/music'

PG_HOST = os.environ.get('PG_HOST', 'localhost')
PG_PORT = os.environ.get('PG_PORT', '5432')
PG_DATABASE = os.environ.get('PG_DATABASE', 'spore_music_dev')
PG_USER = os.environ.get('PG_USER', 'admin')
# No password default: an install that never configured one should fail at the
# connection with the variable named, not silently try a well-known literal.
# The Node server reads it from the config file (config/spore-music.config.json).
PG_PASSWORD = os.environ.get('PG_PASSWORD', '')

DB = f"host={PG_HOST} port={PG_PORT} dbname={PG_DATABASE} user={PG_USER} password={PG_PASSWORD}"

# Log directory: <server>/logs (two levels up from scripts/)
SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
SERVER_DIR = os.path.dirname(SCRIPTS_DIR)
LOG_DIR = os.environ.get('LOG_DIR') or os.path.join(SERVER_DIR, 'logs')
LOG_FILE = os.path.join(LOG_DIR, 'spore-python.log')

# Log level from env: LOG_LEVEL=debug for verbose tracing.
_LOG_LEVEL = (os.environ.get('LOG_LEVEL') or 'info').upper()
_LOG_LEVEL = _LOG_LEVEL if _LOG_LEVEL in ('DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL') else 'INFO'

_configured = False


def _configure():
    """Configure root logger once: stderr + rotating file. stdout is left
    untouched so scripts can print their JSON result protocol to it."""
    global _configured
    if _configured:
        return
    _configured = True

    fmt = logging.Formatter('%(asctime)s [%(levelname)s] %(name)s: %(message)s')
    logger = logging.getLogger('spore')
    logger.setLevel(_LOG_LEVEL)
    logger.propagate = False

    # stderr handler — keeps stdout clean for the JSON result protocol.
    stderr_h = logging.StreamHandler(sys.stderr)
    stderr_h.setFormatter(fmt)
    logger.addHandler(stderr_h)

    # Rotating file handler (10 MB x 3 backups).
    try:
        os.makedirs(LOG_DIR, exist_ok=True)
        file_h = RotatingFileHandler(LOG_FILE, maxBytes=10 * 1024 * 1024, backupCount=3, encoding='utf-8')
        file_h.setFormatter(fmt)
        logger.addHandler(file_h)
    except Exception as e:  # never let logging break a script
        logger.warning("Could not attach file log handler: %s", e)


def get_logger(name='spore'):
    """Return a configured logger. Logs to stderr and the rotating file."""
    _configure()
    return logging.getLogger('spore').getChild(name)
