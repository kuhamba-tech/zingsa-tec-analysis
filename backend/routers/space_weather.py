from __future__ import annotations

import asyncio
import hmac
import logging
import threading
import os
import time
from concurrent.futures import Future, ThreadPoolExecutor, TimeoutError as FuturesTimeout
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from pydantic import BaseModel, Field

from backend.deps import require_api_key, require_broadcast_admin
from backend.schemas import (
    AlertIntelligenceOut,
    CorrelationPair,
    EarlyWarningAlertOut,
    EarlyWarningSnapshotOut,
    EarlyWarningSummaryOut,
    EkfAlertOut,
    EkfPointOut,
    EkfSeriesOut,
    EkfStatusOut,
    EquatorialElectricFieldResponse,
    HeliosphericMonitorResponse,
    StormAlertStatus,
    FlareFrequenciesResponse,
    FlareMonthResponse,
    StormDaysResponse,
    SolarActivityFull,
    SolarCycleIndicesResponse,
    SolarBriefOutlookDay,
    SolarBriefResponse,
    SolarDiskResponse,
    SolarWindDetail,
    SpaceWeatherCorrelationResponse,
    SpaceWeatherCurrent,
    SpaceWeatherHistoryResponse,
    SpaceWeatherHistoryRow,
    SpaceWeatherLogStatus,
    SpaceWeatherReportResponse,
    SpaceWeatherTimelines,
    TimelinePoint,
)
from backend.space_weather_logger import log_snapshot, status as log_status
from backend.timeline_builder import build_timelines, limit_timelines

router = APIRouter(prefix="/space-weather", tags=["space-weather"])
log = logging.getLogger(__name__)


@router.get('/geomagnetic-indices')
def geomagnetic_indices(hours: int = 24, start: str | None = None, end: str | None = None, _=Depends(require_api_key)):
    from zgiis.space_weather.kyoto_asysym import fetch
    try:
        return fetch(hours,start,end)
    except ValueError as exc:
        raise HTTPException(400,str(exc)) from exc
    except Exception as exc:
        raise HTTPException(503,'Kyoto observations unavailable; no substitute data were generated') from exc


@router.get('/geomagnetic-vtec')
def geomagnetic_vtec(start: str, end: str, region: str = 'all', station: str = '', _=Depends(require_api_key)):
    from zgiis.space_weather.kyoto_asysym import utc, iso
    from zgiis.processing.tec_climatology import read_bins
    from zgiis.processing.north_south_tec_research import zimbabwe_lat_band
    from zgiis.cors.stations import ZIMBABWE_CORS_STATIONS
    from backend.routers.live import _db
    from datetime import timedelta, datetime, timezone
    try:
        left,right=utc(start),utc(end)
        if right<=left or right-left>timedelta(days=7):
            raise ValueError('Choose up to seven days per request')
        if region not in ('all','northern','central','southern'):
            raise ValueError('Unknown region')
        catalog=[{'code':s.code.lower().rstrip('_'),'region':zimbabwe_lat_band(s.lat)} for s in ZIMBABWE_CORS_STATIONS]
        allowed=[s['code'] for s in catalog if (region=='all' or region==s['region']) and (not station or s['code']==station)]
        frame=read_bins(_db(),left,min(right,datetime.now(timezone.utc)),1)
        frame=frame[frame.station.isin(allowed)]
        points=[{'time':iso(datetime.fromtimestamp(float(bucket),timezone.utc)), 'vtec':float(g.vtec.mean()), 'stations':int(g.station.nunique()), 'observations':int(g.observations.sum())} for bucket,g in frame.groupby('bucket')]
        return {'points':points,'catalog':catalog}
    except ValueError as exc:
        raise HTTPException(400,str(exc)) from exc

# These handlers use synchronous database/network libraries. Keep them as
# normal def functions so FastAPI runs them off the ASGI event loop.

# Reuse one database read across simultaneous dashboard requests. A per-request
# executor context waits for its query even after Future.result has timed out.
_mean_vtec_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="dashboard-vtec")
_mean_vtec_lock = threading.Lock()
_mean_vtec_future: Future | None = None


def _read_mean_vtec() -> tuple[float, float | None]:
    # Keep the new upstream station/snapshot fallbacks inside the bounded
    # worker, so an unavailable database cannot delay the metric cards.
    try:
        from backend.routers.cors_network import _safe_station_live_vtec

        vals = [
            float(v) for v in _safe_station_live_vtec(0.25, allow_db=True).values()
            if v is not None and float(v) > 1.0
        ]
        if vals:
            return time.monotonic(), round(sum(vals) / len(vals), 2)
    except Exception:
        pass
    try:
        from backend.space_weather_logger import get_db as get_sw_db

        latest = get_sw_db().latest_snapshot()
        raw = latest.get("mean_vtec") if latest is not None and hasattr(latest, "get") else None
        if raw is not None and float(raw) > 1.0:
            return time.monotonic(), round(float(raw), 2)
    except Exception:
        pass
    value = None
    db = None
    try:
        from zgiis.db.timescale import TecDB

        db = TecDB()
        series = db.mean_vtec_timeseries(hours=2.0, resample="15min")
        if series is not None and not series.empty:
            value = float(series.iloc[-1])
    except Exception:
        pass
    finally:
        if db is not None:
            try:
                db.close()
            except Exception:
                pass
    return time.monotonic(), value


def _bounded_mean_vtec() -> float | None:
    global _mean_vtec_future
    with _mean_vtec_lock:
        pending = _mean_vtec_future
        if pending is None or (pending.done() and time.monotonic() - pending.result()[0] >= 30):
            pending = _mean_vtec_pool.submit(_read_mean_vtec)
            _mean_vtec_future = pending
    try:
        return pending.result(timeout=0.35)[1]
    except FuturesTimeout:
        return None


def _sw() -> dict:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from zgiis.space_weather.fetch_indices import get_space_weather

    # Page-load reads must stay quick. The CORS_Program enrichment endpoints can
    # time out independently, so use direct NOAA/local sources here and let the
    # dedicated station endpoints handle CORS/NTRIP status.
    try:
        sw = get_space_weather(use_third_party=False, fetch_ionosphere=False)
    except Exception:
        log.exception("get_space_weather failed")
        sw = None
    if not isinstance(sw, dict):
        sw = {
            "mode": "unavailable",
            "kp": None,
            "dst": None,
            "f107": None,
            "gnss_risk": None,
            "gnss_risk_color": "#94a3b8",
            "stations_online": None,
            "stations_total": 19,
            "updated_utc": None,
        }
    s4, delta_tec, ionosphere_status, ionosphere_note = _cached_s4()
    if s4 is not None:
        sw["s4"] = round(s4, 2)
        sw["ionosphere_data_status"] = ionosphere_status
        sw["ionosphere_data_note"] = ionosphere_note
    return sw


def _cached_s4() -> tuple[float | None, float, str, str]:
    """Non-blocking cached S4 (observed-archive only) — never calls the
    CORS_Program ionosphere endpoint synchronously on a page load."""
    try:
        from zgiis.space_weather.fetch_indices import derive_s4_from_iono
        from zgiis.space_weather.ionosphere_status_cache import get_cached_ionosphere_status

        iono = get_cached_ionosphere_status(station="HARA")
        return derive_s4_from_iono(iono)
    except Exception:
        return None, 0.0, "unavailable", "No observed ionosphere record available."


def _archived_online_total() -> tuple[int, int] | None:
    """Supabase collector snapshots — honest when Spider SBC is blocked."""
    try:
        from backend.routers.cors_network import _archived_status_counts

        archived = _archived_status_counts()
        if archived is not None:
            online, _, _offline, total = archived
            return int(online), int(total)
    except Exception:
        pass
    try:
        from backend.station_status_logger import get_db as get_status_db
        from zgiis.cors.stations import is_surveyor_general, zingsa_cors_stations

        latest = get_status_db().latest_snapshots(hours=1.0)
        if latest:
            online = sum(
                1
                for code, row in latest.items()
                if not is_surveyor_general(str(code)) and row.get("status") == "online"
            )
            return online, len(zingsa_cors_stations())
    except Exception:
        pass
    return None


