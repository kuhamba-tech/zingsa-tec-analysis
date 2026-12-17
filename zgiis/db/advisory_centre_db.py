"""Archive for ZINGSA Space Weather Advisory Centre issuances."""
from __future__ import annotations

import json
import logging
from typing import Any

from zgiis.db.config import database_dsn

log = logging.getLogger(__name__)

DDL = """
CREATE TABLE IF NOT EXISTS space_weather_advisory_log (
    advisory_id     TEXT PRIMARY KEY,
    issued_utc      TIMESTAMPTZ NOT NULL,
    level           TEXT NOT NULL,
    state           TEXT NOT NULL DEFAULT 'draft',
    payload         JSONB NOT NULL,
    approved_by     TEXT,
    approved_at     TIMESTAMPTZ,
    published_at    TIMESTAMPTZ,
    withdrawn_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS space_weather_advisory_issued_idx
    ON space_weather_advisory_log (issued_utc DESC);
CREATE INDEX IF NOT EXISTS space_weather_advisory_level_idx
    ON space_weather_advisory_log (level, issued_utc DESC);
CREATE INDEX IF NOT EXISTS space_weather_advisory_state_idx
    ON space_weather_advisory_log (state, issued_utc DESC);
CREATE UNIQUE INDEX IF NOT EXISTS space_weather_forecast_dedup_idx
    ON space_weather_advisory_log ((payload->>'forecast_fingerprint'))
    WHERE payload ? 'forecast_fingerprint';
"""


