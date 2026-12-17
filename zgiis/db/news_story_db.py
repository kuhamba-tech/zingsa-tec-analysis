"""Postgres persistence for Space Weather News stories (event state, deduplication, history)."""
from __future__ import annotations

import json
import logging

from zgiis.db.config import database_dsn
from zgiis.space_weather.news_engine import NewsStore

log = logging.getLogger(__name__)

DDL = """
CREATE TABLE IF NOT EXISTS space_weather_news_story (
    id           TEXT PRIMARY KEY,
    story_key    TEXT NOT NULL UNIQUE,
    template     TEXT NOT NULL,
    category     TEXT NOT NULL,
    status       TEXT NOT NULL,
    published_at TIMESTAMPTZ NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL,
    payload      JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS space_weather_news_story_published_idx
    ON space_weather_news_story (published_at DESC);
CREATE INDEX IF NOT EXISTS space_weather_news_story_template_idx
    ON space_weather_news_story (template, published_at DESC)
"""

_schema_ready = False


class PostgresNewsStore(NewsStore):
    """Stories live in one JSONB payload; the key column enforces one story per event key."""

    def __init__(self) -> None:
        self.ready = False
        try:
            global _schema_ready
            if not database_dsn():
                return
            if not _schema_ready:
                conn = self._connect()
                try:
                    with conn.cursor() as cur:
                        for statement in DDL.split(";"):
                            if statement.strip():
                                cur.execute(statement)
                finally:
                    conn.close()
                _schema_ready = True
            self.ready = True
        except Exception as exc:
            log.error("PostgresNewsStore init failed: %s", exc)

    @staticmethod
    def _connect():
        import psycopg2

        conn = psycopg2.connect(database_dsn(), connect_timeout=5)
        conn.autocommit = True
        return conn

    def list(self, limit: int = 300) -> list[dict]:
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                cur.execute("SET LOCAL statement_timeout = '4000ms'")
                cur.execute(
                    "SELECT payload FROM space_weather_news_story ORDER BY published_at DESC LIMIT %s", (limit,))
                rows = [row[0] for row in cur.fetchall()]
            return [json.loads(row) if isinstance(row, str) else row for row in rows]
        finally:
            conn.close()

    def save(self, story: dict) -> bool:
        """Insert a new story, or update the stored copy of an existing one. False means the key already exists."""
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO space_weather_news_story
                        (id, story_key, template, category, status, published_at, updated_at, payload)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                    ON CONFLICT (id) DO UPDATE SET
                        status = EXCLUDED.status, updated_at = EXCLUDED.updated_at, payload = EXCLUDED.payload
                    """,
                    (story["id"], story["key"], story["template"], story["category"], story["status"],
                     story["published_at"], story["updated_at"], json.dumps(story)),
                )
                return True
        except Exception as exc:
            if getattr(exc, "pgcode", None) == "23505":  # a concurrent run already published this key
                return False
            raise
        finally:
            conn.close()