def _ntrip_stream_counts() -> tuple[int | None, int | None]:
    """Station counts for the CORS Connected card (never block on SBC login).

    Prefer live Spider when it reports any online sites. A cached Spider map of
    all-offline (common after Cloudflare 403 from cloud IPs) must not paint
    0/25 over a healthier NTRIP archive snapshot.
    """
    # Serverless instances must use the same fresh collector snapshot as the
    # station map. An idle pipeline or old aggregate is not station evidence.
    serverless = any(os.getenv(key) for key in ("VERCEL", "VERCEL_ENV", "VERCEL_URL", "AWS_LAMBDA_FUNCTION_NAME"))
    if serverless:
        from zgiis.live.spider_site_status import get_cached_spider_site_statuses
        from zgiis.cors.stations import zingsa_cors_stations
        payload = get_cached_spider_site_statuses(refresh=False)
        rows = payload.get("by_station") or {}
        codes = {s.code.lower().rstrip("_") for s in zingsa_cors_stations()}
        if payload.get("error") or not all(rows.get(code, {}).get("status") in {"online", "offline"} for code in codes):
            return None, None
        return sum(rows[code]["status"] == "online" for code in codes), len(codes)
    spider_counts: tuple[int, int] | None = None
    try:
        from zgiis.live.spider_site_status import get_cached_spider_site_statuses, spider_status_enabled

        if spider_status_enabled():
            # Stale-while-revalidate only — /current must not wait on Spider login.
            payload = get_cached_spider_site_statuses(refresh=False)
            by_station = payload.get("by_station") or {}
            if by_station:
                from zgiis.cors.stations import zingsa_cors_stations
                zingsa = {s.code.lower().rstrip("_") for s in zingsa_cors_stations()}
                online = sum(
                    1
                    for code, row in by_station.items()
                    if str(code).lower().rstrip("_") in zingsa and row.get("status") == "online"
                )
                spider_counts = (online, len(zingsa))
                if not payload.get("error"):
                    return spider_counts
    except Exception:
        pass

    archived = _archived_online_total()

    # Local page loads must never wait on a hosted database connection. The
    # collector cache is process-local and explicitly non-blocking.
    if not os.getenv("VERCEL"):
        try:
            from zgiis.live.ntrip_status_cache import get_cached_ntrip_probe

            probe = get_cached_ntrip_probe(refresh=False, listen_sec=4.0, allow_blocking_refresh=False)
            if not probe.get("error"):
                rows = probe.get("stations") or []
                if rows:
                    online = sum(
                        1 for row in rows if str(row.get("verdict") or "").lower() == "msm_streaming"
                    )
                    probe_total = len(rows) or 24
                    if archived is not None:
                        archived_online, archived_total = archived
                        # A stale/partial direct probe (e.g. 1/2) must not overwrite a healthy
                        # collector archive (e.g. 14/25). Prefer the archived count while the probe
                        # is clearly incomplete or far smaller than the network footprint.
                        if probe_total < max(4, int(archived_total * 0.6)) and archived_online > 0:
                            return archived_online, archived_total
                    if online > 0 or spider_counts is None:
                        return online, probe_total
        except Exception:
            pass

    if archived is not None:
        online, total = archived
        # Archive wins over a Spider all-offline cache.
        if online > 0 or spider_counts is None:
            return online, total

    if spider_counts is not None:
        return spider_counts

    try:
        from zgiis.live.ntrip_status_cache import get_cached_ntrip_probe

        probe = get_cached_ntrip_probe(refresh=False, listen_sec=4.0, allow_blocking_refresh=False)
        if probe.get("error"):
            return None, None
        rows = probe.get("stations") or []
        if not rows:
            return None, None
        online = sum(
            1 for row in rows if str(row.get("verdict") or "").lower() == "msm_streaming"
        )
        return online, len(rows) or 24
    except Exception:
        return None, None


def _logged_mean_vtec() -> float | None:
    """Read the last non-null mean_vtec from Supabase Postgres."""
    try:
        import math

        from zgiis.db.config import database_dsn, get_conn, transaction

        dsn = database_dsn()
        if not dsn:
            return None
        # Hard cap so a slow query cannot stall /space-weather/current.
        # The shared pool already paid for the socket. SET LOCAL only applies
        # inside a transaction, and that transaction is closed before return.
        with get_conn(dsn) as conn:
            with transaction(conn):
                cur = conn.cursor()
                cur.execute("SET LOCAL statement_timeout = '1200ms'")
                cur.execute(
                    """
                    SELECT mean_vtec
                    FROM space_weather_log
                    WHERE mean_vtec IS NOT NULL AND mean_vtec > 1
                    ORDER BY time DESC
                    LIMIT 1
                    """
                )
                row = cur.fetchone()
        if not row or row[0] is None:
            return None
        value = float(row[0])
        if math.isnan(value) or value <= 1.0:
            return None
        return round(value, 2)
    except Exception:
        return None


# Fresh responses are reused. A slightly older snapshot is returned at once
# while one background build runs, so a page load does not start three builds.
_CURRENT_FRESH_S = 8.0
_CURRENT_STALE_S = 45.0
_CURRENT_CACHE_TTL_S = _CURRENT_FRESH_S
_CURRENT_CACHE: dict[str, object] = {"ts": 0.0, "payload": None}
_CURRENT_CACHE_LOCK = threading.Lock()
_current_inflight: asyncio.Task[SpaceWeatherCurrent] | None = None

_TIMELINES_CACHE_TTL_S = 60.0
_TIMELINES_CACHE: dict[str, object] = {}
_TIMELINES_CACHE_LOCK = threading.Lock()


def _resolved_gnss_risk(sw: dict) -> tuple[str | None, str | None]:
    """Use a real Low/Moderate/High/Critical label. Kp fills a missing or placeholder label."""
    known = {
        "low": "Low",
        "moderate": "Moderate",
        "high": "High",
        "critical": "Critical",
        "severe": "Critical",
    }
    raw = sw.get("gnss_risk")
    label = known.get(str(raw).strip().lower()) if isinstance(raw, str) else None
    if label is None:
        try:
            kp = float(sw["kp"]) if sw.get("kp") is not None else None
        except (TypeError, ValueError):
            kp = None
        if kp is None:
            return None, None
        try:
            s4 = float(sw["s4"]) if sw.get("s4") is not None else 0.0
        except (TypeError, ValueError):
            s4 = 0.0
        from zgiis.space_weather.fetch_indices import _gnss_impact_label

        label = _gnss_impact_label(kp, s4, 0.0)
    from zgiis.space_weather.fetch_indices import _GNSS_RISK_COLORS

    return label, _GNSS_RISK_COLORS.get(label, "#00ff88")