class AdvisoryCentreDB:
    def __init__(self) -> None:
        self._ready = False
        try:
            import psycopg2

            dsn = database_dsn()
            if not dsn:
                return
            conn = psycopg2.connect(dsn, connect_timeout=5)
            conn.autocommit = True
            with conn.cursor() as cur:
                for stmt in DDL.strip().split(";"):
                    text = stmt.strip()
                    if text:
                        cur.execute(text)
            conn.close()
            self._ready = True
        except Exception as exc:
            log.error("AdvisoryCentreDB init failed: %s", exc)

    @property
    def ready(self) -> bool:
        return self._ready

    def _conn(self):
        import psycopg2
        from psycopg2.extras import RealDictCursor

        dsn = database_dsn()
        if not dsn:
            raise RuntimeError("database unavailable")
        conn = psycopg2.connect(dsn, connect_timeout=5)
        conn.autocommit = True
        return conn, RealDictCursor

    def save_draft(self, assessment: dict[str, Any], *, publish_hourly: bool = False) -> bool:
        conn, _ = self._conn()
        try:
            with conn.cursor() as cur:
                conflict = "ON CONFLICT DO NOTHING" if publish_hourly or assessment.get("forecast_fingerprint") else """
                    ON CONFLICT (advisory_id) DO UPDATE SET
                        payload = EXCLUDED.payload,
                        level = EXCLUDED.level
                    WHERE space_weather_advisory_log.state = 'draft'
                """
                cur.execute(
                    """
                    INSERT INTO space_weather_advisory_log (advisory_id, issued_utc, level, state, payload, published_at)
                    VALUES (%s, %s, %s, %s, %s::jsonb, CASE WHEN %s THEN NOW() ELSE NULL END)
                    """ + conflict,
                    (
                        assessment["advisory_id"],
                        assessment["issued_utc"],
                        assessment["advisory_level"],
                        "published" if publish_hourly else "draft",
                        json.dumps(assessment),
                        publish_hourly,
                    ),
                )
                return cur.rowcount > 0
        finally:
            conn.close()

    def set_state(
        self,
        advisory_id: str,
        state: str,
        *,
        approved_by: str | None = None,
    ) -> dict[str, Any] | None:
        conn, cursor_factory = self._conn()
        try:
            with conn.cursor(cursor_factory=cursor_factory) as cur:
                if state == "approved":
                    cur.execute(
                        """
                        UPDATE space_weather_advisory_log
                        SET state = 'approved', approved_by = %s, approved_at = NOW()
                        WHERE advisory_id = %s AND state IN ('draft', 'approved')
                        RETURNING *
                        """,
                        (approved_by, advisory_id),
                    )
                elif state == "published":
                    cur.execute(
                        """
                        UPDATE space_weather_advisory_log
                        SET state = 'published', published_at = NOW()
                        WHERE advisory_id = %s AND state = 'approved'
                        RETURNING *
                        """,
                        (advisory_id,),
                    )
                elif state == "withdrawn":
                    cur.execute(
                        """
                        UPDATE space_weather_advisory_log
                        SET state = 'withdrawn', withdrawn_at = NOW()
                        WHERE advisory_id = %s AND state IN ('draft', 'approved', 'published')
                        RETURNING *
                        """,
                        (advisory_id,),
                    )
                else:
                    return None
                row = cur.fetchone()
                return dict(row) if row else None
        finally:
            conn.close()

    def latest_published(self) -> dict[str, Any] | None:
        conn, cursor_factory = self._conn()
        try:
            with conn.cursor(cursor_factory=cursor_factory) as cur:
                cur.execute(
                    """
                    SELECT * FROM space_weather_advisory_log
                    WHERE state = 'published'
                    ORDER BY published_at DESC NULLS LAST, issued_utc DESC
                    LIMIT 1
                    """
                )
                row = cur.fetchone()
                return dict(row) if row else None
        finally:
            conn.close()

    def public_news_history(self, end):
        """Read compact observations only from published hourly bulletins."""
        conn, factory = self._conn()
        try:
            with conn.cursor(cursor_factory=factory) as cur:
                cur.execute("SET LOCAL statement_timeout = '3000ms'")
                cur.execute("""
                    SELECT payload #>> '{hourly_bulletin,period_end}' AS observed,
                           payload #> '{hourly_bulletin,public_news,stations}' AS stations,
                           payload #> '{hourly_bulletin,public_news,regions}' AS regions,
                           payload #> '{hourly_bulletin,public_news,event}' AS event,
                           payload #> '{hourly_bulletin,metrics,kp,latest}' AS kp
                    FROM space_weather_advisory_log
                    WHERE state = 'published' AND payload ? 'hourly_bulletin'
                      AND issued_utc >= %s - interval '29 days' AND issued_utc <= %s
                    ORDER BY issued_utc DESC LIMIT 700
                """, (end, end))
                return [dict(row) for row in cur.fetchall()]
        finally:
            conn.close()

    def hourly_news(self, *, reference: str | None = None, limit: int = 24):
        """Return public hourly records. Drafts and withdrawn records stay private."""
        conn, cursor_factory = self._conn()
        try:
            with conn.cursor(cursor_factory=cursor_factory) as cur:
                if reference:
                    cur.execute(
                        """SELECT payload->'hourly_bulletin' AS bulletin
                           FROM space_weather_advisory_log
                           WHERE advisory_id = %s AND state = 'published'""",
                        (reference,),
                    )
                    row = cur.fetchone()
                    return row["bulletin"] if row else None
                cur.execute(
                    """SELECT advisory_id AS id, issued_utc, payload->'statement'->>'title' AS headline
                       FROM space_weather_advisory_log
                       WHERE state = 'published' AND payload ? 'hourly_bulletin'
                       ORDER BY issued_utc DESC LIMIT %s""",
                    (limit,),
                )
                return [dict(row) for row in cur.fetchall()]
        finally:
            conn.close()

    def history(self, *, limit: int = 50, level: str | None = None, state: str | None = None) -> list[dict[str, Any]]:
        conn, cursor_factory = self._conn()
        try:
            with conn.cursor(cursor_factory=cursor_factory) as cur:
                cur.execute(
                    """
                    SELECT advisory_id, issued_utc, level, state, approved_by, approved_at, published_at, payload
                    FROM space_weather_advisory_log
                    WHERE level = COALESCE(%s, level) AND state = COALESCE(%s, state)
                    ORDER BY issued_utc DESC
                    LIMIT %s
                    """,
                    (level, state, limit),
                )
                return [dict(row) for row in cur.fetchall()]
        finally:
            conn.close()
