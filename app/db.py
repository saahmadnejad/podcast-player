from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DB_PATH = DATA_DIR / "npr.db"
AUDIO_CACHE_DIR = DATA_DIR / "audio"


def get_conn() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS shows (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                npr_id TEXT UNIQUE,
                feed_url TEXT UNIQUE NOT NULL,
                title TEXT NOT NULL,
                description TEXT DEFAULT '',
                image_url TEXT DEFAULT '',
                link TEXT DEFAULT '',
                accent TEXT DEFAULT '',
                last_fetched TEXT DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS episodes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                show_id INTEGER NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
                guid TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT DEFAULT '',
                pub_date TEXT DEFAULT '',
                pub_ts INTEGER DEFAULT 0,
                duration_sec INTEGER DEFAULT 0,
                audio_url TEXT NOT NULL,
                link TEXT DEFAULT '',
                image_url TEXT DEFAULT '',
                official_transcript_url TEXT DEFAULT '',
                transcript_status TEXT DEFAULT 'none',
                transcript_error TEXT DEFAULT '',
                transcript_phase TEXT DEFAULT '',
                transcript_progress REAL DEFAULT 0.0,
                transcript_detail TEXT DEFAULT '',
                transcript_segments TEXT DEFAULT '[]',
                transcript_text TEXT DEFAULT '',
                playback_pos REAL DEFAULT 0.0,
                UNIQUE(show_id, guid)
            );

            CREATE INDEX IF NOT EXISTS idx_episodes_show_pub
                ON episodes(show_id, pub_ts DESC);

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )
        # Migrate existing DBs if new columns are missing
        show_cols = {r["name"] for r in conn.execute("PRAGMA table_info(shows)").fetchall()}
        if "accent" not in show_cols:
            conn.execute("ALTER TABLE shows ADD COLUMN accent TEXT DEFAULT ''")

        cols = {r["name"] for r in conn.execute("PRAGMA table_info(episodes)").fetchall()}
        if "transcript_phase" not in cols:
            conn.execute("ALTER TABLE episodes ADD COLUMN transcript_phase TEXT DEFAULT ''")
        if "transcript_progress" not in cols:
            conn.execute("ALTER TABLE episodes ADD COLUMN transcript_progress REAL DEFAULT 0.0")
        if "transcript_detail" not in cols:
            conn.execute("ALTER TABLE episodes ADD COLUMN transcript_detail TEXT DEFAULT ''")

        # Reset any jobs that were interrupted by a server restart
        conn.execute(
            """
            UPDATE episodes
            SET transcript_status = 'none',
                transcript_phase = '',
                transcript_progress = 0.0,
                transcript_detail = ''
            WHERE transcript_status IN ('transcribing', 'queued')
            """
        )


def get_setting(key: str) -> str | None:
    with get_conn() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else None


def set_setting(key: str, value: str | None) -> None:
    with get_conn() as conn:
        if value is None:
            conn.execute("DELETE FROM settings WHERE key = ?", (key,))
        else:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, value),
            )


def dict_from_row(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    d = dict(row)
    if "transcript_segments" in d and isinstance(d["transcript_segments"], str):
        try:
            d["transcript_segments"] = json.loads(d["transcript_segments"])
        except json.JSONDecodeError:
            d["transcript_segments"] = []
    return d