def _build_current_payload() -> SpaceWeatherCurrent:
    """Dashboard snapshot — keep this path free of Spider login stalls."""
    sw = dict(_sw())
    try:
        from backend.routers.cors_network import (
            _fresh_code_live_connections,
            _spider_zingsa_online_total,
        )
        from zgiis.cors.stations import zingsa_cors_stations

        # Spider Site Status is the CORS Connected card ground truth (same as the map).
        # Fresh code-TEC samples only fill mean VTEC and never shrink a Spider count.
        spider = _spider_zingsa_online_total()
        if spider is not None:
            online, total = spider
            sw["stations_online"] = online
            sw["stations_total"] = total
        fresh = _fresh_code_live_connections()
        if fresh:
            # Equal-weight station mean — same Zimbabwe VTEC definition as Space Weather News.
            sw["mean_vtec"] = round(sum(fresh.values()) / len(fresh), 2)
            sw["vtec_tecu"] = sw["mean_vtec"]
            if sw.get("stations_online") is None:
                sw["stations_online"] = len(fresh)
                sw["stations_total"] = len(zingsa_cors_stations())
    except Exception:
        log.exception("fresh CORS connection count failed")
    if sw.get("stations_online") is None:
        try:
            ntrip_online, ntrip_total = _ntrip_stream_counts()
            if ntrip_online is not None and ntrip_total:
                sw["stations_online"] = ntrip_online
                sw["stations_total"] = ntrip_total
            else:
                sw["stations_online"] = None
        except Exception:
            sw["stations_online"] = None
            log.exception("station count overlay failed on /space-weather/current")
    # Prefer in-memory collector samples; fall back to recent station VTEC so the
    # Zimbabwe Ionosphere card is not stuck on Unavailable when Spider is down.
    if sw.get("mean_vtec") is None and sw.get("vtec_tecu") is None:
        try:
            from backend.live_manager import latest_vtec_by_station

            vals = [
                float(v)
                for v in latest_vtec_by_station().values()
                if v is not None and float(v) > 1.0
            ]
            if vals:
                sw["mean_vtec"] = round(sum(vals) / len(vals), 2)
        except Exception:
            pass
    if sw.get("mean_vtec") is None and sw.get("vtec_tecu") is None:
        try:
            from backend.live_manager import get_db

            fast = get_db().network_mean_vtec(minutes=5)
            if fast is not None and float(fast) > 1.0:
                sw["mean_vtec"] = round(float(fast), 2)
        except Exception:
            pass
    if sw.get("mean_vtec") is None and sw.get("vtec_tecu") is None:
        try:
            from backend.routers.cors_network import _safe_station_live_vtec

            # The API process does not hold the NTRIP pipeline, so the card
            # must read the same code-live station samples as the TEC map.
            # A logged snapshot is only the fallback below: it was freezing
            # the card on one old number.
            vals = [
                float(v)
                for v in _safe_station_live_vtec(0.25, allow_db=True).values()
                if v is not None and float(v) > 1.0
            ]
            if vals:
                sw["mean_vtec"] = round(sum(vals) / len(vals), 2)
        except Exception:
            pass
    # Vercel serverless has no in-process NTRIP decode — use last logged snapshot.
    # Prefer a row that actually has VTEC so empty "dashboard" polls do not hide
    # a healthier logged / scheduler snapshot.
    if sw.get("mean_vtec") is None and sw.get("vtec_tecu") is None:
        # Prefer the logged Supabase snapshot.
        try:
            from backend.space_weather_logger import get_db as get_sw_db

            db = get_sw_db()
            latest = None
            if hasattr(db, "latest_snapshot_with_vtec"):
                latest = db.latest_snapshot_with_vtec()
            if latest is None:
                latest = db.latest_snapshot()
            if latest is not None:
                raw = latest.get("mean_vtec") if isinstance(latest, dict) else None
                if raw is None and hasattr(latest, "get"):
                    raw = latest.get("mean_vtec")
                if raw is not None and float(raw) > 1.0:
                    sw["mean_vtec"] = round(float(raw), 2)
        except Exception:
            pass
    if sw.get("mean_vtec") is None and sw.get("vtec_tecu") is None:
        logged_vtec = _logged_mean_vtec()
        if logged_vtec is not None:
            sw["mean_vtec"] = logged_vtec
    # A saved snapshot already filled mean_vtec above. The card on this page
    # must show the stations streaming now, not that older number.
    if sw.get("mean_vtec") is None:
        try:
            from zgiis.cors.stations import is_surveyor_general
            from zgiis.db.timescale import TecDB

            live_db = TecDB()
            try:
                by_station = live_db.live_station_mean_vtec(seconds=15 * 60)
            finally:
                live_db.close()
            vals = [
                float(value)
                for code, value in by_station.items()
                if not is_surveyor_general(code) and value is not None and float(value) > 1.0
            ]
            if vals:
                sw["mean_vtec"] = round(sum(vals) / len(vals), 2)
                sw["vtec_tecu"] = sw["mean_vtec"]
        except Exception:
            log.exception("live station TEC mean failed")
    risk_label, risk_color = _resolved_gnss_risk(sw)
    sw["gnss_risk"] = risk_label
    sw["gnss_risk_color"] = risk_color
    threading.Thread(
        target=log_snapshot,
        kwargs={"source": "dashboard", "force": False, "snapshot": sw},
        daemon=True,
        name="sw-log-snapshot",
    ).start()
    mean_vtec = sw.get("mean_vtec")
    if mean_vtec is None:
        mean_vtec = sw.get("vtec_tecu")
    return SpaceWeatherCurrent(
        kp=sw.get("kp"),
        kp_condition=sw.get("kp_condition"),
        kp_color=sw.get("kp_color"),
        dst=sw.get("dst"),
        f107=sw.get("f107"),
        s4=sw.get("s4"),
        ap=sw.get("ap"),
        gnss_risk=risk_label,
        gnss_risk_color=risk_color,
        stations_online=sw.get("stations_online"),
        stations_total=sw.get("stations_total"),
        plasma_speed=sw.get("solar_wind_speed") or sw.get("plasma_speed"),
        mean_vtec=mean_vtec,
        updated_utc=sw.get("updated_utc") or sw.get("timestamp"),
    )


def _current_snapshot(now: float) -> tuple[SpaceWeatherCurrent | None, float]:
    with _CURRENT_CACHE_LOCK:
        cached = _CURRENT_CACHE.get("payload")
        ts = float(_CURRENT_CACHE.get("ts") or 0.0)
    if isinstance(cached, SpaceWeatherCurrent):
        return cached, now - ts
    return None, 1e9


def _store_current(payload: SpaceWeatherCurrent) -> None:
    """Keep the last snapshot that actually carries indices."""
    with _CURRENT_CACHE_LOCK:
        previous = _CURRENT_CACHE.get("payload")
        if (
            isinstance(previous, SpaceWeatherCurrent)
            and previous.updated_utc
            and not payload.updated_utc
            and payload.kp is None
            and payload.dst is None
        ):
            return
        _CURRENT_CACHE["payload"] = payload
        _CURRENT_CACHE["ts"] = time.monotonic()


async def _refresh_current_payload() -> SpaceWeatherCurrent:
    cached, _age = _current_snapshot(time.monotonic())
    try:
        payload = await asyncio.wait_for(asyncio.to_thread(_build_current_payload), timeout=3.5)
    except (asyncio.TimeoutError, Exception):
        log.warning("/space-weather/current build timed out or failed; using cached fallback", exc_info=True)
        payload = cached or SpaceWeatherCurrent(
            kp_condition="Unavailable",
            kp_color="#94a3b8",
            gnss_risk=None,
            gnss_risk_color="#94a3b8",
            stations_online=None,
            stations_total=None,
            mean_vtec=None,
            updated_utc=None,
        )
    _store_current(payload)
    stored, _age = _current_snapshot(time.monotonic())
    return stored or payload


def _start_current_refresh() -> asyncio.Task[SpaceWeatherCurrent]:
    global _current_inflight

    def _clear(done: asyncio.Task[SpaceWeatherCurrent]) -> None:
        global _current_inflight
        if _current_inflight is done:
            _current_inflight = None

    with _CURRENT_CACHE_LOCK:
        if _current_inflight is not None and not _current_inflight.done():
            return _current_inflight
        task = asyncio.create_task(_refresh_current_payload())
        _current_inflight = task
    task.add_done_callback(_clear)
    return task


@router.get("/current", response_model=SpaceWeatherCurrent)
async def current(_=Depends(require_api_key)):
    """Dashboard snapshot. One build serves every caller that arrives together.

    A snapshot from the last few seconds is returned immediately. A snapshot
    up to about a minute old is also returned immediately, and one refresh
    runs behind it. A cold start waits for that single build.
    """
    now = time.monotonic()
    cached, age = _current_snapshot(now)
    if cached is not None and age < _CURRENT_FRESH_S:
        return cached
    if cached is not None and age < _CURRENT_STALE_S:
        _start_current_refresh()
        return cached
    return await _start_current_refresh()


@router.get("/scientific-updates")
async def scientific_updates(_=Depends(require_api_key)):
    from zgiis.space_weather.scientific_updates import get_scientific_updates
    return await asyncio.to_thread(get_scientific_updates)


@router.get("/solar-activity", response_model=SolarActivityFull)
def solar_activity(
    force_refresh: bool = Query(False),
    _=Depends(require_api_key),
):
    """Fetch NOAA/NASA feeds in FastAPI's worker pool.

    The implementation uses the synchronous ``requests`` client.  Keeping
    this as ``async def`` ran those network waits on the ASGI event loop and
    could freeze every dashboard API request during a DONKI retry.
    """
    try:
        from zgiis.space_weather.solar_activity import (
            get_solar_activity,
            build_donki_cme_rows,
            build_donki_active_regions,
            build_donki_radio_bursts,
        )
    except ImportError as exc:
        return SolarActivityFull(mode="unavailable", error=f"module not found: {exc}")

    sa = get_solar_activity(force_refresh=force_refresh)

    donki = sa.get("donki") or {}
    sw_data = sa.get("solarWind") or {}
    level = sa.get("level") or {}
    flares = (donki.get("flares") or []) if isinstance(donki, dict) else []
    cmes = (donki.get("cmes") or []) if isinstance(donki, dict) else []
    storms = (donki.get("storms") or []) if isinstance(donki, dict) else []
    date_range = (donki.get("dateRange") or {}) if isinstance(donki, dict) else {}

    return SolarActivityFull(
        mode=sa.get("mode") or "unavailable",
        updated=sa.get("updated") or "",
        flare_class=sa.get("flareClass") or "Unavailable",
        flux=sa.get("flux"),
        xray_series=[float(v) for v in (sa.get("xraySeries") or []) if v is not None],
        xray_timeline=[
            {
                "t": str(point.get("t") or ""),
                "long": point.get("long"),
                "short": point.get("short"),
            }
            for point in (sa.get("xrayTimeline") or [])
            if isinstance(point, dict) and point.get("t")
        ],
        solar_wind=SolarWindDetail(
            speed=sw_data.get("speed"),
            density=sw_data.get("density"),
            temperature=sw_data.get("temperature"),
            bt=sw_data.get("bt"),
            bz=sw_data.get("bz"),
            dynamic_pressure=sw_data.get("dynamic_pressure"),
            southward_duration_minutes=sw_data.get("southward_duration_minutes"),
        ),
        alerts=sa.get("alerts") or [],
        donki_flares=flares,
        donki_cmes=cmes,
        donki_storms=storms,
        donki_date_start=date_range.get("start"),
        donki_date_end=date_range.get("end"),
        donki_status=sa.get("donki_status") or "unavailable",
        donki_note=sa.get("donki_note") or "",
        event_feed_source=sa.get("event_feed_source") or "unavailable",
        activity_label=level.get("label") or "Low",
        activity_color=level.get("color") or "#22c55e",
        activity_gnss=level.get("gnss") or "Minimal impact",
        api_routes=sa.get("api_routes") or [],
        feed_status=sa.get("feed_status") or {},
        error=sa.get("error"),
        active_regions=build_donki_active_regions(flares),
        cme_rows=build_donki_cme_rows(cmes),
        radio_burst_rows=build_donki_radio_bursts(flares),
    )


