from __future__ import annotations

import asyncio
import math
import logging
import os
import threading
import time
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Query

from backend.deps import require_api_key
from zgiis.processing.elevation_mask import ELEVATION_MIN_DEG
from backend.schemas import (
    CorsHealthOut,
    RoverClientsOut,
    StationActivityBoard,
    StationOut,
    StationStatusEventOut,
    StationStatusLogStatus,
    StationUptimeAnalysis,
    StationUptimeRow,
    StationUptimeTimelinePoint,
)
from backend.station_status_logger import poll_and_log, status as station_log_status

router = APIRouter(prefix="/cors", tags=["cors"])


@router.get("/monitor")
def uptime_monitor_report(hours: float = Query(168, ge=1, le=8760), station: str | None = None, _=Depends(require_api_key)):
    from zgiis.db.uptime_monitor import UptimeMonitorDB
    db = UptimeMonitorDB()
    try:
        return db.report(hours=hours, station=station)
    finally:
        db.close()


log = logging.getLogger(__name__)

_STATIONS_CACHE_TTL_SEC = 15.0
# Live pipeline status changes every few seconds. A long TTL kept markers
# stale after streams went online/offline.
_STATIONS_LIVE_CACHE_TTL_SEC = 5.0
_stations_cache: dict[str, object] = {"rows": None, "ts": 0.0, "key": None}


def _safe_query_recent_vtec(hours: float):
    """Attach live VTEC when DB is free; never block station markers on SQLite locks."""
    try:
        from backend.live_manager import get_db

        return get_db().query_recent(hours=hours)
    except Exception as exc:
        log.warning("stations VTEC attach skipped: %s", exc)
        return None


def _safe_station_mean_vtec(hours: float = 2.0) -> dict[str, float]:
    """Lightweight per-station means — avoids loading full raw VTEC frames."""
    try:
        from backend.live_manager import get_db

        return get_db().station_mean_vtec(hours=hours)
    except Exception as exc:
        log.warning("stations mean VTEC attach skipped: %s", exc)
        return {}


def _safe_station_live_vtec(hours: float = 0.05, *, allow_db: bool = True) -> dict[str, float]:
    """Fresh absolute NTRIP/code VTEC per station (same short window as the heat map).

    Caps lookback to a few minutes so station cards cannot show a 15–60 minute
    average while MSM streams are still live. In-memory NTRIP decode is preferred
    so a SQLite query glitch cannot blank the live cards.

    When ``allow_db`` is False (fast /cors/stations page loads), skip the DB
    query — Spider online/offline must not wait on TecDB.
    """
    out: dict[str, float] = {}
    try:
        from backend.live_manager import latest_vtec_by_station

        for code, vtec in latest_vtec_by_station().items():
            key = str(code).lower().rstrip("_")
            value = float(vtec)
            # Same measured-GOPI ceiling as Space Weather News (< 200 TECU).
            # The old 55 TECU cut blanked valid Zimbabwe midday EIA values.
            if 1.0 < value < 200.0:
                out[key] = round(value, 2)
    except Exception:
        pass
    if not allow_db:
        return out
    try:
        from backend.live_manager import get_db
        from zgiis.maps.heatmap_data import _connected_station_lookback_minutes

        minutes = _connected_station_lookback_minutes(hours)
        df = get_db().recent_station_vtec(minutes=minutes, code_live_only=True)
        if df is not None and not getattr(df, "empty", True):
            for _, row in df.iterrows():
                code = str(row["station"]).lower().rstrip("_")
                try:
                    value = float(row["mean_vtec"])
                except (TypeError, ValueError, KeyError):
                    continue
                if value <= 0:
                    continue
                prior = out.get(code)
                # Reject DB spikes that disagree with the live in-memory decode.
                if prior is not None and abs(value - prior) > max(12.0, 0.4 * prior):
                    # Exception: memory can be a single low-biased PRN (~6 TECU on
                    # TSHO/BEIT) while DB PRN consensus is physical (~18–25 TECU).
                    if not (prior < 12.0 and value >= 12.0):
                        continue
                # Prefer DB PRN consensus when memory looks low-biased, otherwise
                # keep in-memory when present and fill gaps from DB.
                if code not in out or (prior is not None and prior < 12.0 and value >= 12.0):
                    out[code] = round(value, 2)
    except Exception as exc:
        log.warning("stations live NTRIP VTEC attach skipped: %s", exc)
    return out


def _supplement_live_ntrip_vtec(
    vtec_by_station: dict[str, float],
    *,
    refresh: bool = False,
) -> tuple[dict[str, float], dict[str, dict[str, Any]], str]:
    """Fill VTEC gaps from on-demand live NTRIP decode (serverless / empty DB).

    Normal page loads must not block on caster sockets or NAV warm-up — that is
    what made the dashboard feel stuck on a long Spider/NTRIP "login".
    """
    out = dict(vtec_by_station)
    probe_by: dict[str, dict[str, Any]] = {}
    probed_at = ""
    try:
        from zgiis.live.heatmap_live_vtec import rows_by_station, sample_live_ntrip_vtec

        payload = sample_live_ntrip_vtec(
            refresh=refresh,
            allow_blocking_refresh=refresh,
        )
        probed_at = str(payload.get("probed_at") or "")
        probe_by = rows_by_station(payload)
        for code, row in probe_by.items():
            raw = row.get("mean_vtec_tecu")
            if raw is None:
                continue
            try:
                value = float(raw)
            except (TypeError, ValueError):
                continue
            if value <= 0:
                continue
            key = code.lower().rstrip("_")
            if key not in out:
                out[key] = round(value, 2)
    except Exception:
        log.exception("Failed to supplement live NTRIP VTEC samples")
    return out, probe_by, probed_at


