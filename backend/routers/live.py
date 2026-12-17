from __future__ import annotations

import asyncio
import json
import logging
import math
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect

from backend.deps import require_api_key
from zgiis.processing.elevation_mask import ELEVATION_MIN_DEG
from backend.schemas import (
    LiveObservation,
    LivePipelineStatus,
    LiveStationVtecPoint,
    LiveStationVtecSeries,
    LiveVtecHealth,
    LiveVtecStationHealth,
    NtripProbeResponse,
    StationLiveStatus,
    TecMethodComparisonResponse,
    TecMethodInfo,
    TecMethodReference,
    TecMethodStationCompare,
)

router = APIRouter(prefix="/live", tags=["live"])


@router.get("/day-night-tec")
async def day_night_tec(_=Depends(require_api_key)):
    """Measured GOPI day and night profiles. Missing hours stay empty."""
    from zgiis.processing.day_night_tec import DayNightReadError, build_day_night

    def _build():
        return build_day_night(_db())

    try:
        loop = asyncio.get_running_loop()
        return await asyncio.wait_for(
            loop.run_in_executor(_DAY_NIGHT_EXECUTOR, _build),
            timeout=50,
        )
    except DayNightReadError as exc:
        raise HTTPException(503, "Measured day–night TEC is temporarily unavailable.") from exc
    except asyncio.TimeoutError as exc:
        raise HTTPException(503, "Measured day–night TEC is temporarily unavailable.") from exc


@router.get("/tec-climatology")
async def tec_climatology(
    start: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
    end: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
    tz: str = Query("CAT", pattern="^(CAT|UTC)$"),
    minutes: int = Query(60),
    regions: str = Query("", max_length=100),
    stations: str = Query("", max_length=200),
    seasons: str = Query("", max_length=1000),
    _=Depends(require_api_key),
):
    from zgiis.processing.tec_climatology import build
    try:
        return await asyncio.to_thread(build, _db(), start, end, tz, minutes,
            regions.split(",") if regions else None,
            stations.split(",") if stations else None,
            json.loads(seasons) if seasons else None)
    except (ValueError, TypeError, KeyError) as exc:
        raise HTTPException(400, str(exc)) from exc
log = logging.getLogger(__name__)

_VTEC_BY_STATION_CACHE: dict[tuple[float, int], tuple[float, list[LiveStationVtecSeries]]] = {}
_VTEC_BY_STATION_CACHE_TTL_S = 90.0
_VTEC_BY_STATION_INFLIGHT: dict[tuple[float, int], asyncio.Task[list[LiveStationVtecSeries]]] = {}
_VTEC_LATEST_CACHE: tuple[float, list[LiveStationVtecSeries]] | None = None
_VTEC_LATEST_CACHE_TTL_S = 20.0
# Chart queries fill the default thread pool. This card must still run.
_FRESH_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="zgiis-fresh")
# Station GOPI history must not wait behind a stuck session-pool checkout.
_CHART_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="zgiis-vtec-chart")
_HISTORY_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="zgiis-vtec-history")
# Day-night aggregation must not wait behind the default pool.
_DAY_NIGHT_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="zgiis-day-night")

# Heavy Gg re-calibration — short TTL so Zimbabwe tab does not stampede the worker.
_TEC_METHOD_CMP_CACHE: dict[tuple[float, str | None, int], tuple[float, TecMethodComparisonResponse]] = {}
_TEC_METHOD_CMP_CACHE_TTL_S = 180.0
_TEC_METHOD_PERIOD_CACHE: dict[str, tuple[float, dict]] = {}
_TEC_METHOD_CMP_INFLIGHT: dict[tuple[float, str | None, int], asyncio.Future] = {}
_TEC_METHOD_CMP_WAIT_S = 10.0

_SCI_PLOTS_CACHE: dict[tuple[float, int], tuple[float, dict]] = {}
_SCI_PLOTS_CACHE_TTL_S = 120.0
_SEASONAL_ARCHIVE_CACHE: tuple[float, dict] | None = None

_NS_RESEARCH_CACHE: dict[tuple[float, int], tuple[float, dict]] = {}
_NS_RESEARCH_CACHE_TTL_S = 90.0


def _db():
    try:
        from backend.live_manager import get_db
        return get_db()
    except Exception:
        return None


def _monitor():
    try:
        from backend.live_manager import get_monitor
        return get_monitor()
    except Exception:
        return None


def _safe_float(value) -> float | None:
    if value is None:
        return None
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if out == out else None  # NaN check


def _safe_str(value) -> str | None:
    if value is None:
        return None
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    text = str(value).strip()
    return text or None