def _timelines_payload(max_points: int) -> SpaceWeatherTimelines:
    return limit_timelines(build_timelines(_sw()), max_points=max_points)


@router.get("/timelines", response_model=SpaceWeatherTimelines)
async def timelines(
    max_points: int = Query(168, ge=24, le=2000),
    _=Depends(require_api_key),
):
    """Merged index series. A slow archive read must not leave the browser waiting.

    The Zimbabwe ionosphere panel treats a hung request as a failed feed, so
    this route answers with the last series, or an empty one, within 12 seconds.
    """
    key = int(max_points)
    now = time.monotonic()
    with _TIMELINES_CACHE_LOCK:
        entry = _TIMELINES_CACHE.get(key)
        stale = entry["payload"] if entry else None  # type: ignore[index]
        if entry and (now - float(entry["ts"])) < _TIMELINES_CACHE_TTL_S:
            return stale  # type: ignore[return-value]

    try:
        payload = await asyncio.wait_for(
            asyncio.to_thread(_timelines_payload, key),
            timeout=12,
        )
    except (asyncio.TimeoutError, Exception):
        log.warning("timelines build timed out; serving the last series")
        return stale if isinstance(stale, SpaceWeatherTimelines) else SpaceWeatherTimelines()

    with _TIMELINES_CACHE_LOCK:
        _TIMELINES_CACHE[key] = {"ts": time.monotonic(), "payload": payload}
        if len(_TIMELINES_CACHE) > 12:
            oldest = min(_TIMELINES_CACHE.items(), key=lambda item: float(item[1]["ts"]))[0]
            _TIMELINES_CACHE.pop(oldest, None)
    return payload


@router.post("/refresh", status_code=204)
def refresh(_=Depends(require_api_key)):
    from zgiis.space_weather.ekf_service import compute_ekf_status
    from zgiis.space_weather.fetch_indices import clear_space_weather_cache

    clear_space_weather_cache()
    with _CURRENT_CACHE_LOCK:
        _CURRENT_CACHE["payload"] = None
        _CURRENT_CACHE["ts"] = 0.0
    with _TIMELINES_CACHE_LOCK:
        _TIMELINES_CACHE.clear()
    log_snapshot(source="refresh", force=True)
    sw = _sw()
    compute_ekf_status(sw, dispatch_notifications=True)


@router.get("/log/status", response_model=SpaceWeatherLogStatus)
def logging_status(_=Depends(require_api_key)):
    s = log_status()
    return SpaceWeatherLogStatus(**s)


@router.get("/scientific-trends")
def scientific_trends(
    recent: str = Query("6h", description="Recent window key, e.g. 6h, 24h"),
    baseline: str = Query("72h", description="Baseline window key, e.g. 72h, 7d"),
    parameters: str = Query(
        "vtec,kp,dst,plasma_speed,s4",
        description="Comma-separated parameters",
    ),
    _=Depends(require_api_key),
):
    """Deterministic recent-vs-baseline trend pack for Scientific AI tools."""
    from zgiis.ai.scientific_trends import build_trend_bundle
    from zgiis.ai.trend_analysis import WINDOW_HOURS

    params = [p.strip() for p in parameters.split(",") if p.strip()]
    if recent not in WINDOW_HOURS or baseline not in WINDOW_HOURS:
        raise HTTPException(
            status_code=422,
            detail={"message": "Unknown window key", "supported_windows": sorted(WINDOW_HOURS.keys())},
        )
    return build_trend_bundle(
        recent_window=recent,
        baseline_window=baseline,
        parameters=params or None,
    )


@router.get("/history", response_model=SpaceWeatherHistoryResponse)
def history(
    hours: float = 24.0,
    resample: str | None = None,
    _=Depends(require_api_key),
):
    from backend.space_weather_logger import get_db

    df = get_db().query_dataframe(hours=hours, resample=resample or None)
    rows: list[SpaceWeatherHistoryRow] = []
    if not df.empty:
        for _, r in df.iterrows():
            t = r["time"]
            time_str = t.isoformat() if hasattr(t, "isoformat") else str(t)
            rows.append(
                SpaceWeatherHistoryRow(
                    time=time_str,
                    kp=_float_or_none(r.get("kp")),
                    kp_condition=_str_or_none(r.get("kp_condition")),
                    dst=_float_or_none(r.get("dst")),
                    f107=_float_or_none(r.get("f107")),
                    plasma_speed=_float_or_none(r.get("plasma_speed")),
                    s4=_float_or_none(r.get("s4")),
                    gnss_risk=_str_or_none(r.get("gnss_risk")),
                    gnss_risk_score=_float_or_none(r.get("gnss_risk_score")),
                    stations_online=_int_or_none(r.get("stations_online")),
                    stations_total=_int_or_none(r.get("stations_total")),
                    mean_vtec=_float_or_none(r.get("mean_vtec")),
                )
            )
    return SpaceWeatherHistoryResponse(
        hours=hours,
        resample=resample,
        count=len(rows),
        rows=rows,
    )


@router.get("/report", response_model=SpaceWeatherReportResponse)
def space_weather_report(
    period: str = "hourly",
    literature: bool = False,
    _=Depends(require_api_key),
):
    from zgiis.space_weather.report_builder import REPORT_WINDOWS, build_space_weather_report

    if period not in REPORT_WINDOWS:
        raise HTTPException(status_code=422, detail=f"Invalid period. Choose from: {', '.join(REPORT_WINDOWS)}")

    # Station uptime uses a session-pool checkout that can sit forever when
    # that pool is full. The report itself is the archive, so do not wait on it.
    payload = build_space_weather_report(period, uptime_rows=[])
    if literature:
        try:
            from zgiis.scientific_rag.config import rag_enabled
            from zgiis.scientific_rag.enhance import attach_literature_enhancement

            if rag_enabled():
                payload = attach_literature_enhancement(payload, enabled=True)
        except Exception:
            # Measurement-only report must still succeed when RAG is unavailable.
            pass
    return SpaceWeatherReportResponse(**payload)


@router.get("/correlations", response_model=SpaceWeatherCorrelationResponse)
def correlations(
    hours: float = 168.0,
    resample: str = "1h",
    _=Depends(require_api_key),
):
    from backend.space_weather_logger import get_db

    result = get_db().correlation_matrix(hours=hours, resample=resample)
    pairs = [CorrelationPair(**p) for p in result.get("pairs", [])]
    return SpaceWeatherCorrelationResponse(
        hours=result["hours"],
        resample=result["resample"],
        sample_count=result["sample_count"],
        from_time=result.get("from"),
        to_time=result.get("to"),
        matrix=result.get("matrix", {}),
        pairs=pairs,
    )


_EKF_CACHE_TTL_S = 45.0
_EKF_BUILD_TIMEOUT_S = 8.0
_ekf_cache: dict[int, tuple[float, EkfStatusOut]] = {}
_ekf_cache_lock = threading.Lock()
_ekf_inflight: dict[int, asyncio.Task] = {}


def _empty_ekf_status() -> EkfStatusOut:
    return EkfStatusOut(
        series={},
        alerts=[],
        banner=None,
        active_alert_count=0,
        kp_storm_level=None,
        notification_channels={},
    )


_ekf_rebuild_lock = threading.Lock()


def _schedule_ekf_rebuild(key: int, max_points: int) -> None:
    from zgiis.space_weather.ekf_service import compute_ekf_status

    if key in _ekf_inflight and not _ekf_inflight[key].done():
        return
    if not _ekf_rebuild_lock.acquire(blocking=False):
        return

    def _build() -> EkfStatusOut:
        try:
            return compute_ekf_status(
                _sw(),
                dispatch_notifications=False,
                max_points=max_points,
            )
        finally:
            _ekf_rebuild_lock.release()

    async def _bg() -> None:
        try:
            # Do not wait_for+cancel: orphaned workers held Postgres pool slots.
            result = await asyncio.to_thread(_build)
            with _ekf_cache_lock:
                _ekf_cache[key] = (time.time(), result)
        except Exception as exc:
            log.warning("background ekf rebuild failed: %s", exc)
        finally:
            _ekf_inflight.pop(key, None)

    _ekf_inflight[key] = asyncio.create_task(_bg())