def _overlay_live_ntrip_telemetry(
    stations: list,
    probe_by: dict[str, dict[str, Any]],
    *,
    probed_at: str = "",
) -> list:
    """Attach measured live NTRIP VTEC + probe verdict without overriding Spider status."""
    from dataclasses import replace

    if not probe_by:
        return stations

    merged = []
    for station in stations:
        code = station.code.lower().rstrip("_")
        row = probe_by.get(code)
        if not row:
            merged.append(station)
            continue
        verdict = str(row.get("verdict") or "")
        updates: dict[str, Any] = {
            "ntrip_verdict": verdict or getattr(station, "ntrip_verdict", None),
            "ntrip_probed_at": probed_at or getattr(station, "ntrip_probed_at", None),
        }
        raw = row.get("mean_vtec_tecu")
        if raw is not None:
            try:
                vtec = float(raw)
            except (TypeError, ValueError):
                vtec = 0.0
            if vtec > 0:
                updates["current_tec"] = round(vtec, 2)
        merged.append(replace(station, **updates))
    return merged


def _is_serverless_runtime() -> bool:
    """Whether this request is running in deployment compute, not the collector."""
    return any(
        os.getenv(name)
        for name in ("VERCEL", "VERCEL_ENV", "VERCEL_URL", "AWS_LAMBDA_FUNCTION_NAME")
    )


