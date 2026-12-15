#!/usr/bin/env python3
"""Write metadata tags into audio files in a batch.

Reads a JSON array on stdin, each element:
    {"path": "/abs/file.flac", "fields": {"artist": ..., "album": ...,
     "title": ..., "track": 1, "disc": 1, "year": 2024},
     "overwrite": false}

Only fields that are MISSING (or empty) in the file are written — existing
values are never overwritten — unless the entry sets `"overwrite": true`, in
which case every provided field replaces what the file has.

Supported formats: FLAC, MP3, M4A/M4B, OGG, OPUS, WAV. Unknown/unwritable files
are reported in the output and skipped.

Prints one JSON line per result to stdout:
    {"path": "...", "ok": true, "written": ["artist", "year"]}
or  {"path": "...", "ok": false, "error": "..."}

Usage: uv run python3 scripts/write-tags.py < batch.json
"""
import sys, json, os
import mutagen

# Friendly field name -> Easy* tag key.
_FIELD_MAP = {
    'artist': 'artist',
    'album': 'album',
    'title': 'title',
    'track': 'tracknumber',
    'disc': 'discnumber',
    'year': 'date',
}


def _load_easy(path, ext):
    """Return an Easy* object for the file, or raise."""
    if ext in ('.flac',):
        f = mutagen.File(path, easy=True)
        if f is None:
            raise ValueError('unrecognized or unreadable file')
        return f
    if ext in ('.mp3',):
        from mutagen.easyid3 import EasyID3
        # Create tags if none exist (some mp3s have no ID3 frame at all).
        try:
            return EasyID3(path)
        except mutagen.id3.ID3NoHeaderError:
            from mutagen.id3 import ID3
            ID3(path).save()
            return EasyID3(path)
    if ext in ('.m4a', '.m4b', '.mp4'):
        from mutagen.easymp4 import EasyMP4
        return EasyMP4(path)
    if ext in ('.ogg', '.opus'):
        from mutagen.oggvorbis import OggVorbis
        return OggVorbis(path)
    if ext in ('.wav',):
        from mutagen.wave import WAVE
        return WAVE(path)
    raise ValueError(f'unsupported format: {ext}')


def _format_value(field, value):
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    if field in ('tracknumber', 'discnumber'):
        return str(int(value))
    return str(value).strip()


def _set_value(f, field, value, overwrite=False):
    """Set `field` to `value`. Returns True if written.

    When `overwrite` is true, an existing value is replaced. Otherwise the
    field is only filled when it is missing or empty (gap-fill).
    """
    if value is None:
        return False
    # Easy* classes expose fields via [] and .keys(). Absent tags return None
    # (or an empty list); never a literal 'None' string.
    current = f.get(field)
    if overwrite:
        f[field] = value if isinstance(value, list) else [value]
        return True
    if current is None:
        f[field] = value if isinstance(value, list) else [value]
        return True
    # Normalize a present tag (may be a list like ['1'] or ['1/12']) and skip if
    # it has any real value — never overwrite existing metadata.
    def norm_list(v):
        if isinstance(v, list):
            return [str(x).strip() for x in v if str(x).strip()]
        s = str(v).strip()
        return [s] if s and s.lower() != 'none' else []
    return False if norm_list(current) else (f.__setitem__(field, value if isinstance(value, list) else [value]) or True)


def write_one(entry):
    p = entry.get('path')
    fields = entry.get('fields') or {}
    overwrite = bool(entry.get('overwrite'))
    if not p or not os.path.exists(p):
        return {'path': p, 'ok': False, 'error': 'file not found'}
    ext = os.path.splitext(p)[1].lower()
    try:
        f = _load_easy(p, ext)
    except Exception as e:
        return {'path': p, 'ok': False, 'error': f'open failed: {e}'}

    written = []
    try:
        for friendly, key in _FIELD_MAP.items():
            value = _format_value(friendly, fields.get(friendly))
            if _set_value(f, key, value, overwrite):
                written.append(friendly)
    except Exception as e:
        return {'path': p, 'ok': False, 'error': f'write failed: {e}'}

    try:
        f.save()
    except Exception as e:
        return {'path': p, 'ok': False, 'error': f'save failed: {e}'}

    return {'path': p, 'ok': True, 'written': written}


def main():
    try:
        data = json.load(sys.stdin)
    except Exception as e:
        print(json.dumps({'error': f'invalid JSON on stdin: {e}'}))
        sys.exit(1)
    if not isinstance(data, list):
        print(json.dumps({'error': 'expected a JSON array of entries'}))
        sys.exit(1)
    for entry in data:
        print(json.dumps(write_one(entry)))


if __name__ == '__main__':
    main()