@router.get("/ekf", response_model=EkfStatusOut)
async def ekf_status(
    max_points: int = Query(336, ge=24, le=2000),
    _=Depends(require_api_key),
):
    """EKF overlay for dashboard timelines. Alerts are persisted; notifications
    are dispatched only on manual refresh or the background logger — not on read.

    Never blocks first paint — serve cache/empty and rebuild in the background.
    """
    key = int(max_points)
    with _ekf_cache_lock:
        hit = _ekf_cache.get(key)
        if hit and (time.time() - hit[0]) < _EKF_CACHE_TTL_S:
            return hit[1]
        stale = hit[1] if hit else None

    _schedule_ekf_rebuild(key, max_points)
    return stale if stale is not None else _empty_ekf_status()


@router.get("/storm-alerts/status", response_model=StormAlertStatus)
def storm_alert_status(_=Depends(require_api_key)):
    """Current geomagnetic storm / EKF alarm state and notification channel config."""
    import os

    from zgiis.db.ekf_alert_db import EkfAlertDB
    from zgiis.space_weather.storm_notifier import build_alarm_summary, channels_configured

    sw = _sw()
    kp = _float_or_none(sw.get("kp"))
    dst = _float_or_none(sw.get("dst"))
    recent = EkfAlertDB().list_alerts(hours=6)
    alarm = build_alarm_summary(kp=kp, dst=dst, alerts=recent)
    dry = os.getenv("STORM_ALERT_DRY_RUN", "true").strip().lower() in {"1", "true", "yes", "on"}
    return StormAlertStatus(
        active=bool(alarm.get("active")),
        active_count=int(alarm.get("active_count") or 0),
        banner=alarm.get("banner"),
        kp_storm_level=alarm.get("kp_storm_level"),
        geomagnetic_level=str(alarm.get("geomagnetic_level") or "none"),
        geomagnetic_reasons=list(alarm.get("geomagnetic_reasons") or []),
        alert_rules=list(alarm.get("alert_rules") or []),
        ekf_alert_count=int(alarm.get("ekf_alert_count") or 0),
        notification_channels=channels_configured(),
        dry_run=dry,
    )


@router.get("/ekf/alerts", response_model=list[EkfAlertOut])
def ekf_alert_log(hours: float = 24.0, _=Depends(require_api_key)):
    from zgiis.db.ekf_alert_db import EkfAlertDB
    rows = EkfAlertDB().list_alerts(hours=hours)
    return [EkfAlertOut(**r) for r in rows]


@router.get("/solar-disk", response_model=SolarDiskResponse)
async def solar_disk(
    force_refresh: bool = Query(False),
    include_image: bool = Query(True),
    _=Depends(require_api_key),
):
    """SDO visible disk plus NOAA active-region numbers and the sunspot count."""
    from zgiis.space_weather.solar_disk import build_solar_disk

    payload = await asyncio.to_thread(build_solar_disk, force_refresh=force_refresh, include_image=include_image)
    return SolarDiskResponse(**payload)


@router.get("/solar-archive")
def solar_archive(day: date, _=Depends(require_api_key)):
    """Available NASA SDO 131 Å and 193 Å frames and NOAA regions for a UTC day."""
    from zgiis.space_weather.solar_disk import solar_archive_day

    return solar_archive_day(day)


@router.get("/guvi-on2-map")
def guvi_on2_map(day: date, _=Depends(require_api_key)):
    import requests
    from zgiis.space_weather.guvi_on2 import latest_guvi_map

    try:
        return latest_guvi_map(day)
    except (requests.RequestException, ValueError) as exc:
        raise HTTPException(502, detail="The GUVI map archive is temporarily unavailable.") from exc


@router.get("/goes-xray-archive")
def goes_xray_archive(start: date, end: date, _=Depends(require_api_key)):
    """Return up to 30 UTC days of archived one-minute X-ray flux."""
    from zgiis.space_weather.goes_xray_archive import get_xray_archive

    if not 0 <= (end - start).days <= 1096:
        raise HTTPException(status_code=400, detail="Select up to three years of UTC observations.")
    return get_xray_archive(start, end)


@router.get("/goes-proton-archive")
def goes_proton_archive(start: date, end: date, _=Depends(require_api_key)):
    from zgiis.space_weather.goes_proton_archive import get_proton_archive

    if not 0 <= (end - start).days < 30:
        raise HTTPException(status_code=422, detail="Select up to 30 UTC days per request.")
    return get_proton_archive(start, end)


@router.get("/daily-outlook", response_model=list[SolarBriefOutlookDay])
def daily_outlook(_=Depends(require_api_key)):
    from zgiis.space_weather.solar_brief import load_daily_outlook

    return load_daily_outlook()


@router.get("/solar-brief", response_model=SolarBriefResponse)
async def solar_brief(force_refresh: bool = Query(False), _=Depends(require_api_key)):
    """Earth-facing sunspot count, NOAA C/M/X chances, and SolarHam's daily pictures."""
    from zgiis.space_weather.solar_brief import build_solar_brief

    payload = await asyncio.to_thread(build_solar_brief, force_refresh=force_refresh)
    return SolarBriefResponse(**payload)


@router.get("/solar-cycle-indices", response_model=SolarCycleIndicesResponse)
def solar_cycle_indices(
    start_year: int = Query(1965, ge=1749, le=2100),
    force_refresh: bool = Query(False),
    _=Depends(require_api_key),
):
    """Monthly mean F10.7 and SSN for multi-cycle solar activity charts.

    NOAA SWPC supplies monthly SSN and post-2004 F10.7. Earlier F10.7 months are
    filled from LISIRD daily radio-flux observations aggregated to month means.
    """
    from zgiis.space_weather.solar_cycle_indices import build_solar_cycle_indices

    try:
        payload = build_solar_cycle_indices(
            start_year=start_year,
            force_refresh=force_refresh,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Solar-cycle indices fetch failed: {exc}") from exc
    return SolarCycleIndicesResponse(**payload)


@router.get("/flare-frequencies", response_model=FlareFrequenciesResponse)
async def flare_frequencies(
    force_refresh: bool = Query(False),
    _=Depends(require_api_key),
):
    """Yearly C/M/X flare counts with mean sunspot number for the flare card chart.

    NOAA NCEI GOES XRS covers 1997–2016. NASA DONKI FLR covers 2017–present so
    the current year keeps updating. Yearly mean SSN is from NOAA SWPC observed
    solar-cycle indices.
    """
    from zgiis.space_weather.flare_frequencies import build_flare_frequencies

    try:
        payload = await asyncio.to_thread(build_flare_frequencies, force_refresh=force_refresh)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Flare-frequency fetch failed: {exc}") from exc
    return FlareFrequenciesResponse(**payload)


@router.get("/flare-month", response_model=FlareMonthResponse)
async def flare_month(
    force_refresh: bool = Query(False),
    start: date | None = None,
    end: date | None = None,
    _=Depends(require_api_key),
):
    """Daily C/M/X flare counts and sunspot number for a selected UTC range."""
    from zgiis.space_weather.flare_frequencies import build_flare_month, build_flare_range

    if (start is None) != (end is None) or (start and end and not 0 <= (end - start).days < 1096):
        raise HTTPException(status_code=422, detail="Choose a UTC date range of up to 1096 days.")

    try:
        if start and end:
            payload = await asyncio.to_thread(build_flare_range, start, end, force_refresh=force_refresh)
        else:
            payload = await asyncio.to_thread(build_flare_month, force_refresh=force_refresh)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Flare-month fetch failed: {exc}") from exc
    return FlareMonthResponse(**payload)


@router.get("/storm-days", response_model=StormDaysResponse)
async def storm_days(
    force_refresh: bool = Query(False),
    _=Depends(require_api_key),
):
    """Yearly counts of G1–G5 storm days from the GFZ Potsdam Kp record."""
    from zgiis.space_weather.gfz_kp_client import build_storm_year_counts

    try:
        payload = await asyncio.to_thread(build_storm_year_counts, force_refresh=force_refresh)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Storm-day count failed: {exc}") from exc
    return StormDaysResponse(**payload)


@router.get("/heliospheric-monitor", response_model=HeliosphericMonitorResponse)
def heliospheric_monitor(
    force_refresh: bool = Query(False),
    _=Depends(require_api_key),
):
    """KNMI-style stacked heliospheric panels from live NOAA SWPC feeds."""
    from zgiis.space_weather.heliospheric_monitor import build_heliospheric_monitor

    try:
        payload = build_heliospheric_monitor(force_refresh=force_refresh)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Heliospheric monitor fetch failed: {exc}") from exc
    return HeliosphericMonitorResponse(**payload)


@router.get("/sun-earth-observatory", response_model=None)
def sun_earth_observatory(
    force_refresh: bool = Query(False),
    # EPIC/VTEC are slow — default off so the 3D scene gets wind/IMF quickly.
    include_context: bool = Query(False),
    _=Depends(require_api_key),
):
    """Live Sun–Earth Observatory snapshot for Space Weather News (Phase 1)."""
    from zgiis.space_weather.sun_earth_observatory import build_sun_earth_observatory

    try:
        return build_sun_earth_observatory(force_refresh=force_refresh, include_context=include_context)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Sun–Earth observatory snapshot failed: {exc}") from exc


@router.get("/sun-earth-observatory/context", response_model=None)
def sun_earth_observatory_context(
    force_refresh: bool = Query(False),
    _=Depends(require_api_key),
):
    from zgiis.space_weather.sun_earth_observatory import build_observatory_context

    return build_observatory_context(force_refresh=force_refresh)


@router.get("/radio-blackout", response_model=None)
def radio_blackout(
    force_refresh: bool = Query(False),
    _=Depends(require_api_key),
):
    """Live NOAA D-RAP dayside radio-blackout / D-region absorption update."""
    from zgiis.space_weather.radio_blackout import build_radio_blackout

    try:
        return build_radio_blackout(force_refresh=force_refresh)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Radio blackout snapshot failed: {exc}") from exc


@router.get("/sdo-image-proxy")
def sdo_image_proxy(url: str = Query(..., min_length=12), _=Depends(require_api_key)):
    """Fetch a NASA SDO quick-look JPEG so the News page can annotate coronal holes."""
    from urllib.parse import urlparse

    import requests

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in {"http", "https"} or host not in {"sdo.gsfc.nasa.gov"}:
        raise HTTPException(status_code=400, detail="Only NASA SDO image URLs are allowed.")
    if "/assets/img/" not in (parsed.path or ""):
        raise HTTPException(status_code=400, detail="Only SDO asset image paths are allowed.")
    is_latest = "/latest/latest_" in (parsed.path or "")
    try:
        upstream = requests.get(
            url,
            timeout=(4, 20),
            headers={
                "User-Agent": "ZGIIS/1.0 (Zimbabwe space-weather dashboard)",
                "Accept": "image/*",
                **({"Cache-Control": "no-cache"} if is_latest else {}),
            },
        )
        upstream.raise_for_status()
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"SDO image fetch failed: {exc}") from exc
    content_type = upstream.headers.get("Content-Type") or "image/jpeg"
    if not content_type.startswith("image/"):
        raise HTTPException(status_code=502, detail="SDO response was not an image.")
    return Response(
        content=upstream.content,
        media_type=content_type,
        headers={
            "Cache-Control": "no-store, max-age=0, must-revalidate" if is_latest else "public, max-age=300",
        },
    )