def _stations_are_spider_authoritative(stations: list) -> bool:
    if not stations:
        return False
    spider = sum(1 for s in stations if getattr(s, "status_source", "") == "spider")
    return spider >= max(1, (len(stations) + 1) // 2)


def _stations_have_live_status(stations: list) -> bool:
    """Collector and Spider rows can both use the short response cache."""
    return any(
        getattr(s, "status_source", "") in {"spider", "ntrip"}
        and s.status in {"online", "offline"}
        for s in stations
    )


def _hold_non_spider_as_unknown(stations: list) -> list:
    """Never paint catalog greens/reds as live Spider Site Status.

    Preserve Spider rows and live NTRIP pipeline rows. When Spider SBC is
    unreachable (e.g. Cloudflare 403 from a cloud IP), NTRIP stream state is
    the only honest online/offline signal — blanking it made the map look
    like stations were not loading.
    """
    from dataclasses import replace

    held = []
    for station in stations:
        source = getattr(station, "status_source", "") or ""
        if source in {"spider", "ntrip"}:
            held.append(station)
            continue
        catalog = getattr(station, "catalog_status", "") or ""
        if source == "catalog" and not catalog:
            catalog = station.status
        held.append(
            replace(
                station,
                status="unknown",
                status_source="unknown",
                catalog_status=catalog,
                site_status_label="Awaiting Spider Site Status",
            )
        )
    return held


def _live_pipeline_can_poll() -> bool:
    try:
        from backend.live_manager import pipeline_map_state

        configured, streams = pipeline_map_state()
        return bool(configured or streams)
    except Exception:
        return False


def _schedule_station_status_poll(*, source: str) -> None:
    if not _live_pipeline_can_poll():
        return
    threading.Thread(
        target=poll_and_log,
        kwargs={"source": source, "force": False},
        daemon=True,
        name=f"zgiis-station-status-{source}",
    ).start()


_StationReadings = dict[str, tuple[float, str, int]]
_FRESH_CACHE: tuple[float, _StationReadings] | None = None
_FRESH_CACHE_TTL_S = 20.0
_FRESH_CACHE_KEEP_S = 600.0
_FRESH_LOCK = threading.Lock()


def _query_fresh_code_live(minutes: float) -> _StationReadings:
    """One short read of stations that delivered code TEC.

    Uses the transaction pooler. The session database is capped at 20 clients
    and is already full with the collector and chart pool, so a new session
    connection left both cards on Unavailable.
    """
    import psycopg2
    from datetime import datetime, timedelta, timezone

    from zgiis.cors.stations import is_surveyor_general
    from zgiis.db.config import pooled_database_dsn

    dsn = pooled_database_dsn()
    if not dsn:
        return {}
    conn = None
    try:
        conn = psycopg2.connect(dsn, connect_timeout=5)
        conn.autocommit = True
        since = (datetime.now(tz=timezone.utc) - timedelta(minutes=minutes)).isoformat()
        with conn.cursor() as cur:
            cur.execute("SET statement_timeout = '4000'")
            cur.execute(
                f"""
                SELECT LOWER(RTRIM(station, '_')) AS station,
                       AVG(vtec_tecu) AS mean_vtec, MAX(time), COUNT(*)
                FROM vtec_obs
                WHERE time >= %s AND time <= NOW()
                  AND vtec_tecu > 0
                  AND vtec_tecu < 200
                  AND elevation_deg >= {ELEVATION_MIN_DEG:g}
                  AND tec_method LIKE %s
                GROUP BY 1
                """,
                (since, "%code_live%"),
            )
            rows = cur.fetchall()
        found: _StationReadings = {}
        for code, mean, observed, count in rows:
            key = str(code or "").lower().rstrip("_")
            if not key or is_surveyor_general(key):
                continue
            try:
                value = float(mean)
            except (TypeError, ValueError):
                continue
            if value > 0:
                if observed.tzinfo is None:
                    observed = observed.replace(tzinfo=timezone.utc)
                found[key] = (value, observed.isoformat(), int(count))
        return found
    except Exception as exc:
        message = str(exc).splitlines()[0]
        if "://" in message:
            message = type(exc).__name__
        log.warning("fresh code-live station read failed: %s", message[:240])
        return {}
    finally:
        if conn is not None:
            conn.close()


def _cached_fresh_connections() -> dict[str, float] | None:
    """Last good station list. Does not open a database connection."""
    with _FRESH_LOCK:
        if _FRESH_CACHE is None:
            return None
        if time.monotonic() - _FRESH_CACHE[0] > _FRESH_CACHE_KEEP_S:
            return None
        return {key: row[0] for key, row in _FRESH_CACHE[1].items()}


def _fresh_code_live_connections(minutes: float = 15.0) -> dict[str, float]:
    return {key: row[0] for key, row in _fresh_code_live_readings(minutes).items()}


def _fresh_code_live_readings(minutes: float = 15.0) -> _StationReadings:
    """ZINGSA stations that delivered code TEC in the window.

    A station is connected when it has a fresh measurement, even if the single
    NTRIP slot has already moved on to the next site. A failed read keeps the
    last good count so the cards do not flip back to Unavailable.
    """
    global _FRESH_CACHE
    with _FRESH_LOCK:
        now = time.monotonic()
        if _FRESH_CACHE is not None and (now - _FRESH_CACHE[0]) < _FRESH_CACHE_TTL_S:
            return dict(_FRESH_CACHE[1])
    found = _query_fresh_code_live(minutes)
    with _FRESH_LOCK:
        if found:
            _FRESH_CACHE = (time.monotonic(), dict(found))
            return dict(found)
        if _FRESH_CACHE is not None and (time.monotonic() - _FRESH_CACHE[0]) < _FRESH_CACHE_KEEP_S:
            return dict(_FRESH_CACHE[1])
        return {}


_REFRESH_STARTED = False


def start_fresh_cors_refresh() -> None:
    """Keep the station count warm so the dashboard cards do not wait on a query."""
    global _REFRESH_STARTED
    with _FRESH_LOCK:
        if _REFRESH_STARTED:
            return
        _REFRESH_STARTED = True

    def _loop() -> None:
        while True:
            try:
                _fresh_code_live_connections()
            except Exception:
                log.exception("fresh CORS refresh failed")
            time.sleep(20)

    threading.Thread(target=_loop, daemon=True, name="zgiis-fresh-cors").start()


def _spider_zingsa_online_total() -> tuple[int, int] | None:
    """Spider Site Status online count for the 19 ZINGSA CORS sites.

    Same ground truth as the map. Surveyor General sites are excluded.
    """
    try:
        from zgiis.cors.stations import zingsa_cors_stations
        from zgiis.live.spider_site_status import (
            get_cached_spider_site_statuses,
            spider_status_enabled,
        )

        if not spider_status_enabled():
            return None
        payload = get_cached_spider_site_statuses(refresh=False)
        by_station = payload.get("by_station") or {}
        if not by_station or payload.get("error"):
            return None
        codes = {station.code.lower().rstrip("_") for station in zingsa_cors_stations()}
        online = sum(
            1
            for code in codes
            if (by_station.get(code) or {}).get("status") == "online"
        )
        # An all-offline cache after a failed Spider scrape must not paint 0/19
        # over a healthier TEC or archive reading.
        if online <= 0:
            return None
        return online, len(codes)
    except Exception:
        log.warning("Spider ZINGSA online count unavailable", exc_info=True)
        return None


@router.get("/connected")
async def cors_connected(_=Depends(require_api_key)):
    """Online ZINGSA count for the dashboard CORS Connected cards.

    Prefers Spider Site Status (same as the map). Fresh code-TEC samples only
    supply mean VTEC and a fallback count when Spider is unavailable.
    """
    start_fresh_cors_refresh()
    fresh = _cached_fresh_connections()
    # The TEC cache is filled by a background query. Hold briefly so the first
    # paint can still get mean VTEC without waiting on a cold database.
    if fresh is None:
        for _ in range(12):
            await asyncio.sleep(0.1)
            fresh = _cached_fresh_connections()
            if fresh is not None:
                break
    found = fresh or {}
    from zgiis.cors.stations import zingsa_cors_stations

    total = len(zingsa_cors_stations())
    spider = _spider_zingsa_online_total()
    if spider is not None:
        online, total = spider
    else:
        online = len(found)
    mean = round(sum(found.values()) / len(found), 2) if found else None
    return {
        "online": online,
        "offline": max(0, total - online),
        "total": total,
        "mean_vtec": mean,
    }


def _mark_fresh_connections(stations: list, fresh: dict[str, float]) -> list:
    """Count a site as connected when fresh code TEC arrived."""
    from dataclasses import replace

    from zgiis.cors.site_details import vendor_status_label

    merged = []
    for station in stations:
        code = station.code.lower().rstrip("_")
        value = fresh.get(code)
        if value is None:
            merged.append(station)
            continue
        source = getattr(station, "status_source", "") or ""
        if source == "spider" and station.status == "online":
            merged.append(replace(station, current_tec=round(value, 2)))
            continue
        merged.append(
            replace(
                station,
                status="online",
                status_source="ntrip",
                current_tec=round(value, 2),
                site_status_label=vendor_status_label("online", receiving=True),
            )
        )
    return merged


def _archive_freshness_hours() -> float:
    raw = os.getenv("LIVE_STATUS_ARCHIVE_HOURS", "1").strip()
    try:
        return max(0.05, float(raw))
    except ValueError:
        return 1.0


def _merge_live_station_statuses(stations: list, live_stations: list) -> list:
    """Overlay every live NTRIP state, not only the online state."""
    from dataclasses import replace

    from zgiis.cors.stations import normalize_station_status

    live_by_code = {s.code.lower().rstrip("_"): s for s in live_stations}
    merged = []
    for station in stations:
        live = live_by_code.get(station.code.lower().rstrip("_"))
        if live is None:
            merged.append(replace(station, status="offline", status_source="ntrip"))
        else:
            merged.append(
                replace(
                    station,
                    status=normalize_station_status(live.status),
                    status_source=live.status_source,
                )
            )
    return merged


def _merge_archived_live_statuses(stations: list) -> tuple[list, bool]:
    """Overlay recent live-collector snapshots from the shared status DB.

    This is the production path for Vercel: the always-on collector writes
    snapshots from a persistent process, while serverless functions only read.
    """
    from dataclasses import replace

    from backend.station_status_logger import get_db as get_status_db
    from zgiis.cors.site_details import enrich_station, vendor_status_label

    try:
        latest = get_status_db().latest_snapshots(hours=_archive_freshness_hours())
    except Exception:
        log.exception("Failed to read archived live station snapshots")
        return stations, False

    if not latest:
        return stations, False

    merged = []
    applied = False
    for station in stations:
        code = station.code.lower().rstrip("_")
        row = latest.get(code)
        if not row or row["status"] == "unknown":
            merged.append(station)
            continue
        status = row["status"]
        updated = str(row.get("time") or "").replace("T", " ").replace("+00:00", " UTC")[:22]
        s = replace(
            station,
            status=status,
            status_source="ntrip",
            last_update=updated,
            site_status_label=vendor_status_label(status),
        )
        merged.append(enrich_station(s))
        applied = True
    return merged, applied


def _archived_status_counts() -> tuple[int, int, int, int] | None:
    """Fast production health path: count recent collector snapshots only.

    Vercel serverless must not open live NTRIP sockets just to answer
    /cors/health. The persistent collector writes these snapshots to Supabase.
    """
    try:
        from backend.station_status_logger import get_db as get_status_db
        from zgiis.cors.stations import is_surveyor_general, zingsa_cors_stations

        latest = get_status_db().latest_snapshots(hours=_archive_freshness_hours())
    except Exception:
        log.exception("Failed to count archived station snapshots")
        return None

    if not latest:
        return None

    total = len(zingsa_cors_stations())
    online = sum(
        1
        for code, row in latest.items()
        if not is_surveyor_general(str(code)) and row.get("status") == "online"
    )
    # Legacy "degraded" snapshots count as offline (no MSM stream).
    offline_known = sum(
        1
        for code, row in latest.items()
        if not is_surveyor_general(str(code)) and row.get("status") in {"offline", "degraded"}
    )
    known = online + offline_known
    offline = offline_known + max(0, total - known)
    return online, 0, offline, total


def _stations_impl(*, refresh_ntrip: bool = False) -> list:
    from dataclasses import replace

    from backend.live_manager import status as live_status, get_db
    from zgiis.api.cors_client import fetch_station_health
    from zgiis.cors.site_details import enrich_station, enrich_station_from_probe
    from zgiis.cors.stations import derive_status_from_stream, stations_for_map, stations_for_map_live
    from zgiis.live.ntrip_status_cache import get_cached_ntrip_probe, probe_rows_by_station

    try:
        health = fetch_station_health(country="Zimbabwe") if refresh_ntrip else None
    except Exception:
        health = None

    # Registry coords only — never start from CORS catalog online/offline (false 9/25).
    from zgiis.cors.stations import ZIMBABWE_CORS_STATIONS

    stations = [
        replace(
            s,
            status="unknown",
            status_source="unknown",
            current_tec=0.0,
            catalog_status="",
            site_status_label="Awaiting Spider Site Status",
        )
        for s in ZIMBABWE_CORS_STATIONS
    ]
    if health is not None:
        try:
            catalog_rows = stations_for_map(health, require_live_telemetry=False)
            catalog_by = {s.code.lower().rstrip("_"): s for s in catalog_rows}
            stations = [
                replace(
                    s,
                    catalog_status=getattr(catalog_by.get(s.code.lower().rstrip("_")), "catalog_status", "")
                    or getattr(catalog_by.get(s.code.lower().rstrip("_")), "status", "")
                    or "",
                )
                for s in stations
            ]
        except Exception:
            log.exception("Failed to attach catalog_status metadata")

    live_streams: dict = {}
    pipeline_configured = False
    try:
        from backend.live_manager import pipeline_map_state

        pipeline_configured, live_streams = pipeline_map_state()
        if pipeline_configured:
            live = stations_for_map_live(live_streams)
            stations = _merge_live_station_statuses(stations, live)
            stations = _hold_non_spider_as_unknown(stations)
    except Exception:
        log.exception("Failed to merge live NTRIP station states")

    # Spider Site Status is ground truth for online/offline. Apply the cached
    # overlay first so a slow archive/Supabase read never stalls the map.
    stations = _merge_spider_site_statuses(stations, refresh=refresh_ntrip)
    # The fresh-TEC query opens Postgres. On a busy pool that connect waits
    # past the dashboard timeout, so the map never receives coordinates or
    # Spider colours. Normal page loads use the last good cache only.
    if refresh_ntrip:
        fresh_connections = _fresh_code_live_connections()
    else:
        start_fresh_cors_refresh()
        fresh_connections = _cached_fresh_connections() or {}
    if fresh_connections:
        stations = _mark_fresh_connections(stations, fresh_connections)
    spider_stations = stations
    spider_ready = _stations_are_spider_authoritative(stations)

    archive_applied = False
    # When Spider SBC is unreachable (Cloudflare 403 from cloud IPs), Supabase Postgres
    # collector snapshots are the only honest online/offline signal. Merge them on
    # normal page loads too — otherwise every card paints unknown / 0/25.
    # Archive reads can stall on a busy pooler; keep them off the path
    # when Spider is already authoritative. Serverless has no in-process NTRIP,
    # so normal page loads there still need the collector archive.
    if (
        (refresh_ntrip or _is_serverless_runtime())
        and not pipeline_configured
        and not spider_ready
        and not _stations_have_live_status(stations)
    ):
        stations, archive_applied = _merge_archived_live_statuses(stations)
        stations = _hold_non_spider_as_unknown(stations)
        # Re-apply the already-read Spider rows without a second DB read/login.
        # This preserves individual Spider sites even in a partial snapshot.
        spider_by_code = {
            s.code: s for s in spider_stations if getattr(s, "status_source", "") == "spider"
        }
        stations = [spider_by_code.get(s.code, s) for s in stations]
        spider_ready = _stations_are_spider_authoritative(stations)
        if archive_applied and _is_serverless_runtime() and refresh_ntrip:
            # Keep Spider status overlay, but still attach recent live VTEC from the
            # shared DB so TEC heat-map / station cards are not stuck on zeros.
            vtec_by_station = _safe_station_live_vtec(0.25, allow_db=True)
            vtec_by_station, sample_probe, sample_at = _supplement_live_ntrip_vtec(
                vtec_by_station,
                refresh=refresh_ntrip,
            )
            for code, mean_vtec in vtec_by_station.items():
                stations = [
                    replace(s, current_tec=round(mean_vtec, 2))
                    if s.code.lower().rstrip("_") == code
                    else s
                    for s in stations
                ]
            stations = _overlay_live_ntrip_telemetry(
                _merge_rover_clients(stations),
                sample_probe,
                probed_at=sample_at,
            )
            return stations

    # Fast path for normal page loads: Spider if ready, else archive/NTRIP rows.
    # Never open NTRIP sockets here — that is what made the dashboard feel stuck
    # on a long "login". Archive merge above is a short status-DB read only.
    if not refresh_ntrip:
        # Vercel has no in-memory NTRIP process. Read the collector's VTEC
        # from Supabase even when Spider and status snapshots are unavailable.
        vtec_by_station = _safe_station_live_vtec(
            0.25,
            allow_db=archive_applied or _is_serverless_runtime(),
        )
        try:
            from backend.live_manager import latest_vtec_by_station

            for code, vtec in latest_vtec_by_station().items():
                key = code.lower().rstrip("_")
                if vtec > 0 and key not in vtec_by_station:
                    vtec_by_station[key] = float(vtec)
        except Exception:
            pass
        merged = []
        for station in stations:
            code = station.code.lower()
            stream = live_streams.get(code) if live_streams else None
            if stream is None and live_streams:
                stream = live_streams.get(code.rstrip("_")) or live_streams.get(f"{code.rstrip('_')}_")
            s = enrich_station(station, stream=stream)
            vtec = vtec_by_station.get(code.rstrip("_"))
            if vtec is not None and vtec > 0:
                s = replace(s, current_tec=round(vtec, 2))
                s = enrich_station(s, stream=stream)
            merged.append(s)
        return _merge_rover_clients(merged)

    probe_payload = None
    probe_by: dict = {}
    probed_at = ""
    # Explicit refresh may hit TecDB / live NTRIP.
    vtec_by_station: dict[str, float] = _safe_station_live_vtec(0.25, allow_db=True)
    has_recent_vtec = bool(vtec_by_station)

    try:
        from backend.live_manager import latest_vtec_by_station

        for code, vtec in latest_vtec_by_station().items():
            key = code.lower().rstrip("_")
            if vtec > 0 and key not in vtec_by_station:
                vtec_by_station[key] = float(vtec)
    except Exception:
        pass

    sample_probe_by: dict[str, dict[str, Any]] = {}
    sample_probed_at = ""
    if _is_serverless_runtime() or not vtec_by_station:
        vtec_by_station, sample_probe_by, sample_probed_at = _supplement_live_ntrip_vtec(
            vtec_by_station,
            refresh=refresh_ntrip,
        )
        if sample_probe_by and not probe_by:
            probe_by = sample_probe_by
            if sample_probed_at:
                probed_at = sample_probed_at

    # Vercel functions must never replace persistent-collector snapshots with
    # their own short socket probe. Those one-shot probes often see an accepted
    # NTRIP connection but no MSM inside the small request window, which paints
    # every station offline even while the collector is receiving data.
    # Local/persistent runtimes retain the probe fallback for diagnostics.
    run_probe = not _is_serverless_runtime() and (
        (not pipeline_configured and not archive_applied)
        or (not vtec_by_station and not archive_applied)
    )
    if run_probe:
        try:
            from zgiis.live.ntrip_status_cache import ntrip_probe_enabled

            if ntrip_probe_enabled():
                probe_payload = get_cached_ntrip_probe(
                    refresh=refresh_ntrip,
                    listen_sec=6.0,
                    allow_blocking_refresh=refresh_ntrip,
                )
                if not probe_payload.get("error"):
                    probe_by = probe_rows_by_station(probe_payload)
                    for code, row in probe_by.items():
                        raw = row.get("mean_vtec_tecu")
                        if raw is None:
                            continue
                        sample = float(raw)
                        if sample > 0:
                            vtec_by_station[code.lower().rstrip("_")] = sample
        except Exception:
            probe_payload = None
            probe_by = {}

    probed_at = str(probe_payload.get("probed_at") or sample_probed_at or "") if probe_payload else (sample_probed_at or "")
    msm_online = [
        code
        for code, row in probe_by.items()
        if str(row.get("verdict", "")).lower() == "msm_streaming"
    ]
    if msm_online and (not pipeline_configured or not has_recent_vtec):
        try:
            from backend import live_manager

            threading.Thread(
                target=live_manager.ensure_ingest_for_stations,
                args=(msm_online,),
                daemon=True,
                name="zgiis-ensure-ingest",
            ).start()
        except Exception:
            log.exception("Failed to start live ingest for probed-online CORS stations")

    sourcetable_by_station: dict[str, dict] = {}
    if refresh_ntrip:
        try:
            from zgiis.live.ntrip_sourcetable_cache import get_cached_sourcetable_diagnostics

            mountpoints = _parse_mountpoints_for_sourcetable()
            if mountpoints:
                diag = get_cached_sourcetable_diagnostics(mountpoints, refresh=refresh_ntrip)
                sourcetable_by_station = diag.get("by_station") or {}
        except Exception:
            log.exception("Failed to fetch NTRIP caster sourcetable diagnostics")

    merged = []
    for station in stations:
        code = station.code.lower()
        stream = live_streams.get(code) if live_streams else None
        if stream is None and live_streams:
            # Mountpoint codes sometimes use a trailing underscore (e.g. gsu → GSU_).
            stream = live_streams.get(code.rstrip("_")) or live_streams.get(f"{code.rstrip('_')}_")
        s = enrich_station(station, stream=stream)
        if pipeline_configured:
            derived = derive_status_from_stream(stream)
            s = replace(s, status=derived, status_source="ntrip")
            # Re-apply vendor label after status derive so labels match online/offline.
            s = enrich_station(s, stream=stream)
        if code in probe_by or code.rstrip("_") in probe_by:
            row = probe_by.get(code) or probe_by.get(code.rstrip("_"))
            s = enrich_station_from_probe(s, row, probed_at=probed_at or None)
        vtec = vtec_by_station.get(code.rstrip("_"))
        if vtec is not None and vtec > 0:
            # VTEC is telemetry quality, not Spider site online/offline.
            s = replace(s, current_tec=round(vtec, 2))
            s = enrich_station(s, stream=stream)
        st_diag = sourcetable_by_station.get(code.rstrip("_"))
        if st_diag:
            s = replace(
                s,
                sourcetable_identifier=st_diag.get("identifier") or "",
                sourcetable_mismatch=bool(st_diag.get("mismatch")),
                sourcetable_note=st_diag.get("note") or "",
            )
        merged.append(s)
    merged = _merge_rover_clients(
        _merge_spider_site_statuses(merged, refresh=refresh_ntrip)
    )
    if sample_probe_by:
        merged = _overlay_live_ntrip_telemetry(
            merged,
            sample_probe_by,
            probed_at=sample_probed_at,
        )
    return merged


def _merge_spider_site_statuses(stations: list, *, refresh: bool = False) -> list:
    """Overlay Leica Spider Site Status (Status==3 ⇒ online) as map ground truth.

    Prefer cached Spider rows and refresh them in the background for normal
    reads. An explicit refresh may block for a live pull. If Spider is
    unreachable, keep live NTRIP statuses and blank only catalog rows —
    never invent catalog greens/reds.
    """
    from dataclasses import replace

    from zgiis.cors.site_details import vendor_status_label
    from zgiis.live.spider_site_status import (
        ensure_spider_site_statuses,
        get_cached_spider_site_statuses,
        spider_status_enabled,
    )

    if not spider_status_enabled() and (refresh or not _is_serverless_runtime()):
        return _hold_non_spider_as_unknown(stations)

    try:
        # Normal reads: never block on Spider SBC login (that is what made the
        # dashboard feel like it was "logging in"). Serve last-good cache and
        # refresh in the background. Explicit refresh_ntrip may wait briefly.
        serverless = _is_serverless_runtime()
        if refresh:
            payload = ensure_spider_site_statuses(
                max_age_sec=0.0,
                wait_sec=20.0 if serverless else 8.0,
                allow_stale_fallback=serverless,
            )
        else:
            payload = get_cached_spider_site_statuses(refresh=False)
    except Exception:
        log.exception("Failed to load Spider site status")
        return _hold_non_spider_as_unknown(stations)

    by_station = payload.get("by_station") or {}
    if not by_station:
        if payload.get("error"):
            log.warning("Spider site status unavailable: %s", payload.get("error"))
        # Spider down (often Cloudflare 403 from datacenter IPs). Keep NTRIP.
        return _hold_non_spider_as_unknown(stations)

    merged = []
    for station in stations:
        code = station.code.lower().rstrip("_")
        row = by_station.get(code)
        if row is None:
            merged.append(
                replace(
                    station,
                    status="unknown",
                    status_source="unknown",
                    site_status_label="Not listed on Spider Site Status",
                )
            )
            continue
        status = str(row.get("status") or "offline")
        last_update = str(row.get("last_update") or station.last_update or "")
        label = vendor_status_label(status, connected=status == "online", receiving=False)
        merged.append(
            replace(
                station,
                status=status,
                status_source="spider",
                last_update=last_update[:22] if last_update else station.last_update,
                site_status_label=label,
                site_server="Spider Site Status",
            )
        )
    return merged


def _merge_rover_clients(stations: list) -> list:
    """Overlay live rover (NTRIP client) counts when a Spider/caster feed exists."""
    from dataclasses import replace

    try:
        from zgiis.live.rover_clients import load_rover_clients
    except Exception:
        return stations

    try:
        snap = load_rover_clients()
    except Exception:
        log.exception("Failed to load rover client snapshot")
        return stations

    if not snap.available:
        return stations

    by_code = {s.code.lower().rstrip("_"): s for s in snap.stations}
    merged = []
    for station in stations:
        row = by_code.get(station.code.lower().rstrip("_"))
        if row is None:
            merged.append(station)
            continue
        merged.append(
            replace(
                station,
                connected_rovers=int(row.connected_rovers),
                rover_peak_24h=row.peak_24h,
                rover_share_pct=row.share_pct,
                rover_rank=row.rank,
            )
        )
    return merged


def _parse_mountpoints_for_sourcetable() -> dict[str, str]:
    try:
        from zgiis.live.mountpoints import parse_mountpoints

        return parse_mountpoints()
    except Exception:
        return {}


def _stations(*, refresh_ntrip: bool = False) -> list:
    now = time.monotonic()
    cached = _stations_cache.get("rows")
    cache_key = f"ntrip:{refresh_ntrip}"
    ttl = _STATIONS_CACHE_TTL_SEC
    try:
        from backend.live_manager import pipeline_map_state

        configured, streams = pipeline_map_state()
        if configured or streams:
            ttl = _STATIONS_LIVE_CACHE_TTL_SEC
    except Exception:
        pass
    if (
        cached is not None
        and (now - float(_stations_cache["ts"])) < ttl
        and _stations_cache.get("key") == cache_key
        and _stations_have_live_status(cached)  # type: ignore[arg-type]
    ):
        return cached  # type: ignore[return-value]
    rows = _stations_impl(refresh_ntrip=refresh_ntrip)
    # Never remember a catalog/unknown snapshot — that re-served false 9/25.
    if _stations_have_live_status(rows):
        _stations_cache["rows"] = rows
        _stations_cache["ts"] = now
        _stations_cache["key"] = cache_key
    else:
        clear_stations_cache()
    return rows


def clear_stations_cache() -> None:
    """Drop the in-process stations TTL cache (used after status-model changes)."""
    _stations_cache["rows"] = None
    _stations_cache["ts"] = 0.0
    _stations_cache["key"] = None


def _station_out(s) -> StationOut:
    current_tec = getattr(s, "current_tec", None)
    if current_tec is not None:
        try:
            current_tec = float(current_tec)
        except (TypeError, ValueError):
            current_tec = None
        else:
            if not math.isfinite(current_tec) or current_tec <= 0:
                current_tec = None

    return StationOut(
        code=s.code,
        name=s.name,
        lat=s.lat,
        lon=s.lon,
        status=s.status,
        status_source=getattr(s, "status_source", "unknown"),
        constellations=list(s.constellations) if s.constellations else [],
        current_tec=current_tec,
        height_m=getattr(s, "height_m", None),
        mountpoint=getattr(s, "mountpoint", None) or None,
        marker_name=getattr(s, "marker_name", None) or None,
        marker_number=getattr(s, "marker_number", None) or None,
        rtcm_id=getattr(s, "rtcm_id", None) or None,
        site_server=getattr(s, "site_server", None) or None,
        last_update=getattr(s, "last_update", None) or None,
        site_status_label=getattr(s, "site_status_label", None) or None,
        catalog_status=getattr(s, "catalog_status", None) or None,
        ntrip_verdict=getattr(s, "ntrip_verdict", None) or None,
        ntrip_probed_at=getattr(s, "ntrip_probed_at", None) or None,
        sourcetable_identifier=getattr(s, "sourcetable_identifier", None) or None,
        sourcetable_mismatch=bool(getattr(s, "sourcetable_mismatch", False)),
        sourcetable_note=getattr(s, "sourcetable_note", None) or None,
        connected_rovers=getattr(s, "connected_rovers", None),
        rover_peak_24h=getattr(s, "rover_peak_24h", None),
        rover_share_pct=getattr(s, "rover_share_pct", None),
        rover_rank=getattr(s, "rover_rank", None),
    )


@router.get("/stations", response_model=list[StationOut])
def stations(
    refresh_ntrip: bool = Query(False),
    _=Depends(require_api_key),
):
    _schedule_station_status_poll(source="cors_stations")
    if refresh_ntrip:
        clear_stations_cache()
    return [_station_out(s) for s in _stations(refresh_ntrip=refresh_ntrip)]


@router.get("/rover-clients", response_model=RoverClientsOut)
def rover_clients(
    refresh: bool = Query(False),
    _=Depends(require_api_key),
):
    """Live NTRIP rover / client counts per CORS (Spider Business Center feed)."""
    from zgiis.live.rover_clients import load_rover_clients
    from zgiis.live.spider_rover_clients import fetch_spider_rover_snapshot

    live = fetch_spider_rover_snapshot()
    if live is not None:
        return RoverClientsOut(**live.to_dict())
    snap = load_rover_clients(force_refresh=refresh)
    return RoverClientsOut(**snap.to_dict())


@router.get("/stations/{code}", response_model=StationOut)
async def station_detail(code: str, _=Depends(require_api_key)):
    clear_stations_cache()
    match = next((s for s in _stations() if s.code == code.lower()), None)
    if not match:
        raise HTTPException(status_code=404, detail=f"Station '{code}' not found")
    return _station_out(match)


@router.get("/health", response_model=CorsHealthOut)
async def health(_=Depends(require_api_key)):
    _schedule_station_status_poll(source="cors_health")
    archived = _archived_status_counts()
    if archived is not None:
        online, _degraded, offline, total = archived
        return CorsHealthOut(online=online, degraded=0, offline=offline, total=total)
    all_s = _stations()
    online = sum(1 for s in all_s if s.status == "online")
    offline = sum(1 for s in all_s if s.status != "online")
    return CorsHealthOut(online=online, degraded=0, offline=offline, total=len(all_s))


@router.get("/status/log", response_model=StationStatusLogStatus)
async def status_log(_=Depends(require_api_key)):
    return StationStatusLogStatus(**station_log_status())


@router.get("/status/events", response_model=list[StationStatusEventOut])
async def status_events(
    hours: float = 168.0,
    station: str | None = None,
    event_type: str | None = None,
    limit: int = 500,
    _=Depends(require_api_key),
):
    from backend.station_status_logger import get_db

    df = get_db().query_events(
        hours=hours,
        station_code=station,
        event_type=event_type,
        limit=limit,
    )
    if df.empty:
        return []
    rows: list[StationStatusEventOut] = []
    for _, r in df.iterrows():
        t = r["time"]
        rows.append(
            StationStatusEventOut(
                time=t.isoformat() if hasattr(t, "isoformat") else str(t),
                station_code=r.get("station_code") if _is_present(r.get("station_code")) else None,
                status=str(r["status"]),
                previous_status=(
                    str(r["previous_status"])
                    if _is_present(r.get("previous_status")) else None
                ),
                event_type=str(r["event_type"]),
                online_count=_int_or_none(r.get("online_count")),
                degraded_count=_int_or_none(r.get("degraded_count")),
                offline_count=_int_or_none(r.get("offline_count")),
                unknown_count=_int_or_none(r.get("unknown_count")),
                api_reachable=bool(r.get("api_reachable")),
                message=str(r["message"]) if _is_present(r.get("message")) else None,
                source=str(r["source"]) if _is_present(r.get("source")) else None,
            )
        )
    return rows


@router.post("/status/snapshots")
async def ingest_status_snapshots(
    payload: dict = Body(...),
    _=Depends(require_api_key),
):
    from datetime import datetime, timezone

    from backend.station_status_logger import get_db as get_status_db
    from zgiis.db.station_status_db import VALID_STATUSES

    rows_in = payload.get("snapshots") if isinstance(payload, dict) else None
    if not isinstance(rows_in, list):
        raise HTTPException(status_code=400, detail="snapshots must be a list")

    now = datetime.now(tz=timezone.utc).replace(microsecond=0).isoformat()
    rows = []
    for item in rows_in[:100]:
        if not isinstance(item, dict):
            continue
        code = str(item.get("station_code") or item.get("code") or "").lower().rstrip("_")
        status = str(item.get("status") or "").lower()
        if not code or status not in VALID_STATUSES:
            continue
        rows.append(
            {
                "time": str(item.get("time") or now),
                "station_code": code,
                "status": status,
                "api_reachable": bool(item.get("api_reachable", True)),
                "source": str(item.get("source") or "status_snapshot_push"),
            }
        )

    inserted = get_status_db().insert_snapshots(rows)
    return {"inserted": inserted}


@router.get("/status/uptime", response_model=list[StationUptimeRow])
async def status_uptime(
    hours: float = 168.0,
    station: str | None = Query(None, description="Optional station code filter"),
    _=Depends(require_api_key),
):
    from backend.station_status_logger import get_db

    return [
        StationUptimeRow(**row)
        for row in get_db().uptime_summary(hours=hours, station_code=station)
    ]


@router.get("/status/timeline", response_model=list[StationUptimeTimelinePoint])
async def status_timeline(
    hours: float = 168.0,
    station: str | None = Query(None, description="Station code; omit for whole network"),
    bucket_minutes: int | None = Query(
        None, ge=1, le=10080, description="Aggregation bucket; defaults by window size"
    ),
    _=Depends(require_api_key),
):
    from backend.station_status_logger import get_db

    rows = get_db().uptime_timeline(
        hours=hours, station_code=station, bucket_minutes=bucket_minutes
    )
    return [StationUptimeTimelinePoint(**row) for row in rows]


@router.get("/status/activity", response_model=StationActivityBoard)
async def status_activity(
    hours: float = 24.0,
    station: str | None = Query(None, description="Station code; omit for every site"),
    bucket_minutes: int | None = Query(None, ge=1, le=1440),
    _=Depends(require_api_key),
):
    """Per-station receive/connecting strips, in the same shape as Spider Site Status."""
    from backend.station_status_logger import get_db
    from zgiis.live.spider_site_status import get_cached_spider_site_statuses, spider_status_enabled

    live_by_code: dict[str, str] = {}
    try:
        if spider_status_enabled():
            payload_spider = get_cached_spider_site_statuses(refresh=False)
            for code, row in (payload_spider.get("by_station") or {}).items():
                key = str(code or "").lower().rstrip("_")
                status = str((row or {}).get("status") or "").lower()
                if key and status in {"online", "offline", "unknown"}:
                    live_by_code[key] = status
    except Exception as exc:
        log.warning("activity live Spider tip skipped: %s", exc)

    payload = await asyncio.to_thread(
        get_db().uptime_activity,
        hours=hours,
        station_code=station,
        bucket_minutes=bucket_minutes,
        live_by_code=live_by_code,
    )
    return StationActivityBoard(**payload)


@router.get("/status/analysis", response_model=StationUptimeAnalysis)
async def status_analysis(
    hours: float = 168.0,
    station: str | None = Query(None, description="Station code; omit for whole network"),
    bucket_minutes: int | None = Query(
        None, ge=1, le=10080, description="Aggregation bucket; defaults by window size"
    ),
    _=Depends(require_api_key),
):
    """Network / per-station uptime metrics + bucketed timeline for 1d–1y analysis."""
    from backend.station_status_logger import get_db
    import asyncio

    # The archive implementation uses pandas and synchronous DB calls. Keep it
    # off the ASGI event loop so a slow/locked archive cannot stall the map and
    # other live dashboard endpoints.
    payload = await asyncio.to_thread(
        get_db().uptime_analysis,
        hours=hours,
        station_code=station,
        bucket_minutes=bucket_minutes,
    )
    return StationUptimeAnalysis(**payload)


def _int_or_none(value: object) -> int | None:
    try:
        if value is None or (isinstance(value, float) and math.isnan(value)):
            return None
        return int(value)
    except (TypeError, ValueError):
        return None


def _is_present(value: object) -> bool:
    if value is None:
        return False
    if isinstance(value, float) and math.isnan(value):
        return False
    return True