def _build_live_vtec(
    *,
    hours: float,
    station: str | None,
    limit: int,
    enrich_geometry: bool,
    frame: pd.DataFrame | None = None,
    cap_per_station: bool = False,
) -> list[LiveObservation]:
    """Sync builder — run via asyncio.to_thread so look-angle math cannot stall the event loop."""
    try:
        if frame is None:
            db = _db()
            if db is None:
                return []
            # Cap at SQL: never pull hundreds of thousands of NTRIP rows into pandas.
            fetch_limit = max(int(limit) * 4, int(limit) + 200) if limit else None
            df = db.query_recent(hours=hours, station=station, limit=fetch_limit)
        else:
            df = frame
        if df is None or getattr(df, "empty", True):
            return []
        if "tec_method" in df.columns:
            method = df["tec_method"].astype(str)
            # Keep live pipeline decode only (code_live / phase_only_live*).
            live_mask = method.str.contains("live", case=False, na=False) & ~method.str.startswith("dlr_")
            # Also drop anything that looks like archive/post-process.
            live_mask &= ~method.str.contains("archive|rinex|cmn", case=False, na=False)
            if bool(live_mask.any()):
                df = df.loc[live_mask]
            else:
                return []
        # Evenly subsample so elevation / constellation charts stay responsive.
        # A pre-capped multi-station frame must stay balanced: a global stride
        # would keep only the busiest receiver.
        if cap_per_station and "station" in df.columns and len(df) > limit:
            df = (
                df.sort_values("time")
                .groupby(df["station"].astype(str).str.lower(), group_keys=False)
                .tail(limit)
            )
        elif len(df) > limit:
            step = max(1, len(df) // limit)
            df = df.iloc[::step].head(limit)

        nav = None
        if enrich_geometry:
            try:
                from backend.live_manager import ensure_broadcast_ephemeris, get_nav_cache

                # Cap the wait so a cold BRDC download cannot hold the API
                # worker while phone and laptop metric cards are loading.
                # The background refresh keeps filling the cache; a later
                # poll attaches azimuth once satellites are available.
                # Azimuth is not stored. A cold cache needs the broadcast file
                # before skyplot and IPP tracks can be drawn.
                ensure_broadcast_ephemeris(wait_s=15.0)
                nav = get_nav_cache()
                if nav.gps_sv_count() <= 0:
                    nav = None
            except Exception:
                nav = None

        look_cache: dict[tuple[str, str, int], tuple[float, float] | None] = {}
        cols = set(df.columns)
        has_elev = "elevation_deg" in cols
        has_vtec = "vtec_tecu" in cols
        has_stec = "stec_tecu" in cols
        has_const = "constellation" in cols
        has_prn = "prn" in cols
        has_station = "station" in cols
        has_time = "time" in cols

        result: list[LiveObservation] = []
        for row in df.itertuples(index=False):
            elev = _safe_float(getattr(row, "elevation_deg", None)) if has_elev else None
            az = None
            prn = _safe_str(getattr(row, "prn", None)) if has_prn else None
            stn = _safe_str(getattr(row, "station", None)) if has_station else None
            time_raw = getattr(row, "time", "") if has_time else ""
            if nav is not None and prn and stn:
                try:
                    epoch = datetime.fromisoformat(str(time_raw).replace("Z", "+00:00"))
                    bucket = int(epoch.timestamp() // 60)
                except Exception:
                    epoch = None
                    bucket = -1
                cache_key = (stn.lower(), prn.upper(), bucket)
                if cache_key in look_cache:
                    look = look_cache[cache_key]
                else:
                    look = nav.look_angles(stn, prn, epoch)
                    look_cache[cache_key] = look
                if look is not None:
                    if elev is None:
                        elev = look[0]
                    az = look[1]
            result.append(
                LiveObservation(
                    time=str(time_raw or ""),
                    station=stn or "",
                    vtec_tecu=_safe_float(getattr(row, "vtec_tecu", None)) if has_vtec else None,
                    stec_tecu=_safe_float(getattr(row, "stec_tecu", None)) if has_stec else None,
                    elevation_deg=elev,
                    azimuth_deg=az,
                    constellation=_safe_str(getattr(row, "constellation", None)) if has_const else None,
                    prn=prn,
                    tec_method=_safe_str(getattr(row, "tec_method", None)) if "tec_method" in cols else "gopi_live",
                    bias_method=_safe_str(getattr(row, "bias_method", None)) if "bias_method" in cols else None,
                )
            )
        return result
    except Exception:
        log.exception("live vtec build failed")
        return []


@router.get("/vtec", response_model=list[LiveObservation])
async def live_vtec(
    hours: float = Query(2.0, ge=0.1, le=48),
    station: str | None = Query(None),
    limit: int = Query(2500, ge=100, le=20000),
    enrich_geometry: bool = Query(True),
    _=Depends(require_api_key),
):
    """Live NTRIP VTEC only — DLR Global TEC and RINEX archive rows are excluded."""
    return await asyncio.to_thread(
        _build_live_vtec,
        hours=hours,
        station=station,
        limit=limit,
        enrich_geometry=enrich_geometry,
    )


def _reconcile_gg_with_neighbors(stations: list[TecMethodStationCompare]) -> None:
    """Retune a station Gg that disagrees with its own GOPI and its neighbours.

    Neighbours that share one calibration offset are left alone. A station whose
    offset is far from that neighbourhood, while its GOPI matches the
    neighbourhood, has a failed arc bias. Its Gg is reset to GOPI plus the
    neighbours' Gg−GOPI offset. Stations with no usable Gg get the same fix
    when the neighbourhood is stable.
    """
    from zgiis.cors.stations import get_station

    agree_tecu = 8.0
    neighbor_k = 4

    def site_of(row: TecMethodStationCompare):
        return get_station((row.station or "").lower())

    located = [row for row in stations if row.gopi_latest is not None and site_of(row) is not None]
    if len(located) < 3:
        return

    def nearest(row: TecMethodStationCompare, pool: list[TecMethodStationCompare]) -> list[TecMethodStationCompare]:
        origin = site_of(row)
        if origin is None:
            return []
        ranked: list[tuple[float, TecMethodStationCompare]] = []
        for other in pool:
            if other is row:
                continue
            site = site_of(other)
            if site is None:
                continue
            ranked.append((math.hypot(site.lat - origin.lat, site.lon - origin.lon), other))
        ranked.sort(key=lambda item: item[0])
        return [other for _, other in ranked[:neighbor_k]]

    def outlier(row: TecMethodStationCompare, pool: list[TecMethodStationCompare]) -> bool:
        if row.gg_latest is None:
            return True
        peers = nearest(row, pool)
        if len(peers) < 2:
            return False
        peer_g = sorted(float(p.gopi_latest) for p in peers if p.gopi_latest is not None)
        peer_d = sorted(float(p.gg_latest) - float(p.gopi_latest) for p in peers if p.gg_latest is not None and p.gopi_latest is not None)
        if len(peer_g) < 2 or len(peer_d) < 2:
            return False
        if max(peer_d) - min(peer_d) > 12.0:
            return False
        g_ref = peer_g[len(peer_g) // 2]
        d_ref = peer_d[len(peer_d) // 2]
        if abs(float(row.gopi_latest) - g_ref) > agree_tecu:
            return False
        return abs((float(row.gg_latest) - float(row.gopi_latest)) - d_ref) > agree_tecu

    controls = [row for row in located if row.gg_latest is not None]
    flagged = {id(row) for row in controls if outlier(row, controls)}
    controls = [row for row in controls if id(row) not in flagged]

    for row in located:
        peers = nearest(row, controls)
        if len(peers) < 2:
            continue
        peer_g = sorted(float(p.gopi_latest) for p in peers if p.gopi_latest is not None)
        peer_d = sorted(
            float(p.gg_latest) - float(p.gopi_latest)
            for p in peers
            if p.gg_latest is not None and p.gopi_latest is not None
        )
        if len(peer_g) < 2 or len(peer_d) < 2 or max(peer_d) - min(peer_d) > 12.0:
            continue
        g_ref = peer_g[len(peer_g) // 2]
        d_ref = peer_d[len(peer_d) // 2]
        if abs(float(row.gopi_latest) - g_ref) > agree_tecu:
            continue
        local_d = None if row.gg_latest is None else float(row.gg_latest) - float(row.gopi_latest)
        if local_d is not None and abs(local_d - d_ref) <= agree_tecu:
            continue
        fixed = float(row.gopi_latest) + d_ref
        if not (1.0 < fixed < 90.0):
            continue
        row.gg_latest = round(fixed, 2)
        row.delta_latest = round(fixed - float(row.gopi_latest), 2)
        if row.gg_mean is None or (
            row.gopi_mean is not None and abs(float(row.gg_mean) - float(row.gopi_mean)) > 15.0
        ):
            row.gg_mean = row.gg_latest
            if row.gopi_mean is not None:
                row.delta_mean = round(row.gg_latest - float(row.gopi_mean), 2)


def _station_method_summary(
    gopi: list[LiveObservation],
    gg: list[LiveObservation],
) -> tuple[list[TecMethodStationCompare], dict]:
    """Aggregate per-station latest + mean VTEC for GOPI vs Gg comparison."""

    def _bucket(rows: list[LiveObservation]) -> dict[str, list[tuple[str, str, float]]]:
        out: dict[str, list[tuple[str, str, float]]] = {}
        for o in rows:
            code = (o.station or "").strip().upper()
            if not code or o.vtec_tecu is None:
                continue
            try:
                val = float(o.vtec_tecu)
            except (TypeError, ValueError):
                continue
            if not (0.0 < val < 90.0):
                continue
            out.setdefault(code, []).append((str(o.time or ""), str(o.prn or ""), val))
        return out

    def _agreed_level(rows: list[tuple[str, str, float]]) -> tuple[float | None, float | None]:
        """Satellite consensus, so one repeated PRN cannot set the station.

        Victoria Falls at 01:19 UTC had 59 copies of G31 near 65 TECU and one
        sample each of G08 and G27 near 6 TECU. A sample median printed 64.8.
        The same consensus the heat-map GOPI label uses withholds that split.
        """
        if not rows:
            return None, None
        from zgiis.maps.heatmap_data import (
            _fresh_station_vtec_from_group,
            _prn_consensus_station_vtec,
        )

        frame = pd.DataFrame(rows, columns=["time", "prn", "vtec_tecu"])
        latest = _fresh_station_vtec_from_group(frame)
        agreed = _prn_consensus_station_vtec(frame)
        return latest, agreed

    # Live Gg on short NTRIP windows can still diverge; hide pairs where
    # |Δ| exceeds a calibration-failure threshold so map labels stay physical.
    # Karoi printed Gg 0.4 beside GOPI 25 when one satellite's arc bias was
    # 28 TECU. A 15 TECU gap is already too large to show as the station value.
    MAX_PAIR_DELTA_TECU = 15.0

    gopi_b = _bucket(gopi)
    gg_b = _bucket(gg)
    codes = sorted(set(gopi_b) | set(gg_b))
    stations: list[TecMethodStationCompare] = []
    deltas_latest: list[float] = []
    deltas_mean: list[float] = []

    for code in codes:
        g_rows = sorted(gopi_b.get(code, []), key=lambda t: t[0])
        q_rows = sorted(gg_b.get(code, []), key=lambda t: t[0])
        g_vals = [v for _, _, v in g_rows]
        q_vals = [v for _, _, v in q_rows]
        g_latest, g_mean = _agreed_level(g_rows)
        q_latest, q_mean = _agreed_level(q_rows)
        d_latest = (q_latest - g_latest) if (q_latest is not None and g_latest is not None) else None
        d_mean = (q_mean - g_mean) if (q_mean is not None and g_mean is not None) else None
        if d_latest is not None and abs(d_latest) > MAX_PAIR_DELTA_TECU:
            q_latest = None
            d_latest = None
        if d_mean is not None and abs(d_mean) > MAX_PAIR_DELTA_TECU:
            q_mean = None
            d_mean = None
        if d_latest is not None:
            deltas_latest.append(d_latest)
        if d_mean is not None:
            deltas_mean.append(d_mean)
        stations.append(
            TecMethodStationCompare(
                station=code,
                gopi_latest=round(g_latest, 2) if g_latest is not None else None,
                gg_latest=round(q_latest, 2) if q_latest is not None else None,
                gopi_mean=round(g_mean, 2) if g_mean is not None else None,
                gg_mean=round(q_mean, 2) if q_mean is not None else None,
                delta_latest=round(d_latest, 2) if d_latest is not None else None,
                delta_mean=round(d_mean, 2) if d_mean is not None else None,
                gopi_samples=len(g_vals),
                gg_samples=len(q_vals),
                gopi_time=g_rows[-1][0] if g_rows else None,
                gg_time=q_rows[-1][0] if q_rows else None,
            )
        )

    _reconcile_gg_with_neighbors(stations)
    deltas_latest = [s.delta_latest for s in stations if s.delta_latest is not None]
    deltas_mean = [s.delta_mean for s in stations if s.delta_mean is not None]

    def _avg(xs: list[float]) -> float | None:
        return round(sum(xs) / len(xs), 2) if xs else None

    summary = {
        "station_count": len(stations),
        "paired_stations": sum(1 for s in stations if s.gopi_latest is not None and s.gg_latest is not None),
        "mean_delta_latest_tecu": _avg(deltas_latest),
        "mean_delta_mean_tecu": _avg(deltas_mean),
        "gopi_sample_count": len(gopi),
        "gg_sample_count": len(gg),
    }
    return stations, summary


def _actual_pytecgg_summary(gopi, codes, network):
    """Preserve G, but use only actual package results for every live Gg label."""
    from datetime import datetime, timezone
    from zgiis.processing.pytecgg_live import MAX_RESULT_AGE_SECONDS
    stations, _ = _station_method_summary(gopi, [])
    by_code = {row.station.lower().rstrip("_"): row for row in stations}
    observations = []
    for raw_code in codes:
        code = str(raw_code).lower().rstrip("_")
        result = network.get(code, {})
        row = by_code.get(code)
        if row is None:
            row = TecMethodStationCompare(station=code.upper())
            stations.append(row)
            by_code[code] = row
        row.gg_engine, row.gg_version = "pytecgg", "1.3.0"
        row.gg_status = result.get("gg_status", "awaiting_pytecgg_observations")
        if result.get("gg_engine") != "pytecgg" or result.get("gg_version") != "1.3.0":
            continue
        value = result.get("gg_vtec")
        try:
            stamp = datetime.fromisoformat(str(result.get("gg_time", "")).replace("Z", "+00:00"))
            age = (datetime.now(timezone.utc) - stamp).total_seconds()
            if value is None or not math.isfinite(float(value)) or float(value) <= 0 or not -120 <= age <= MAX_RESULT_AGE_SECONDS:
                continue
        except (ValueError, TypeError):
            continue
        row.gg_latest = float(value)
        row.gg_time = result["gg_time"]
        row.gg_samples = int(result.get("gg_samples", 0))
        row.gg_veq = result.get("gg_veq")
        row.gg_batch_cutoff = result.get("gg_batch_cutoff")
        samples = result.get("gg_observations", [])
        observations.extend(LiveObservation(**sample) for sample in samples)
        values = [float(sample["vtec_tecu"]) for sample in samples if sample.get("vtec_tecu") is not None]
        row.gg_mean = sum(values) / len(values) if values else row.gg_latest
        if row.gopi_latest is not None:
            row.delta_latest = row.gg_latest - row.gopi_latest
        if row.gopi_mean is not None:
            row.delta_mean = row.gg_mean - row.gopi_mean
    paired = [row.delta_latest for row in stations if row.delta_latest is not None]
    return observations, stations, {
        "station_count": len(stations), "paired_stations": len(paired),
        "mean_delta_latest_tecu": sum(paired) / len(paired) if paired else None,
        "gg_engine": "pytecgg", "gg_version": "1.3.0",
    }


def _build_tec_method_comparison(
    *,
    hours: float,
    station: str | None,
    limit: int,
) -> TecMethodComparisonResponse:
    from zgiis.processing.gg_calibration import (
        method_catalog,
        references,
    )

    # Bound samples per receiver: a busy site must not hide the other stations.
    from zgiis.cors.stations import ZIMBABWE_CORS_STATIONS
    codes = [station] if station else [s.code.lower().rstrip("_") for s in ZIMBABWE_CORS_STATIONS]
    codes = list(dict.fromkeys(codes))
    if station:
        gopi_rows = _build_live_vtec(
            hours=hours, station=station, limit=limit, enrich_geometry=False,
        )
    else:
        # One read for the whole network, on the session that is already open.
        db = _db()
        frame = pd.DataFrame()
        if db is not None:
            fetch_limit = max(int(limit) * 2, 80)
            frame = db.query_recent_per_station(
                hours=hours, stations=codes, per_station_limit=fetch_limit,
            )
        gopi_rows = _build_live_vtec(
            hours=hours,
            station=None,
            limit=limit,
            enrich_geometry=False,
            frame=frame,
            cap_per_station=True,
        )
    # Tag as GOPI for comparison UI even when DB method strings vary.
    gopi: list[LiveObservation] = []
    for obs in gopi_rows:
        gopi.append(
            obs.model_copy(
                update={
                    "tec_method": obs.tec_method or "gopi_live",
                    "bias_method": obs.bias_method or "gopi_seemala_or_live_code",
                }
            )
        )

    from zgiis.live.pytecgg_service import snapshot as pytecgg_snapshot
    network = pytecgg_snapshot().get("zimbabwe", {})
    gg, stations, summary = _actual_pytecgg_summary(gopi, codes, network)
    methods = method_catalog()
    for method in methods:
        if method["id"] == "gg":
            method.update(engine="pytecgg_1_3_0", calibration=(
                "Actual PyTECGg 1.3.0 on raw GPS code/phase and navigation; "
                "350 km shell, 20-degree mask, degree 3, batch_size_epochs=30. "
                "Same engine and scheduler as SANSA; receiver biases fitted independently."))
    note = (
        "G is unchanged live GOPI code TEC (30-degree mask). Gg is actual PyTECGg 1.3.0 "
        "(20-degree mask), using the same configuration and calibration cycle as SANSA. "
        "Only fresh package results are shown; no custom-fit, neighbour adjustment or GOPI substitute is used. "
        "Per-satellite latest-epoch VTEC and zenith VEq are different quantities. "
        "Stations awaiting valid raw phase arcs remain pending."
    )
    return TecMethodComparisonResponse(
        available=bool(gopi or gg),
        hours=hours,
        sample_limit=limit,
        gopi=gopi,
        gg=gg,
        stations=stations,
        methods=[TecMethodInfo(**m) for m in methods],
        references=[TecMethodReference(**r) for r in references()],
        note=note,
        summary=summary,
    )


@router.get("/tec-method-comparison", response_model=TecMethodComparisonResponse)
async def tec_method_comparison(
    hours: float = Query(6.0, ge=0.5, le=48),
    station: str | None = Query(None),
    limit: int = Query(2500, ge=100, le=10000),
    _=Depends(require_api_key),
):
    """Compare unchanged GOPI G with actual collector-produced PyTECGg Gg.

    G uses a 30-degree mask; Gg follows the notebook's 20-degree mask.
    Zimbabwe and SANSA Gg share the same engine, cycle and output rules.
    """
    # Cap work: comparison UI does not need 10k samples and two parallel builds
    # were hanging the single uvicorn worker (socket hang-ups → blank page).
    hours = float(min(8.0, max(0.5, hours)))
    limit = int(min(600, max(100, limit)))
    cache_key = (round(hours, 1), (station or "").lower() or None, limit)
    now = time.time()
    cached = _TEC_METHOD_CMP_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _TEC_METHOD_CMP_CACHE_TTL_S:
        return cached[1]

    inflight = _TEC_METHOD_CMP_INFLIGHT.get(cache_key)
    if inflight is None or inflight.done():
        async def _build_and_cache() -> TecMethodComparisonResponse:
            try:
                result = await asyncio.to_thread(
                    _build_tec_method_comparison,
                    hours=hours,
                    station=station,
                    limit=limit,
                )
                if result.available:
                    _TEC_METHOD_CMP_CACHE[cache_key] = (time.time(), result)
                return result
            finally:
                if _TEC_METHOD_CMP_INFLIGHT.get(cache_key) is asyncio.current_task():
                    _TEC_METHOD_CMP_INFLIGHT.pop(cache_key, None)

        inflight = asyncio.create_task(_build_and_cache())
        _TEC_METHOD_CMP_INFLIGHT[cache_key] = inflight

        def _log_unobserved_failure(task: asyncio.Future) -> None:
            if task.cancelled():
                return
            exc = task.exception()
            if exc is not None:
                log.error("tec-method-comparison background build failed", exc_info=exc)

        inflight.add_done_callback(_log_unobserved_failure)

    try:
        return await asyncio.wait_for(
            asyncio.shield(inflight),
            timeout=_TEC_METHOD_CMP_WAIT_S,
        )
    except asyncio.TimeoutError:
        log.warning("tec-method-comparison is still building; returning a pending response")
        return TecMethodComparisonResponse(
            available=False,
            hours=hours,
            sample_limit=limit,
            note="Live comparison is still reading the database.",
        )


@router.get("/tec-method-periods")
async def tec_method_periods(
    day: str | None = Query(None),
    _=Depends(require_api_key),
):
    """Measured GOPI, Gg, and global TEC for morning, afternoon, and night.

    Values come from the hourly log. A part of the day with no stored
    measurements is left empty.
    """
    selected = (day or "").strip()[:10]
    if selected and (len(selected) != 10 or selected[4] != "-" or selected[7] != "-"):
        selected = ""
    cache_key = selected
    now = time.time()
    cached = _TEC_METHOD_PERIOD_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _TEC_METHOD_CMP_CACHE_TTL_S:
        return cached[1]
    from zgiis.processing.tec_method_hour_log import period_comparison

    result = await asyncio.to_thread(period_comparison, selected or None)
    _TEC_METHOD_PERIOD_CACHE[cache_key] = (time.time(), result)
    return result


@router.get("/vtec-by-station", response_model=list[LiveStationVtecSeries])
async def live_vtec_by_station(
    hours: float = Query(6.0, ge=0.5, le=168),
    resample_minutes: int = Query(2, ge=1, le=60),
    latest_only: bool = Query(False),
    day: str | None = Query(None, max_length=10),
    stations: str | None = Query(None, max_length=1024),
    _=Depends(require_api_key),
):
    """Binned live NTRIP VTEC vs time for every Zimbabwe CORS station.

    Used by the National Dashboard / TEC heat-map pages so operators can verify
    station VTEC against the map snapshot. Prefers absolute code TEC
    (``code_live`` from the NTRIP pipeline). Aggregation stays in SQL so
    continuous ingest cannot stall the chart endpoint.

    ``latest_only`` skips the history bins and returns the 15-minute Gopi
    satellite consensus. The ionosphere card uses that path so a slow chart
    query cannot blank the current station mean.
    """
    selected_stations = tuple(sorted({code.strip().lower().rstrip("_") for code in stations.split(",") if code.strip()})) if isinstance(stations, str) else None
    if latest_only:
        global _VTEC_LATEST_CACHE
        now = time.time()
        if _VTEC_LATEST_CACHE and (now - _VTEC_LATEST_CACHE[0]) < _VTEC_LATEST_CACHE_TTL_S:
            return _VTEC_LATEST_CACHE[1]
        result = await asyncio.get_running_loop().run_in_executor(
            _FRESH_EXECUTOR,
            _build_live_vtec_latest,
        )
        _VTEC_LATEST_CACHE = (now, result)
        return result

    selected_day = (day or "").strip()
    if selected_day:
        try:
            parsed_day = datetime.strptime(selected_day, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="day must be YYYY-MM-DD") from exc
        if parsed_day.date() > datetime.now(tz=timezone.utc).date():
            raise HTTPException(status_code=400, detail="day cannot be in the future")
        selected_day = parsed_day.date().isoformat()
    else:
        selected_day = ""

    cache_key = (selected_day or float(hours), int(resample_minutes))
    if selected_stations is not None:
        cache_key = (*cache_key, selected_stations)
    now = time.time()
    today_utc = datetime.now(tz=timezone.utc).date().isoformat()
    cache_ttl = 300.0 if (selected_day and selected_day < today_utc) or (not selected_day and hours >= 48) else _VTEC_BY_STATION_CACHE_TTL_S
    cached = _VTEC_BY_STATION_CACHE.get(cache_key)
    if cached and (now - cached[0]) < cache_ttl:
        return cached[1]

    inflight = _VTEC_BY_STATION_INFLIGHT.get(cache_key)
    if inflight is None or inflight.done():
        async def _build_and_cache() -> list[LiveStationVtecSeries]:
            try:
                result = await asyncio.get_running_loop().run_in_executor(
                    _HISTORY_EXECUTOR if (selected_day or hours >= 48) else _CHART_EXECUTOR,
                    lambda h=hours, step=resample_minutes, chosen=selected_day: _build_live_vtec_by_station(
                        hours=h,
                        resample_minutes=step,
                        day=chosen or None,
                        **({"station_codes": selected_stations} if selected_stations is not None else {}),
                    ),
                )
            except Exception:
                log.warning("live vtec-by-station build failed", exc_info=True)
                result = []
            finally:
                if _VTEC_BY_STATION_INFLIGHT.get(cache_key) is asyncio.current_task():
                    _VTEC_BY_STATION_INFLIGHT.pop(cache_key, None)
            # [] is a failed connection. A completed read returns the station catalog,
            # including a day that truly has no bins. Caching [] made the chart say
            # "No measured GOPI" until the TTL expired and the next connect also failed.
            if result:
                _VTEC_BY_STATION_CACHE[cache_key] = (time.time(), result)
                return result
            previous = _VTEC_BY_STATION_CACHE.get(cache_key)
            if previous is not None and any(row.points for row in previous[1]):
                log.info("live vtec-by-station serving the last successful series after a failed read")
                return previous[1]
            return result

        inflight = asyncio.create_task(_build_and_cache())
        _VTEC_BY_STATION_INFLIGHT[cache_key] = inflight

    # The page retries. This wait lets a finished build fill the cache even if
    # the first browser call has already moved on.
    wait_s = 40.0 if (selected_day or hours >= 48) else 22.0
    try:
        return await asyncio.wait_for(asyncio.shield(inflight), timeout=wait_s)
    except asyncio.TimeoutError:
        previous = _VTEC_BY_STATION_CACHE.get(cache_key)
        if previous is not None and any(row.points for row in previous[1]):
            return previous[1]
        log.info("live vtec-by-station still reading; the chart will retry")
        return []


def _build_live_vtec_latest() -> list[LiveStationVtecSeries]:
    """One current code-TEC value per station for the ionosphere and CORS cards.

    Reads the same pooled station list as CORS Connected. A separate session
    connection was refused once the database client limit was full, and both
    cards then stayed on Unavailable.
    """
    from datetime import datetime, timezone

    from zgiis.cors.stations import ZIMBABWE_CORS_STATIONS

    from backend.routers.cors_network import _fresh_code_live_readings

    cutoff = datetime.now(tz=timezone.utc).timestamp() - 15 * 60
    fresh = _fresh_code_live_readings()
    series: list[LiveStationVtecSeries] = []
    for station in sorted(ZIMBABWE_CORS_STATIONS, key=lambda item: item.code):
        code = station.code.lower().rstrip("_")
        reading = fresh.get(code)
        points: list[LiveStationVtecPoint] = []
        latest: float | None = None
        if reading and datetime.fromisoformat(reading[1]).timestamp() >= cutoff:
            value, observed, count = reading
            latest = round(float(value), 2)
            points = [LiveStationVtecPoint(time=observed, vtec_tecu=latest, obs_count=count)]
        series.append(
            LiveStationVtecSeries(
                station=code,
                name=station.name,
                points=points,
                latest_vtec=latest,
                mean_vtec=latest,
            )
        )
    return series


def _utc_iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    else:
        value = value.astimezone(timezone.utc)
    return value.isoformat().replace("+00:00", "Z")


def _history_database_dsns() -> list[str]:
    """Pooler first, then the session database.

    The session port is capped and times out while the dashboard is open.
    The live station cards already read through the transaction pooler.
    """
    from zgiis.db.config import database_dsn, pooled_database_dsn

    seen: list[str] = []
    for dsn in (pooled_database_dsn(), database_dsn()):
        if dsn and dsn not in seen:
            seen.append(dsn)
    return seen


_BASELINE_CACHE: dict[str, object] = {"key": None, "rows": []}


def _build_station_baseline(end: datetime, days: int = 27) -> list[dict]:
    """Measured station VTEC for the same hour on each of the previous ``days`` days.

    Returns archive-shaped records (``observed`` plus per-station ``value``, ``time``
    and ``samples``) so the public-news comparison can use the stored measurements
    immediately, instead of waiting for published hourly bulletins to accumulate.
    Values use the same filters and 15-minute bins as the live station values.
    Nothing is estimated: a day or station with no stored data is simply absent.
    """
    import psycopg2

    step = 900
    anchor = datetime.fromtimestamp(int(end.timestamp() // step) * step, tz=timezone.utc)
    cached = _BASELINE_CACHE.get("key")
    # The news comparison tolerates 30 minutes, so a baseline anchored in the last 20 minutes is still valid.
    if cached and cached[1] == days and timedelta(0) <= anchor - cached[0] <= timedelta(minutes=20):
        return list(_BASELINE_CACHE["rows"])  # type: ignore[arg-type]
    dsns = _history_database_dsns()
    if not dsns:
        return []
    if time.monotonic() < float(_BASELINE_CACHE.get("retry_after") or 0):
        return []  # a recent read failed; do not make every request wait on it again

    def read_day(n: int):
        """One small query per day: the planner handles these far better than one batched query."""
        stop = anchor - timedelta(days=n)
        for dsn in dsns:
            conn = None
            try:
                conn = psycopg2.connect(dsn, connect_timeout=4)
                conn.autocommit = True
                with conn.cursor() as cur:
                    cur.execute("SET statement_timeout = '7000'")
                    cur.execute(
                        f"""
                        SELECT LOWER(RTRIM(station, '_')), floor(extract(epoch FROM time) / {step}),
                               MAX(time), AVG(vtec_tecu)
                        FROM vtec_obs
                        WHERE time > %s AND time <= %s
                          AND vtec_tecu > 0 AND vtec_tecu < 200
                          AND elevation_deg >= {ELEVATION_MIN_DEG:g}
                          AND tec_method LIKE %s AND tec_method NOT LIKE 'dlr_%%'
                        GROUP BY 1, 2
                        """,
                        ((stop - timedelta(hours=1)).isoformat(), stop.isoformat(), "%code_live%"),
                    )
                    return [(n, *row) for row in cur.fetchall()]
            except Exception as exc:
                message = str(exc).splitlines()[0]
                if "://" in message or "@" in message:
                    message = type(exc).__name__
                log.warning("station baseline day %s read failed: %s", n, message[:200])
            finally:
                if conn is not None:
                    conn.close()
        return None

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(read_day, range(1, days + 1)))
    rows = [row for day in results if day for row in day]
    if not rows:
        _BASELINE_CACHE["retry_after"] = time.monotonic() + 120
        return []
    bins: dict[tuple[int, str], list[tuple[datetime, float]]] = {}
    for n, station, _bucket, observed_at, vtec in rows:
        if not isinstance(observed_at, datetime):
            continue
        if observed_at.tzinfo is None:
            observed_at = observed_at.replace(tzinfo=timezone.utc)
        try:
            bins.setdefault((int(n), str(station)), []).append((observed_at, float(vtec)))
        except (TypeError, ValueError):
            continue
    by_day: dict[int, dict[str, dict]] = {}
    for (n, station), points in bins.items():
        by_day.setdefault(n, {})[station] = {
            "value": sum(value for _, value in points) / len(points),
            "time": max(when for when, _ in points).isoformat(),
            "samples": len(points),
        }
    result = [
        {"observed": (anchor - timedelta(days=n)).isoformat(), "stations": stations,
         "regions": None, "event": None, "kp": None}
        for n, stations in sorted(by_day.items())
    ]
    _BASELINE_CACHE.update(key=(anchor, days), rows=result)
    return list(result)


def _build_live_vtec_by_station(
    *,
    hours: float,
    resample_minutes: int,
    day: str | None = None,
    station_codes: tuple[str, ...] | None = None,
    bulletin_end: datetime | None = None,
) -> list[LiveStationVtecSeries]:
    """Binned GOPI history for the station charts.

    Tries the transaction pooler, then the session database. A failed connect
    returns an empty list so the caller can keep the last successful series.
    A completed query with no bins returns the station catalog.
    """
    import psycopg2

    from zgiis.cors.stations import ZIMBABWE_CORS_STATIONS

    catalog = {
        s.code.lower().rstrip("_"): s
        for s in ZIMBABWE_CORS_STATIONS
    }
    if station_codes is not None:
        import json
        from pathlib import Path
        from types import SimpleNamespace
        from zgiis.cors.west_africa import SITES as west_africa_sites
        from zgiis.cors.earthscope import SITES as earthscope_sites
        from zgiis.cors.magnetic_equator import SITES as magnetic_equator_sites

        source = Path(__file__).resolve().parents[2] / "frontend/lib/southAfricaCorsCatalog.json"
        regional = json.loads(source.read_text()) + west_africa_sites + earthscope_sites + magnetic_equator_sites
        for site in regional:
            code = str(site["code"]).lower().rstrip("_")
            catalog.setdefault(code, SimpleNamespace(name=site["name"]))
        catalog = {code: station for code, station in catalog.items() if code in station_codes}
    empty = [
        LiveStationVtecSeries(station=code, name=station.name, points=[])
        for code, station in sorted(catalog.items(), key=lambda item: item[0])
    ]
    dsns = _history_database_dsns()
    if not dsns:
        return []

    day_start = None
    day_end = None
    if day:
        day_start = datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        day_end = day_start + timedelta(days=1)
    since = (datetime.now(tz=timezone.utc) - timedelta(hours=hours)).isoformat()
    step = max(1, int(resample_minutes))
    if day_start is not None or hours >= 24:
        timeout_ms = 45000
    elif hours >= 12:
        timeout_ms = 25000
    else:
        timeout_ms = 12000
    time_sql = "time >= %s AND time < %s" if day_start is not None else "time >= %s"
    time_params = (
        (day_start.isoformat(), day_end.isoformat())
        if day_start is not None and day_end is not None
        else (since,)
    )
    historical_day = day_start is not None and day_start.date() < datetime.now(tz=timezone.utc).date()
    if bulletin_end is not None:
        hour = timedelta(hours=1)
        previous_end = bulletin_end - timedelta(days=1)
        time_sql = "((time > %s AND time <= %s) OR (time > %s AND time <= %s))"
        time_params = tuple(when.isoformat() for when in (bulletin_end - hour, bulletin_end, previous_end - hour, previous_end))
        timeout_ms = 8000
    scope_sql = " AND LOWER(RTRIM(station, '_')) = ANY(%s)" if station_codes is not None else ""
    scope_params = (list(catalog),) if station_codes is not None else ()
    bin_rows = None
    latest_rows = None
    for dsn in dsns:
        conn = None
        try:
            conn = psycopg2.connect(dsn, connect_timeout=4 if bulletin_end is not None else 20)
            conn.autocommit = True
            with conn.cursor() as cur:
                cur.execute(f"SET statement_timeout = '{timeout_ms}'")
                cur.execute(
                    f"""
                    SELECT LOWER(RTRIM(station, '_')) AS station,
                           to_timestamp(
                             floor(extract(epoch FROM time) / %s) * %s
                           ) AT TIME ZONE 'UTC' AS bucket,
                           MAX(time) AS observed_at,
                           AVG(vtec_tecu) AS vtec_tecu,
                           COUNT(*) AS obs_count
                    FROM vtec_obs
                    WHERE {time_sql}
                      {scope_sql}
                      AND vtec_tecu IS NOT NULL
                      AND vtec_tecu > 0
                      AND vtec_tecu < 200
                      AND elevation_deg >= {ELEVATION_MIN_DEG:g}
                      AND tec_method LIKE %s
                      AND tec_method NOT LIKE 'dlr_%%'
                    GROUP BY 1, 2
                    ORDER BY 1, 2
                    """,
                    (float(step * 60), float(step * 60), *time_params, *scope_params, "%code_live%"),
                )
                bin_rows = cur.fetchall()
                if historical_day or bulletin_end is not None:
                    latest_rows = []
                    break
                latest_since = (datetime.now(tz=timezone.utc) - timedelta(minutes=15)).isoformat()
                cur.execute(
                    f"""
                    SELECT LOWER(RTRIM(station, '_')) AS station,
                           AVG(vtec_tecu) AS mean_vtec
                    FROM vtec_obs
                    WHERE time >= %s
                      {scope_sql}
                      AND vtec_tecu > 0
                      AND vtec_tecu < 200
                      AND elevation_deg >= {ELEVATION_MIN_DEG:g}
                      AND tec_method LIKE %s
                    GROUP BY 1
                    """,
                    (latest_since, *scope_params, "%code_live%"),
                )
                latest_rows = cur.fetchall()
            break
        except Exception as exc:
            bin_rows = None
            latest_rows = None
            message = str(exc).splitlines()[0]
            if "://" in message or "@" in message:
                message = type(exc).__name__
            log.warning("live vtec-by-station read failed: %s", message[:240])
        finally:
            if conn is not None:
                conn.close()
    if bin_rows is None or latest_rows is None:
        return []

    gopi_by: dict[str, float] = {}
    for code, mean in latest_rows:
        key = str(code or "").lower().rstrip("_")
        try:
            value = float(mean)
        except (TypeError, ValueError):
            continue
        if key and value > 0:
            gopi_by[key] = round(value, 2)

    points_by: dict[str, list[LiveStationVtecPoint]] = {code: [] for code in catalog}
    for station, bucket, observed_at, vtec, obs_count in bin_rows:
        key = str(station or "").lower().rstrip("_")
        if key not in points_by:
            continue
        try:
            value = float(vtec)
        except (TypeError, ValueError):
            continue
        if not (value > 0 and value < 200):
            continue
        # The selected-map mean needs simultaneous bins across receivers.
        when = bucket if station_codes is not None else observed_at if isinstance(observed_at, datetime) else bucket
        if not isinstance(when, datetime):
            continue
        stamp = _utc_iso(when)
        if not stamp:
            continue
        try:
            count = int(obs_count or 0)
        except (TypeError, ValueError):
            count = 0
        points_by[key].append(
            LiveStationVtecPoint(time=stamp, vtec_tecu=round(value, 2), obs_count=count)
        )

    series: list[LiveStationVtecSeries] = []
    for code, station in sorted(catalog.items(), key=lambda item: item[0]):
        points = points_by.get(code) or []
        values = [point.vtec_tecu for point in points]
        latest = gopi_by.get(code)
        if latest is None and points:
            latest = points[-1].vtec_tecu
        series.append(
            LiveStationVtecSeries(
                station=code,
                name=station.name,
                points=points,
                latest_vtec=latest,
                mean_vtec=round(sum(values) / len(values), 2) if values else None,
            )
        )
    return series if any(row.points for row in series) else empty


@router.get("/zimbabwe-scientific-plots")
async def zimbabwe_scientific_plots(
    hours: float = Query(24.0, ge=6.0, le=72.0),
    resample_minutes: int = Query(15, ge=5, le=60),
    day: str | None = Query(None),
    archive_only: bool = Query(False),
    _=Depends(require_api_key),
):
    """Four scientific TEC plots for Zimbabwe with observation-based uncertainty.

    1. Diurnal N/C/S latitudinal VTEC (IQR bands)
    2. Seasonal equinox/solstice composites from CMN archive (where available)
    3. TEC versus approximate MODIP along the N–S CORS transect
    4. Quiet (Kp<3) vs disturbed (Kp≥3) diurnal composites

    Values are never synthesised — missing seasons/regimes are flagged.
    """
    hours = float(min(48.0, max(6.0, hours)))
    resample_minutes = int(min(60, max(5, resample_minutes)))
    selected_day = (day or "").strip()[:10]
    if selected_day and len(selected_day) != 10:
        selected_day = ""
    if archive_only:
        global _SEASONAL_ARCHIVE_CACHE
        now = time.time()
        cached_archive = _SEASONAL_ARCHIVE_CACHE
        if cached_archive and (now - cached_archive[0]) < _SCI_PLOTS_CACHE_TTL_S:
            return cached_archive[1]
        archive_result = await asyncio.to_thread(_seasonal_archive_payload)
        _SEASONAL_ARCHIVE_CACHE = (time.time(), archive_result)
        return archive_result

    cache_key = (round(hours, 1), resample_minutes, selected_day)
    now = time.time()
    cached = _SCI_PLOTS_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _SCI_PLOTS_CACHE_TTL_S:
        return cached[1]

    result = await asyncio.to_thread(
        _build_scientific_plots,
        hours=hours,
        resample_minutes=resample_minutes,
        day=selected_day or None,
    )
    _SCI_PLOTS_CACHE[cache_key] = (time.time(), result)
    return result


def _empty_percentile(hours: int = 24) -> dict:
    return {"p50": [None] * hours, "p25": [None] * hours, "p75": [None] * hours, "n": [0] * hours}


def _seasonal_archive_payload() -> dict:
    """Equinox/solstice diurnal curves from the packaged CMN file. No database."""
    from zgiis.processing.zimbabwe_scientific_plots import build_seasonal_equinox_solstice

    seasonal = build_seasonal_equinox_solstice()
    hours = list(range(24))
    band = _empty_percentile()
    return {
        "generated_at": datetime.now(tz=timezone.utc).isoformat(),
        "hours": 24,
        "resample_minutes": 60,
        "day": None,
        "logged_days": [],
        "diurnal_latband": {
            "hours": hours,
            "northern": band,
            "central": _empty_percentile(),
            "southern": _empty_percentile(),
            "station_counts": {"northern": 0, "central": 0, "southern": 0},
            "sample_count": 0,
            "note": "Live latitude bands are loaded separately from measured CORS bins.",
        },
        "seasonal": seasonal,
        "modip_transect": {"points": [], "regression": None},
        "quiet_disturbed": {
            "hours": hours,
            "quiet": _empty_percentile(),
            "disturbed": _empty_percentile(),
            "quiet_sample_count": 0,
            "disturbed_sample_count": 0,
            "kp_threshold": 3.0,
            "available": False,
        },
        "integrity": {
            "no_synthetic_tec": True,
            "uncertainty": "Seasonal curves are hourly medians from the CMN archive.",
            "seasonal_archive_limited": not all(
                bool(season.get("available")) for season in seasonal.get("seasons") or []
            ),
            "modip_approximate": True,
        },
    }


def _build_scientific_plots(*, hours: float, resample_minutes: int, day: str | None = None) -> dict:
    from zgiis.processing.zimbabwe_scientific_plots import build_zimbabwe_scientific_plots
    from zgiis.space_weather.fetch_indices import _fetch_noaa_kp_history, _parse_kp_value

    kp_points: list[dict] = []
    try:
        for row in _fetch_noaa_kp_history() or []:
            if not isinstance(row, dict):
                continue
            t = row.get("time_tag") or row.get("time")
            v = _parse_kp_value(row)
            if t is None or v is None:
                continue
            kp_points.append({"t": str(t), "v": float(v)})
    except Exception:
        log.debug("scientific plots: could not preload Kp", exc_info=True)

    return build_zimbabwe_scientific_plots(
        hours=hours,
        resample_minutes=resample_minutes,
        kp_points=kp_points,
        day=day,
    )


@router.get("/north-south-tec-research")
async def north_south_tec_research(
    hours: float = Query(24.0, ge=1.0, le=720.0),
    resample_minutes: int = Query(15, ge=1, le=60),
    _=Depends(require_api_key),
):
    """North–South Zimbabwe VTEC research payload from live CORS archive.

    Returns station metadata, quality metrics, suggested N–S transect, and
    binned VTEC time series for interactive spatial analysis. Values are never
    synthesised — empty ranges report an explicit unavailable message.
    """
    hours = float(min(720.0, max(1.0, hours)))
    # Cap aggressive queries when the archive is short (typical live retention).
    resample_minutes = int(min(60, max(1, resample_minutes)))
    if hours > 48:
        resample_minutes = max(resample_minutes, 15)
    if hours > 168:
        resample_minutes = max(resample_minutes, 30)

    cache_key = (round(hours, 1), resample_minutes)
    now = time.time()
    cached = _NS_RESEARCH_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _NS_RESEARCH_CACHE_TTL_S:
        return cached[1]

    result = await asyncio.to_thread(
        _build_north_south_tec_research,
        hours=hours,
        resample_minutes=resample_minutes,
    )
    _NS_RESEARCH_CACHE[cache_key] = (time.time(), result)
    return result


def _build_north_south_tec_research(*, hours: float, resample_minutes: int) -> dict:
    from zgiis.processing.north_south_tec_research import build_north_south_tec_research

    return build_north_south_tec_research(
        hours=hours,
        resample_minutes=resample_minutes,
        db=_db(),
    )


@router.get("/stations", response_model=list[StationLiveStatus])
def live_stations(_=Depends(require_api_key)):
    # FastAPI runs synchronous routes in its worker pool. These database reads
    # must not block the event loop used by comparison refreshes and health.
    from backend.live_manager import status as live_status
    from zgiis.cors.stations import stations_for_map_live
    live = live_status()
    streams = live.get("streams") or {}
    mon = _monitor()
    stations = stations_for_map_live(streams)
    latest_by_station: dict = {}
    mean_by_station: dict = {}
    db = _db()
    try:
        live_window_s = 20 * 60
        # The collector holds one caster socket and gives each connected
        # ZINGSA station about a minute. A full pass of the stations that
        # are actually online takes roughly 15 minutes, so a 90-second
        # cutoff leaves every card except the current socket blank. Show
        # the mean TEC from each station's latest visit during that pass.
        # Stations with no measurement in the pass stay empty.
        reader = getattr(type(db), "live_station_mean_vtec", None) if db is not None else None
        if reader is not None:
            mean_by_station = {
                str(code).lower().rstrip("_"): value
                for code, value in (db.live_station_mean_vtec(seconds=live_window_s) or {}).items()
            }
            latest_by_station = {code: {"vtec_tecu": value} for code, value in mean_by_station.items()}
        else:
            df = db.query_recent(hours=live_window_s / 3600.0) if db else None
            if df is not None and not df.empty and "station" in df.columns:
                if "tec_method" in df.columns:
                    method = df["tec_method"].astype(str)
                    live_mask = method.str.contains("live", case=False, na=False)
                    live_mask &= ~method.str.contains("dlr|archive|rinex|cmn", case=False, na=False)
                    df = df[live_mask]
                if "time" in df.columns:
                    observed_at = pd.to_datetime(df["time"], utc=True, errors="coerce")
                    cutoff = datetime.now(timezone.utc) - timedelta(seconds=live_window_s)
                    df = df[observed_at >= cutoff]
                if not df.empty:
                    latest = df.sort_values("time").groupby("station").tail(1).set_index("station")
                    latest_by_station = latest.to_dict(orient="index")
                    if "vtec_tecu" in df.columns:
                        mean_by_station = df.groupby("station")["vtec_tecu"].mean().to_dict()
    except Exception:
        latest_by_station = {}
        mean_by_station = {}

    result = []
    for s in stations:
        lat_ms = None
        msg_rt = None
        stale = True
        last_vtec = s.current_tec if s.current_tec else None
        code = s.code.lower()
        stream = streams.get(code)
        if mon:
            try:
                stats = mon.latency(code)
                lat_ms = stats.get("mean_ms")
                msg_rt = mon.msg_rate(code)
                stale = mon.is_stale(code)
            except Exception:
                pass
        if code in latest_by_station:
            stale = False
            last_vtec = float(mean_by_station.get(code, latest_by_station[code].get("vtec_tecu") or 0.0))
        # A TCP connection without a recent decoded MSM message is not live
        # station data. Keep it stale and do not expose a cached TEC value.
        if stale:
            last_vtec = None
        result.append(StationLiveStatus(
            code=s.code,
            name=s.name,
            lat=s.lat,
            lon=s.lon,
            latency_ms=lat_ms,
            msg_rate=msg_rt,
            stale=stale,
            last_vtec=last_vtec,
        ))
    return result


@router.get("/vtec-health", response_model=LiveVtecHealth)
async def live_vtec_health(_=Depends(require_api_key)):
    """Operational live VTEC health for dashboard banners and diagnostics."""
    from zgiis.live.vtec_health import build_live_vtec_health

    payload = await asyncio.to_thread(build_live_vtec_health)
    return LiveVtecHealth(
        **{
            **payload,
            "stations": [LiveVtecStationHealth(**row) for row in payload.get("stations") or []],
        }
    )


@router.get("/pipeline-status", response_model=LivePipelineStatus)
def pipeline_status(_=Depends(require_api_key)):
    # This status read can wait on the database; keep that wait off the event loop.
    import os

    from backend.live_manager import status as live_status
    # Skip full-table COUNT(*) — under continuous NTRIP ingest that scans
    # the observation table and stalls every dashboard poll.
    s = live_status(include_record_counts=False)
    db = _db()
    record_count = 0
    # The dedicated collector writes Supabase. This API process does not
    # start NTRIP, so the hour count has to come from the database or the
    # dashboard reports the pipeline as stopped while rows are still arriving.
    recent_record_count_1h = int(s.get("recent_vtec_records_1h") or 0)
    active_streams = int(s["active_streams"] or 0)
    streams = dict(s.get("streams") or {})
    message = s.get("message")
    ingest_enabled = bool(s.get("ingest_enabled", True))
    try:
        if db is not None:
            recent_record_count_1h = int(db.recent_code_live_count(hours=1.0))
            if active_streams == 0:
                from zgiis.cors.stations import is_surveyor_general

                codes = [
                    code
                    for code in db.recent_code_live_station_codes(hours=0.25)
                    if code and not is_surveyor_general(code)
                ]
                if codes:
                    active_streams = len(codes)
                    ingest_enabled = True
                    message = "Dedicated collector is storing live TEC for the ZINGSA stations."
    except Exception as exc:
        log.warning("pipeline recent TEC count failed: %s", exc)
    db_backend = s.get("db_backend") or "supabase"
    if db_backend == "unknown":
        db_backend = "supabase"
    try:
        if db:
            db_backend = db.backend
    except Exception:
        if db_backend == "unknown":
            db_backend = "supabase"
    return LivePipelineStatus(
        ntrip_configured=s["configured"] or active_streams > 0,
        active_streams=active_streams,
        streams=streams,
        db_backend=db_backend,
        db_env_key=s.get("db_env_key"),
        db_host_kind=s.get("db_host_kind", "supabase"),
        record_count=record_count,
        recent_record_count_1h=recent_record_count_1h,
        diagnostics=s.get("diagnostics") or {},
        runtime_mode=s.get("runtime_mode", "persistent-process"),
        ingest_enabled=ingest_enabled,
        message=message,
    )


@router.get("/ntrip-status", response_model=NtripProbeResponse)
async def ntrip_status(
    refresh: bool = Query(False),
    listen_sec: float = Query(4.0, ge=2.0, le=12.0),
    _=Depends(require_api_key),
):
    """Cached live NTRIP probe — real caster TCP/RTCM decode, refreshed every ~2 min."""
    from zgiis.live.ntrip_status_cache import get_cached_ntrip_probe

    payload = get_cached_ntrip_probe(refresh=refresh, listen_sec=listen_sec)
    return NtripProbeResponse(**payload)


@router.post("/ntrip-probe", response_model=NtripProbeResponse)
async def ntrip_probe(
    listen_sec: float = Query(6.0, ge=2.0, le=20.0),
    _=Depends(require_api_key),
):
    """Probe each configured NTRIP mountpoint without stopping the live collector."""
    from zgiis.live.ntrip_status_cache import get_cached_ntrip_probe

    payload = get_cached_ntrip_probe(refresh=True, listen_sec=listen_sec)
    return NtripProbeResponse(**payload)


@router.websocket("/stream")
async def live_stream(ws: WebSocket):
    await ws.accept()
    db = _db()
    try:
        last_latest_time: str | None = None
        while True:
            if db:
                try:
                    df = db.query_recent(hours=0.1)
                    if not df.empty:
                        latest_time = str(df["time"].max())
                        if latest_time != last_latest_time:
                            last_latest_time = latest_time
                            latest = df.tail(10)
                            rows = []
                            for _, row in latest.iterrows():
                                rows.append({
                                    "time": str(row.get("time", "")),
                                    "station": str(row.get("station", "")),
                                    "vtec_tecu": float(row["vtec_tecu"]) if "vtec_tecu" in row else None,
                                })
                            await ws.send_text(json.dumps(rows))
                except Exception:
                    pass
            await asyncio.sleep(5)
    except WebSocketDisconnect:
        pass