@router.get("/equatorial-electric-field", response_model=EquatorialElectricFieldResponse)
def equatorial_electric_field(start: date | None = None, days: int = Query(1, ge=1, le=5), _=Depends(require_api_key)):
    """Colorado's real-time equatorial eastward electric-field model."""
    from zgiis.space_weather.equatorial_electric_field import build_equatorial_electric_field

    if start is not None and start < date(1995, 1, 1):
        raise HTTPException(status_code=422, detail="The model archive starts on 1995-01-01 UTC.")
    try:
        payload = build_equatorial_electric_field(start=start, days=days if start is not None else None)
    except Exception as exc:
        log.warning("Colorado equatorial electric-field model unavailable: %s", exc)
        raise HTTPException(
            status_code=502,
            detail="The University of Colorado electric-field model is temporarily unavailable.",
        ) from exc
    return EquatorialElectricFieldResponse(**payload)


@router.post("/ekf/alerts/{alert_id}/ack", status_code=204)
def ekf_alert_ack(alert_id: str, _=Depends(require_api_key)):
    from zgiis.db.ekf_alert_db import EkfAlertDB
    EkfAlertDB().acknowledge(alert_id)


@router.get("/early-warning", response_model=EarlyWarningSnapshotOut)
def early_warning_snapshot(
    hours: float = Query(168.0, ge=1.0, le=720.0),
    evaluate: bool = Query(False),
    _=Depends(require_api_key),
):
    """ZINGSA Early Warning Centre snapshot (active, watches, history, summary)."""
    from zgiis.space_weather.early_warning_service import get_early_warning_snapshot

    payload = get_early_warning_snapshot(hours=hours, evaluate=evaluate)
    summary = EarlyWarningSummaryOut(**(payload.get("summary") or {}))
    active = [EarlyWarningAlertOut(**row) for row in payload.get("active") or []]
    history = [EarlyWarningAlertOut(**row) for row in payload.get("history") or []]
    return EarlyWarningSnapshotOut(
        summary=summary,
        active=active,
        history=history,
        diagnostics=payload.get("diagnostics") or {},
        authority_legend=payload.get("authority_legend") or {},
        notification_settings=_alert_notification_settings(),
    )


@router.get("/alert-intelligence", response_model=AlertIntelligenceOut)
def alert_intelligence(hours: float = Query(24.0, ge=1.0, le=168.0), _=Depends(require_api_key)):
    """Explain alert evidence and return audience-specific operator actions."""
    from zgiis.ai.alert_intelligence import build_alert_intelligence
    from zgiis.db.ekf_alert_db import EkfAlertDB
    from zgiis.space_weather.early_warning_service import get_early_warning_snapshot

    sw = _sw()
    active_alerts = list((get_early_warning_snapshot(hours=hours, evaluate=False).get("active") or []))
    try:
        ekf_alerts = EkfAlertDB().list_alerts(hours=hours)
    except Exception as exc:
        log.warning("Alert intelligence EKF history unavailable: %s", exc)
        ekf_alerts = []
    return AlertIntelligenceOut(**build_alert_intelligence(sw, active_alerts, ekf_alerts))


@router.post("/early-warning/evaluate", response_model=EarlyWarningSnapshotOut)
def early_warning_evaluate(_=Depends(require_api_key)):
    """Server-side evaluation cycle — used by cron / workers, not by browser polling alone."""
    from zgiis.space_weather.early_warning_service import run_early_warning_cycle

    payload = run_early_warning_cycle(persist=True)
    summary = EarlyWarningSummaryOut(**(payload.get("summary") or {}))
    active = [EarlyWarningAlertOut(**row) for row in payload.get("active") or []]
    history = [EarlyWarningAlertOut(**row) for row in payload.get("history") or []]
    return EarlyWarningSnapshotOut(
        summary=summary,
        active=active,
        history=history,
        diagnostics=payload.get("diagnostics") or {},
        authority_legend=payload.get("authority_legend") or {},
        notification_settings=_alert_notification_settings(),
    )


@router.post("/power-grid-advisory/dispatch")
def power_grid_advisory_dispatch(
    brief: bool = Query(False, description="Send the 15-minute live update"),
    _=Depends(require_api_key),
):
    """Post one live ZESA / ZETDC advisory to Slack."""
    from zgiis.space_weather.power_grid_slack import dispatch_power_grid_advisory

    return dispatch_power_grid_advisory(brief=brief)


@router.post("/hourly-news/slack-dispatch")
async def hourly_news_slack_dispatch(_=Depends(require_api_key)):
    """Post the current Space Weather News bulletin to #space-weather-news."""
    from zgiis.space_weather.news_slack import dispatch_hourly_news_slack, news_slack_configured

    if not news_slack_configured():
        raise HTTPException(
            status_code=503,
            detail="SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL is not configured for #space-weather-news.",
        )
    end = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    bulletin = await _science_bulletin(end)
    result = dispatch_hourly_news_slack(bulletin)
    return {
        "ok": bool(result.get("ok")),
        "detail": result.get("detail"),
        "image": bool(result.get("image")),
        "headline": bulletin.get("headline"),
        "period_end": bulletin.get("period_end"),
    }


@router.post("/solar-cycle-news/slack-dispatch")
async def solar_cycle_news_slack_dispatch(
    edition: str | None = Query(
        None,
        description="solar_cycle_brief (10:00) or solar_cycle_public (14:00). Defaults from slot.",
    ),
    cat_slot: str | None = Query(None, description="CAT HH:MM slot, e.g. 10:00 or 14:00"),
    _=Depends(require_api_key),
):
    """Post a solar-cycle edition (NOAA progression charts) to #space-weather-news."""
    from zgiis.space_weather.news_slack import news_slack_configured, publish_solar_cycle_news
    from zgiis.space_weather.solar_cycle_news import EDITION_BRIEF, EDITION_PUBLIC, edition_for_cat_slot

    if not news_slack_configured():
        raise HTTPException(
            status_code=503,
            detail="SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL is not configured for #space-weather-news.",
        )
    resolved_slot = (cat_slot or "").strip() or None
    resolved_edition = (edition or "").strip() or None
    if resolved_edition not in {None, EDITION_BRIEF, EDITION_PUBLIC}:
        raise HTTPException(
            status_code=400,
            detail=f"edition must be {EDITION_BRIEF} or {EDITION_PUBLIC}",
        )
    if not resolved_edition:
        resolved_edition = edition_for_cat_slot(resolved_slot or "10:00")
    result = await asyncio.to_thread(
        publish_solar_cycle_news,
        edition=resolved_edition,
        cat_slot=resolved_slot,
    )
    slack = result.get("slack") or {}
    return {
        "ok": bool(slack.get("ok")) if result.get("created") else False,
        "created": bool(result.get("created")),
        "reason": result.get("reason"),
        "id": result.get("id"),
        "edition": result.get("edition") or resolved_edition,
        "slot_cat": result.get("slot_cat") or resolved_slot,
        "detail": slack.get("detail") or result.get("reason"),
        "image": bool(slack.get("image")),
        "image_count": slack.get("image_count"),
        "observed_month": slack.get("observed_month"),
        "progression_month": slack.get("progression_month"),
    }


@router.post("/coronal-hole-news/slack-dispatch")
async def coronal_hole_news_slack_dispatch(_=Depends(require_api_key)):
    """Post the 16:00 CAT coronal-hole public edition to #space-weather-news."""
    from zgiis.space_weather.news_slack import news_slack_configured, publish_coronal_hole_news

    if not news_slack_configured():
        raise HTTPException(
            status_code=503,
            detail="SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL is not configured for #space-weather-news.",
        )
    result = await asyncio.to_thread(publish_coronal_hole_news, cat_slot="16:00")
    slack = result.get("slack") or {}
    return {
        "ok": bool(slack.get("ok")) if result.get("created") else False,
        "created": bool(result.get("created")),
        "reason": result.get("reason"),
        "id": result.get("id"),
        "edition": result.get("edition"),
        "slot_cat": result.get("slot_cat"),
        "detail": slack.get("detail") or result.get("reason"),
        "image": bool(slack.get("image")),
        "image_count": slack.get("image_count"),
    }


def _alert_notification_settings() -> dict[str, object]:
    from zgiis.space_weather.storm_notifier import channels_configured

    channels = channels_configured()
    return {
        "dashboard": True,
        "email": bool(channels.get("email")),
        "whatsapp": bool(channels.get("whatsapp")),
        "slack": bool(channels.get("slack")),
        "note": (
            "Dashboard notifications are enabled. Email, WhatsApp, and Slack send when their credentials are set. "
            "STORM_ALERT_DRY_RUN=true logs the message without posting."
        ),
    }


class AdvisoryActionBody(BaseModel):
    advisory_id: str = Field(min_length=8, max_length=64)
    reviewer: str | None = Field(default=None, max_length=120)


@router.get("/advisory-centre")
async def advisory_centre_current(
    persist: bool = Query(False, description="Persist this assessment as a draft when true"),
    _=Depends(require_api_key),
):
    """Live ZINGSA Space Weather Advisory Centre assessment (draft by default).

    Observed values are taken from the same `/space-weather/current` snapshot used by
    Live Space Weather and the touchscreen display, with CORS connected mean VTEC
    preferred when available (same precedence as `/display`).
    """
    from zgiis.space_weather.advisory_centre_service import build_live_advisory

    now = time.monotonic()
    cached, age = _current_snapshot(now)
    if cached is not None and age < _CURRENT_FRESH_S:
        current = cached
    elif cached is not None and age < _CURRENT_STALE_S:
        _start_current_refresh()
        current = cached
    else:
        current = await _start_current_refresh()

    observed: dict[str, object] = {
        "kp": current.kp,
        "dst": current.dst,
        "plasma_speed": current.plasma_speed,
        "mean_vtec": current.mean_vtec,
        "s4": current.s4,
        "gnss_risk": current.gnss_risk,
        "stations_online": current.stations_online,
        "stations_total": current.stations_total,
        "updated_utc": current.updated_utc,
        "vtec_source": "space_weather_current",
    }

    # Match /display: prefer CORS connected network mean VTEC when present.
    try:
        from backend.routers.cors_network import _cached_fresh_connections

        fresh = _cached_fresh_connections() or {}
        vals = [float(v) for v in fresh.values() if v is not None and float(v) > 1.0]
        if vals:
            observed["mean_vtec"] = round(sum(vals) / len(vals), 2)
            observed["vtec_source"] = "cors_connected_mean"
    except Exception:
        log.debug("advisory-centre CORS VTEC overlay skipped", exc_info=True)

    return await asyncio.to_thread(build_live_advisory, persist_draft=persist, observed=observed)


async def _science_bulletin(now: datetime):
    from backend.routers.live import _build_live_vtec_by_station, _build_station_baseline
    from backend.routers.tec import tec_gradients, zimbabwe_roti
    from zgiis.space_weather.heliospheric_monitor import build_heliospheric_monitor
    from zgiis.space_weather.hourly_bulletin import HOUR, build_hourly_bulletin, numeric, stamp
    from zgiis.space_weather.kyoto_asysym import fetch as fetch_asysym
    from zgiis.space_weather.solar_brief import build_solar_brief, load_daily_outlook

    async def source(name, call, fallback):
        try:
            return await asyncio.wait_for(call, timeout=26)
        except Exception:
            log.warning("Hourly science bulletin source unavailable: %s", name, exc_info=True)
            return fallback

    from zgiis.db.advisory_centre_db import AdvisoryCentreDB
    from zgiis.space_weather.public_news import build_news

    def published_history():
        db = AdvisoryCentreDB()
        return db.public_news_history(now) if db.ready else []

    monitor, brief, history, forecast, regional, roti, gradients, asysym, archive, baseline = await asyncio.gather(
        source("heliospheric", asyncio.to_thread(build_heliospheric_monitor), {}),
        source("solar brief", asyncio.to_thread(build_solar_brief), {}),
        source("recorded timelines", timelines(max_points=2000), SpaceWeatherTimelines()),
        source("NOAA forecast", asyncio.to_thread(load_daily_outlook), []),
        source("CORS bulletin windows", asyncio.to_thread(
            _build_live_vtec_by_station, hours=1, resample_minutes=15, bulletin_end=now,
        ), []),
        source("CORS ROTI", asyncio.to_thread(zimbabwe_roti, Response()), {}),
        source("TEC gradients", tec_gradients(), {}),
        source("Kyoto SYM-H", asyncio.to_thread(fetch_asysym, 6), {}),
        source("public news history", asyncio.to_thread(published_history), []),
        # Same-hour station readings from earlier days, measured and stored. This supplies the "typical level"
        # immediately; the published-bulletin archive takes over as it accumulates.
        source("station baseline", asyncio.to_thread(_build_station_baseline, now), []),
    )
    archive = [*archive, *baseline]
    local_roti = [row for row in roti.get("stations", []) if (when := stamp(row.get("observed_at"))) and now - HOUR < when <= now and numeric(row.get("roti"))]
    gradient_time = stamp(gradients.get("window_end"))
    gradient = gradients.get("spatial_max_tecu_per_deg") if gradients.get("available") and gradient_time and now - HOUR < gradient_time <= now else None
    local = {
        "roti_station_count": len(local_roti),
        "roti_max": max((row["roti"] for row in local_roti), default=None),
        "gradient_max": gradient if numeric(gradient) else None,
        "station_tec_feed_available": bool(regional),
    }
    rows = [row.model_dump() if isinstance(row, BaseModel) else row for row in regional]
    bulletin = build_hourly_bulletin(
        monitor=monitor, brief=brief, timelines=history.model_dump(), outlook=forecast,
        now=now, stations=rows, local=local, asysym=asysym.get("rows") or [],
    )


    try:
        bulletin["public_news"] = build_news(bulletin, archive, now, roti_rows=local_roti)
    except Exception:
        log.exception("Public news analysis unavailable")
    try:
        from zgiis.space_weather.news_engine import assess, live_view

        layer = assess(bulletin, now)
        bulletin["news_today"] = layer["today"]
        bulletin["news_outlook"] = layer["outlook"]
        bulletin["news_candidates"] = live_view(layer["candidates"], now)
    except Exception:
        log.exception("Public news summary unavailable")
    return bulletin


@router.get("/hourly-science")
async def hourly_science(_=Depends(require_api_key)):
    return await _science_bulletin(datetime.now(timezone.utc))


@router.get("/news/stories")
def news_stories(
    category: str | None = Query(None, pattern=r"^[a-z]{3,20}$"),
    limit: int = Query(60, ge=1, le=100),
    _=Depends(require_api_key),
):
    """Published public stories, newest first. A story may belong to more than one category."""
    from zgiis.db.news_story_db import PostgresNewsStore
    from zgiis.space_weather.news_engine import CATEGORIES, public_view

    now = datetime.now(timezone.utc).isoformat()
    store = PostgresNewsStore()
    if not store.ready:
        return {"items": [], "available": False, "generated_at": now}
    try:
        rows = store.list(300)
    except Exception:
        log.exception("News story archive unavailable")
        return {"items": [], "available": False, "generated_at": now}
    if category and category != "latest" and category in dict(CATEGORIES):
        rows = [row for row in rows if category in (row.get("categories") or [row.get("category")])]
    return {"items": [public_view(row) for row in rows[:limit]], "available": True, "generated_at": now}


@router.post("/news/publish")
async def publish_news(
    x_cron_secret: str = Header(default=""),
    _=Depends(require_api_key),
):
    """Scheduled cycle: assess measured conditions, then publish, update or close stories per the policy."""
    from zgiis.db.news_story_db import PostgresNewsStore
    from zgiis.space_weather.news_engine import run_publication

    secret = os.getenv("CRON_SECRET")
    if not secret or not hmac.compare_digest(secret.encode(), x_cron_secret.encode()):
        raise HTTPException(status_code=403, detail="Cron authorization required")
    store = await asyncio.to_thread(PostgresNewsStore)
    if not store.ready:
        return {"ok": False, "reason": "store_unavailable"}
    now = datetime.now(timezone.utc)
    bulletin = await _science_bulletin(now)
    return await asyncio.to_thread(run_publication, bulletin, store, now)


@router.get("/hourly-science/archive")
def hourly_science_archive(
    reference: str | None = Query(None, pattern=r"^ZSW-HOURLY-\d{8}-\d{2}$"),
    _=Depends(require_api_key),
):
    from zgiis.db.advisory_centre_db import AdvisoryCentreDB

    db = AdvisoryCentreDB()
    if not db.ready:
        return {"items": [], "bulletin": None}
    result = db.hourly_news(reference=reference)
    return {"items": [] if reference else result, "bulletin": result if reference else None}


@router.post("/forecast-centre/evaluate")
async def evaluate_forecast_centre(
    x_cron_secret: str = Header(default=""),
    _=Depends(require_api_key),
):
    from zgiis.space_weather.advisory_centre_service import archive_forecast_assessment

    secret = os.getenv("CRON_SECRET")
    if not secret or not hmac.compare_digest(secret.encode(), x_cron_secret.encode()):
        raise HTTPException(status_code=403, detail="Cron authorization required")
    hourly_enabled = os.getenv("ZGIIS_HOURLY_NEWS_PUBLISH") == "1"
    draft_enabled = os.getenv("ZGIIS_FORECAST_CENTRE_AUTO_DRAFT") == "1"
    if not hourly_enabled and not draft_enabled:
        return {"created": False, "reason": "automatic_drafts_disabled"}
    if hourly_enabled:
        from zgiis.space_weather.hourly_bulletin import publish_hourly_bulletin
        from zgiis.space_weather.news_slack import publish_coronal_hole_news, publish_solar_cycle_news
        from zgiis.space_weather.remote_media import (
            coronal_hole_slots_cat,
            hourly_news_slot_gate_enabled,
            publish_slots_cat,
            solar_cycle_slots_cat,
            special_news_slots_cat,
        )

        end = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
        cat_slot = (end + timedelta(hours=2)).strftime("%H:00")
        cycle_slots = solar_cycle_slots_cat()
        coronal_slots = coronal_hole_slots_cat()
        special_slots = special_news_slots_cat()
        # Specialty editions (not News2): 10:00/14:00 solar-cycle, 16:00 coronal holes.
        if cat_slot in coronal_slots:
            result = await asyncio.to_thread(publish_coronal_hole_news, cat_slot=cat_slot)
            result = {
                **result,
                "slot_cat": cat_slot,
                "coronal_hole_slots_cat": coronal_slots,
                "special_news_slots_cat": special_slots,
            }
        elif cat_slot in cycle_slots:
            result = await asyncio.to_thread(publish_solar_cycle_news, cat_slot=cat_slot)
            result = {
                **result,
                "slot_cat": cat_slot,
                "solar_cycle_slots_cat": cycle_slots,
                "special_news_slots_cat": special_slots,
            }
        elif hourly_news_slot_gate_enabled() and cat_slot not in publish_slots_cat():
            result = {
                "created": False,
                "reason": "outside_configured_cat_slots",
                "slot_cat": cat_slot,
                "publish_slots_cat": publish_slots_cat(),
                "solar_cycle_slots_cat": cycle_slots,
                "coronal_hole_slots_cat": coronal_slots,
                "special_news_slots_cat": special_slots,
            }
        else:
            bulletin = await _science_bulletin(end)
            from zgiis.space_weather.public_news import edit_scheduled
            await asyncio.to_thread(edit_scheduled, bulletin.get("public_news"))
            result = await asyncio.to_thread(publish_hourly_bulletin, bulletin)
    else:
        result = {}
    if draft_enabled:
        assessment = await advisory_centre_current(persist=False)
        draft = await asyncio.to_thread(archive_forecast_assessment, assessment)
        return {**draft, **({"hourly_news": result} if hourly_enabled else {})}
    return result


@router.get("/advisory-centre/history")
def advisory_centre_history(
    limit: int = Query(50, ge=1, le=200),
    level: str | None = Query(None),
    state: str | None = Query(None),
    _=Depends(require_api_key),
):
    from zgiis.db.advisory_centre_db import AdvisoryCentreDB

    db = AdvisoryCentreDB()
    if not db.ready:
        return {"items": [], "note": "Advisory archive database is unavailable."}
    rows = db.history(limit=limit, level=level, state=state)
    items = []
    for row in rows:
        payload = row.get("payload") or {}
        if isinstance(payload, str):
            import json

            try:
                payload = json.loads(payload)
            except json.JSONDecodeError:
                payload = {}
        items.append(
            {
                "advisory_id": row.get("advisory_id"),
                "issued_utc": str(row.get("issued_utc")),
                "level": row.get("level"),
                "state": row.get("state"),
                "approved_by": row.get("approved_by"),
                "published_at": str(row.get("published_at")) if row.get("published_at") else None,
                "statement": (payload.get("statement") if isinstance(payload, dict) else None),
                "forecast_snapshot": payload.get("forecast_snapshot") if row.get("state") == "published" and isinstance(payload, dict) else None,
            }
        )
    return {"items": items}


@router.get("/advisory-centre/latest-published")
def advisory_centre_latest_published(_=Depends(require_api_key)):
    from zgiis.db.advisory_centre_db import AdvisoryCentreDB

    db = AdvisoryCentreDB()
    if not db.ready:
        return {"item": None, "note": "Advisory archive database is unavailable."}
    row = db.latest_published()
    if not row:
        return {"item": None}
    payload = row.get("payload") or {}
    return {"item": payload if isinstance(payload, dict) else None, "state": row.get("state")}


@router.post("/advisory-centre/approve")
def advisory_centre_approve(body: AdvisoryActionBody, admin=Depends(require_broadcast_admin)):
    from zgiis.db.advisory_centre_db import AdvisoryCentreDB

    db = AdvisoryCentreDB()
    if not db.ready:
        raise HTTPException(status_code=503, detail="Advisory archive database is unavailable")
    row = db.set_state(body.advisory_id, "approved", approved_by=body.reviewer or "scientific_reviewer")
    if not row:
        raise HTTPException(status_code=404, detail="Draft advisory not found or not approvable")
    return {"ok": True, "advisory_id": body.advisory_id, "state": "approved", "admin": bool(admin)}


@router.post("/advisory-centre/publish")
def advisory_centre_publish(body: AdvisoryActionBody, _=Depends(require_broadcast_admin)):
    from zgiis.db.advisory_centre_db import AdvisoryCentreDB

    db = AdvisoryCentreDB()
    if not db.ready:
        raise HTTPException(status_code=503, detail="Advisory archive database is unavailable")
    row = db.set_state(body.advisory_id, "published")
    if not row:
        raise HTTPException(
            status_code=409,
            detail="Advisory must be approved before publication, or was not found",
        )
    return {"ok": True, "advisory_id": body.advisory_id, "state": "published"}


@router.post("/advisory-centre/withdraw")
def advisory_centre_withdraw(body: AdvisoryActionBody, _=Depends(require_broadcast_admin)):
    from zgiis.db.advisory_centre_db import AdvisoryCentreDB

    db = AdvisoryCentreDB()
    if not db.ready:
        raise HTTPException(status_code=503, detail="Advisory archive database is unavailable")
    row = db.set_state(body.advisory_id, "withdrawn")
    if not row:
        raise HTTPException(status_code=404, detail="Advisory not found")
    return {"ok": True, "advisory_id": body.advisory_id, "state": "withdrawn"}


def _float_or_none(value: object) -> float | None:
    try:
        return None if value is None or (isinstance(value, float) and value != value) else float(value)
    except (TypeError, ValueError):
        return None


def _int_or_none(value: object) -> int | None:
    try:
        return None if value is None else int(value)
    except (TypeError, ValueError):
        return None


def _str_or_none(value: object) -> str | None:
    return None if value is None else str(value)
