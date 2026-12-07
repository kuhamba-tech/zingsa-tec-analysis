"""ICAO TEC spatial and temporal gradient maps.

Spatial gradient is the Scharr operator on the 1° median-filtered TEC grid
(Matamba and Danskin, 2022; Scharr, 2000). The complex 3×3 kernel is

    -3-3i   -10i    3-3i
    -10       0      10
    -3+3i    10i    3+3i

divided by 32, so a change of 1 TECU per degree on this grid has magnitude 1.
The map shows that magnitude in TECU/deg.

Temporal gradient splits the same 15-minute window in half. It is the second
map minus the first, divided by half the window (7.5 min), in TECU/min.

Every 1° cell that meets the Zimbabwe outline is coloured. An empty cell
inside the country takes the nearest measured bin before the median filter
and the Scharr gradient. Cells outside the outline stay empty. The temporal
map uses that same country fill when both halves of the window have pierce
points. Empty inputs stay empty.
"""
from __future__ import annotations

import json
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeout, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import numpy as np

from zgiis.maps.zimbabwe_land import cell_intersects_zimbabwe
from zgiis.processing.elevation_mask import ELEVATION_MIN_DEG

log = logging.getLogger(__name__)

WINDOW_MINUTES = 15.0
GRID_DEG = 1.0
MEDIAN_SIZE = 7
MIN_IPPS = 8
_CACHE_S = 90.0
_FAIL_CACHE_S = 30.0
# Serverless cold starts must wait for the first real map instead of returning
# an empty "calculating in background" payload that never finishes.
_COLD_WAIT_S = 18.0
_LAT_LIMIT = (-40.0, 5.0)
_LON_LIMIT = (10.0, 50.0)

# Real part is eastward, imaginary part is northward, then /32.
_SCHARR_EAST = np.array(
    [[-3.0, 0.0, 3.0], [-10.0, 0.0, 10.0], [-3.0, 0.0, 3.0]],
    dtype=float,
) / 32.0
_SCHARR_NORTH = np.array(
    [[-3.0, -10.0, -3.0], [0.0, 0.0, 0.0], [3.0, 10.0, 3.0]],
    dtype=float,
) / 32.0

_cache_lock = threading.Lock()
_cache: tuple[float, dict[str, Any]] | None = None


def scharr_components(grid: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """East and north derivatives in TECU per grid step. Incomplete 3×3 stays empty."""
    values = np.asarray(grid, dtype=float)
    east = np.full(values.shape, np.nan)
    north = np.full(values.shape, np.nan)
    rows, cols = values.shape
    for i in range(1, rows - 1):
        for j in range(1, cols - 1):
            window = values[i - 1 : i + 2, j - 1 : j + 2]
            if not np.isfinite(window).all():
                continue
            east[i, j] = float(np.sum(window * _SCHARR_EAST))
            north[i, j] = float(np.sum(window * _SCHARR_NORTH))
    return east, north


def scharr_magnitude(grid: np.ndarray) -> np.ndarray:
    east, north = scharr_components(grid)
    return np.hypot(east, north)


def _median_filter(grid: np.ndarray, size: int = MEDIAN_SIZE) -> np.ndarray:
    pad = size // 2
    padded = np.pad(grid, pad, mode="edge")
    out = np.empty_like(grid, dtype=float)
    rows, cols = grid.shape
    for i in range(rows):
        window = padded[i : i + size]
        for j in range(cols):
            out[i, j] = float(np.median(window[:, j : j + size]))
    return out


def _nearest_fill(grid: np.ndarray) -> np.ndarray:
    finite = np.argwhere(np.isfinite(grid))
    if finite.size == 0:
        return grid
    missing = np.argwhere(~np.isfinite(grid))
    if missing.size == 0:
        return grid
    out = grid.copy()
    for i, j in missing:
        nearest = int(np.argmin((finite[:, 0] - i) ** 2 + (finite[:, 1] - j) ** 2))
        out[i, j] = grid[finite[nearest, 0], finite[nearest, 1]]
    return out


def _bounds(lat: np.ndarray, lon: np.ndarray) -> tuple[int, int, int, int] | None:
    lat_bin = np.floor(lat).astype(int)
    lon_bin = np.floor(lon).astype(int)
    lat0, lat1 = int(lat_bin.min()), int(lat_bin.max())
    lon0, lon1 = int(lon_bin.min()), int(lon_bin.max())
    if lat1 - lat0 + 1 > 40 or lon1 - lon0 + 1 > 40:
        return None
    if lat1 - lat0 < 2 or lon1 - lon0 < 2:
        return None
    return lat0, lat1, lon0, lon1


def _bin_median(
    lat: np.ndarray,
    lon: np.ndarray,
    tec: np.ndarray,
    bounds: tuple[int, int, int, int],
) -> tuple[np.ndarray, np.ndarray]:
    lat0, lat1, lon0, lon1 = bounds
    nlat = lat1 - lat0 + 1
    nlon = lon1 - lon0 + 1
    buckets: list[list[list[float]]] = [[[] for _ in range(nlon)] for _ in range(nlat)]
    lat_bin = np.floor(lat).astype(int)
    lon_bin = np.floor(lon).astype(int)
    for lat_i, lon_i, value in zip(lat_bin, lon_bin, tec):
        row = int(lat_i) - lat0
        col = int(lon_i) - lon0
        if 0 <= row < nlat and 0 <= col < nlon:
            buckets[row][col].append(float(value))
    grid = np.full((nlat, nlon), np.nan)
    occupied = np.zeros((nlat, nlon), dtype=bool)
    for i in range(nlat):
        for j in range(nlon):
            if buckets[i][j]:
                grid[i, j] = float(np.median(buckets[i][j]))
                occupied[i, j] = True
    return grid, occupied


def _zimbabwe_cells(shape: tuple[int, int], bounds: tuple[int, int, int, int]) -> np.ndarray:
    """Cells whose 1° square meets the Zimbabwe outline."""
    lat0, _, lon0, _ = bounds
    mask = np.zeros(shape, dtype=bool)
    nlat, nlon = shape
    for i in range(nlat):
        for j in range(nlon):
            mask[i, j] = cell_intersects_zimbabwe(float(lat0 + i), float(lon0 + j), GRID_DEG)
    return mask


def _country_bounds() -> tuple[int, int, int, int]:
    """Integer 1° cells that meet the Zimbabwe outline."""
    lats: list[int] = []
    lons: list[int] = []
    for lat in range(-23, -14):
        for lon in range(25, 34):
            if cell_intersects_zimbabwe(float(lat), float(lon), GRID_DEG):
                lats.append(lat)
                lons.append(lon)
    return min(lats), max(lats), min(lons), max(lons)


def _union_bounds(
    measured: tuple[int, int, int, int],
    country: tuple[int, int, int, int],
) -> tuple[int, int, int, int]:
    """Cover the pierce-point bins and the country, without an unbounded grid."""
    lat0 = min(measured[0], country[0])
    lat1 = max(measured[1], country[1])
    lon0 = min(measured[2], country[2])
    lon1 = max(measured[3], country[3])
    if lat1 - lat0 + 1 > 40 or lon1 - lon0 + 1 > 40:
        return measured
    return lat0, lat1, lon0, lon1


def _scharr_filled(grid: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Scharr on the filled grid, including the outer cells of that grid."""
    padded = np.pad(grid, 1, mode="edge")
    east, north = scharr_components(padded)
    return east[1:-1, 1:-1], north[1:-1, 1:-1]


def _filtered(lat, lon, tec, bounds: tuple[int, int, int, int]) -> tuple[np.ndarray, np.ndarray]:
    grid, occupied = _bin_median(lat, lon, tec, bounds)
    if not occupied.any():
        return grid, occupied
    return _median_filter(_nearest_fill(grid)), occupied


def _json_grid(values: np.ndarray, keep: np.ndarray) -> list[list[float | None]]:
    rows: list[list[float | None]] = []
    for i in range(values.shape[0]):
        row: list[float | None] = []
        for j in range(values.shape[1]):
            value = float(values[i, j])
            if not keep[i, j] or not np.isfinite(value):
                row.append(None)
            else:
                row.append(round(value, 4))
        rows.append(row)
    return rows


def _finite_stats(grid: list[list[float | None]]) -> tuple[float | None, float | None, float | None]:
    values = [cell for row in grid for cell in row if cell is not None]
    if not values:
        return None, None, None
    return round(max(values), 4), round(min(values), 4), round(sum(values) / len(values), 4)


def gradient_maps_from_pierce_points(
    points: list[tuple[datetime, float, float, float]],
    *,
    now: datetime | None = None,
    window_minutes: float = WINDOW_MINUTES,
) -> dict[str, Any]:
    """Build one spatial map and one temporal map from pierce-point TEC."""
    moment = now or datetime.now(timezone.utc)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    else:
        moment = moment.astimezone(timezone.utc)
    window = timedelta(minutes=window_minutes)
    half = window / 2
    start = moment - window
    mid = moment - half
    kept = []
    for stamp, lat, lon, tec in points:
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        else:
            stamp = stamp.astimezone(timezone.utc)
        if start < stamp <= moment and _screen(lat, lon, tec):
            kept.append((stamp, lat, lon, tec))
    empty = _empty_payload(moment, window_minutes, "Fewer than 8 pierce points in the 15-minute window.")
    if len(kept) < MIN_IPPS:
        return empty

    lat = np.array([item[1] for item in kept], dtype=float)
    lon = np.array([item[2] for item in kept], dtype=float)
    tec = np.array([item[3] for item in kept], dtype=float)
    ipp_bounds = _bounds(lat, lon)
    if ipp_bounds is None:
        return _empty_payload(moment, window_minutes, "Pierce points do not cover a 3 by 3 degree grid.")
    bounds = _union_bounds(ipp_bounds, _country_bounds())

    full, _occupied = _filtered(lat, lon, tec, bounds)
    inside = _zimbabwe_cells(full.shape, bounds)
    east, north = _scharr_filled(full)
    east = np.where(inside, east, np.nan)
    north = np.where(inside, north, np.nan)
    spatial = _json_grid(np.hypot(east, north), inside)
    spatial_max, _, spatial_mean = _finite_stats(spatial)
    east_abs = np.abs(east)
    north_abs = np.abs(north)
    east_max = float(np.nanmax(east_abs)) if np.isfinite(east_abs).any() else None
    north_max = float(np.nanmax(north_abs)) if np.isfinite(north_abs).any() else None

    first = [item for item in kept if item[0] <= mid]
    second = [item for item in kept if item[0] > mid]
    temporal: list[list[float | None]] | None = None
    temporal_note = "Both halves of the window need pierce points."
    if len(first) >= MIN_IPPS and len(second) >= MIN_IPPS:
        first_lat = np.array([item[1] for item in first])
        first_lon = np.array([item[2] for item in first])
        first_tec = np.array([item[3] for item in first])
        second_lat = np.array([item[1] for item in second])
        second_lon = np.array([item[2] for item in second])
        second_tec = np.array([item[3] for item in second])
        map_first, _occ_first = _filtered(first_lat, first_lon, first_tec, bounds)
        map_second, _occ_second = _filtered(second_lat, second_lon, second_tec, bounds)
        rate = (map_second - map_first) / (window_minutes / 2.0)
        both = inside & np.isfinite(map_first) & np.isfinite(map_second)
        temporal = _json_grid(rate, both)
        if not any(cell is not None for row in temporal for cell in row):
            temporal = None
            temporal_note = "The two half-window maps do not overlap on measured cells."
        else:
            temporal_note = ""

    temporal_max, temporal_min, temporal_mean = _finite_stats(temporal or [])
    lat0, lat1, lon0, lon1 = bounds
    return {
        "available": spatial_max is not None,
        "generated_at": moment.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "window_start": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "window_end": moment.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "window_minutes": window_minutes,
        "half_minutes": window_minutes / 2.0,
        "grid_step_deg": GRID_DEG,
        "median_filter_size": MEDIAN_SIZE,
        "lat0": lat0,
        "lon0": lon0,
        "lat1": lat1,
        "lon1": lon1,
        "ipp_count": len(kept),
        "ipp_count_first_half": len(first),
        "ipp_count_second_half": len(second),
        "spatial": spatial if spatial_max is not None else None,
        "temporal": temporal,
        "spatial_max_tecu_per_deg": spatial_max,
        "spatial_mean_tecu_per_deg": spatial_mean,
        "spatial_east_max_tecu_per_deg": round(east_max, 4) if east_max is not None else None,
        "spatial_north_max_tecu_per_deg": round(north_max, 4) if north_max is not None else None,
        "temporal_max_tecu_per_min": temporal_max,
        "temporal_min_tecu_per_min": temporal_min,
        "temporal_mean_tecu_per_min": temporal_mean,
        "temporal_available": temporal is not None,
        "message": "" if spatial_max is not None else "Scharr gradient is empty on the measured cells.",
        "temporal_message": temporal_note,
        "method": (
            "Scharr spatial gradient (TECU/deg) on the 1° nearest-neighbour, "
            "size-7 median-filtered grid. Every cell that meets the Zimbabwe "
            "outline is coloured from the nearest measured bin. "
            "Temporal gradient is the second half of the 15-minute window minus the "
            "first, divided by 7.5 minutes (TECU/min), on that same country fill."
        ),
    }


def _empty_payload(moment: datetime, window_minutes: float, message: str) -> dict[str, Any]:
    start = moment - timedelta(minutes=window_minutes)
    return {
        "available": False,
        "generated_at": moment.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "window_start": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "window_end": moment.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "window_minutes": window_minutes,
        "half_minutes": window_minutes / 2.0,
        "grid_step_deg": GRID_DEG,
        "median_filter_size": MEDIAN_SIZE,
        "lat0": None,
        "lon0": None,
        "lat1": None,
        "lon1": None,
        "ipp_count": 0,
        "ipp_count_first_half": 0,
        "ipp_count_second_half": 0,
        "spatial": None,
        "temporal": None,
        "spatial_max_tecu_per_deg": None,
        "spatial_mean_tecu_per_deg": None,
        "spatial_east_max_tecu_per_deg": None,
        "spatial_north_max_tecu_per_deg": None,
        "temporal_max_tecu_per_min": None,
        "temporal_min_tecu_per_min": None,
        "temporal_mean_tecu_per_min": None,
        "temporal_available": False,
        "message": message,
        "temporal_message": message,
        "method": (
            "Scharr spatial gradient (TECU/deg) on the 1° nearest-neighbour, "
            "size-7 median-filtered grid. Every cell that meets the Zimbabwe "
            "outline is coloured from the nearest measured bin. "
            "Temporal gradient is the second half of the 15-minute window minus the "
            "first, divided by 7.5 minutes (TECU/min), on that same country fill."
        ),
    }


def _screen(lat: float, lon: float, tec: float) -> bool:
    return (
        np.isfinite(lat)
        and np.isfinite(lon)
        and np.isfinite(tec)
        and 0.0 <= tec <= 50.0
        and _LAT_LIMIT[0] <= lat <= _LAT_LIMIT[1]
        and _LON_LIMIT[0] <= lon <= _LON_LIMIT[1]
    )


def _cached_placed(now: datetime) -> list[tuple[datetime, float, float, float]]:
    """Pierce points already placed for the RMSE maps, if this process has them."""
    try:
        from zgiis.space_weather.iono_response_figures import _placed, _state_lock
    except Exception:
        return []
    start = now - timedelta(minutes=WINDOW_MINUTES)
    with _state_lock:
        today = list(_placed.get(now.date().isoformat(), []))
        yesterday = list(_placed.get((now.date() - timedelta(days=1)).isoformat(), []))
    return [
        item
        for item in yesterday + today
        if start < item[0] <= now and _screen(item[1], item[2], item[3])
    ]


def _obs_rows(fetched: list[tuple]) -> list[tuple]:
    from zgiis.cors.stations import is_surveyor_general

    rows: list[tuple] = []
    for minute, station, prn, tec, elev in fetched:
        code = str(station or "").lower().rstrip("_")
        if not code or is_surveyor_general(code):
            continue
        if minute is None:
            continue
        stamp = minute if getattr(minute, "tzinfo", None) else minute.replace(tzinfo=timezone.utc)
        try:
            rows.append((stamp, code, prn, float(tec), float(elev)))
        except (TypeError, ValueError):
            continue
    return rows


def _query_windows(
    windows: list[tuple[str, datetime, datetime]],
    *,
    statement_ms: int = 12000,
) -> dict[str, list[tuple]]:
    """One pooled read for every 15-minute window. Keys with no rows stay empty."""
    found = {key: [] for key, _start, _end in windows}
    if not windows:
        return found
    from zgiis.db.config import checkout, pooled_database_dsn, release

    dsn = pooled_database_dsn()
    if not dsn:
        return found
    arms: list[str] = []
    params: list[Any] = []
    for key, start, end in windows:
        arms.append(
            f"""
            SELECT %s AS window_key,
                   date_trunc('minute', time) AT TIME ZONE 'UTC' AS minute,
                   LOWER(RTRIM(station, '_')) AS station,
                   prn,
                   AVG(vtec_tecu) AS vtec_tecu,
                   AVG(elevation_deg) AS elevation_deg
            FROM vtec_obs
            WHERE time >= %s
              AND time <= %s
              AND vtec_tecu >= 0
              AND vtec_tecu <= 50
              AND elevation_deg >= {ELEVATION_MIN_DEG:g}
              AND tec_method LIKE '%%code_live%%'
              AND tec_method NOT LIKE 'dlr_%%'
            GROUP BY 2, 3, 4
            """
        )
        params.extend((key, start.isoformat(), end.isoformat()))
    conn = None
    try:
        conn = checkout(dsn)
        with conn.cursor() as cur:
            cur.execute(f"SET statement_timeout = {int(statement_ms)}")
            cur.execute(" UNION ALL ".join(arms), params)
            for key, minute, station, prn, tec, elev in cur.fetchall():
                found.setdefault(str(key), []).append((minute, station, prn, tec, elev))
    except Exception as exc:
        message = str(exc).splitlines()[0]
        if "://" in message or "@" in message:
            message = type(exc).__name__
        log.warning("TEC gradient read failed: %s", message[:240])
        raise RuntimeError("The TEC database could not be reached. Please retry shortly.") from exc
    finally:
        if conn is not None:
            try:
                if not getattr(conn, "closed", 1):
                    with conn.cursor() as cur:
                        cur.execute("SET statement_timeout = 0")
                release(conn)
            except Exception:
                release(conn, close=True)
    return {key: _obs_rows(rows) for key, rows in found.items()}


def _query_rows(now: datetime, *, since: datetime | None = None) -> list[tuple]:
    start = since or (now - timedelta(minutes=WINDOW_MINUTES + 1))
    return _query_windows([("window", start, now)]).get("window", [])


def _place(rows: list[tuple]) -> list[tuple[datetime, float, float, float]] | None:
    from zgiis.space_weather.iono_response_figures import _place_rows, wait_for_broadcast_ephemeris

    def once() -> list[tuple[datetime, float, float, float]] | None:
        grouped: dict[Any, list[tuple]] = {}
        for stamp, station, prn, tec, elev in rows:
            grouped.setdefault(stamp.date(), []).append((stamp, station, prn, tec, elev))
        placed: list[tuple[datetime, float, float, float]] = []
        missing = False
        for day, day_rows in grouped.items():
            hours = {int(item[0].hour) for item in day_rows}
            result = _place_rows(day_rows, day, hours)
            if result is None:
                missing = True
                continue
            placed.extend(item for item in result if _screen(item[1], item[2], item[3]))
        if not placed and missing:
            return None
        return placed

    placed = once()
    if placed is None and rows:
        days = {stamp.date() for stamp, *_rest in rows}
        wait_for_broadcast_ephemeris(days)
        placed = once()
    return placed


def _build_tec_gradient_maps(*, now: datetime | None = None) -> dict[str, Any]:
    """Current 15-minute gradient maps. Cached for 90 seconds."""
    global _cache
    moment = now or datetime.now(timezone.utc)
    with _cache_lock:
        if _cache is not None and (time.time() - _cache[0]) < (_CACHE_S if _cache[1].get("available") else _FAIL_CACHE_S):
            return {**_cache[1], "cached": True}

    points = _cached_placed(moment)
    if len(points) < MIN_IPPS:
        rows = _query_rows(moment)
        if not rows:
            payload = _empty_payload(moment, WINDOW_MINUTES, "No code TEC with elevation in the last 15 minutes.")
        else:
            placed = _place(rows)
            if placed is None:
                payload = _empty_payload(
                    moment,
                    WINDOW_MINUTES,
                    "Waiting for GPS broadcast ephemeris before placing pierce points. Retrying automatically.",
                )
            else:
                payload = gradient_maps_from_pierce_points(placed, now=moment)
    else:
        payload = gradient_maps_from_pierce_points(points, now=moment)

    # Live bin too sparse: reuse the latest denser measured window (same rule as the TEC maps).
    if not payload.get("available"):
        counted = _dense_window_counts(moment - _CURRENT_LOOKBACK, moment)
        for start, end in _latest_dense_windows(counted, moment):
            try:
                rows = _query_windows([("fallback", start, end)]).get("fallback", [])
            except RuntimeError:
                break
            placed = _place(rows) if rows else []
            if not placed:
                continue
            candidate = gradient_maps_from_pierce_points(placed, now=end)
            if candidate.get("available"):
                candidate["message"] = (
                    f"Live 15-minute window had fewer than {MIN_IPPS} pierce points; "
                    f"showing the latest measured window ending {end.strftime('%Y-%m-%d %H:%M')} UTC."
                )
                payload = candidate
                break

    with _cache_lock:
        _cache = (time.time(), payload)
    return payload


_build_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="tec-gradients")
_build_lock = threading.Lock()
_build_job = None


def build_tec_gradient_maps(*, now: datetime | None = None) -> dict[str, Any]:
    """Serve completed maps while one worker queries and places the next window."""
    global _build_job
    moment = now or datetime.now(timezone.utc)
    job = None
    cached = None
    with _build_lock:
        if _build_job is not None and _build_job.done():
            job = _build_job
            _build_job = None
            return job.result()
        with _cache_lock:
            cached = _cache
        if cached is not None:
            ttl = _CACHE_S if cached[1].get("available") else _FAIL_CACHE_S
            if time.time() - cached[0] < ttl:
                return {**cached[1], "cached": True}
        if _build_job is None:
            _build_job = _build_pool.submit(_build_tec_gradient_maps, now=moment)
        job = _build_job
        if cached is not None:
            return {**cached[1], "cached": True}
    # Cold miss: wait briefly so the first paint gets a real map on serverless.
    if job is not None:
        try:
            return job.result(timeout=_COLD_WAIT_S)
        except FuturesTimeout:
            pass
        except Exception:
            log.warning("TEC gradient cold build failed", exc_info=True)
    return _empty_payload(
        moment, WINDOW_MINUTES,
        "Gradient maps are being calculated in the background. This panel refreshes automatically.",
    )


def _window_label(start: datetime, end: datetime) -> str:
    start = start.astimezone(_CAT)
    end = end.astimezone(_CAT)
    start_day = start.strftime("%Y-%m-%d")
    end_day = end.strftime("%Y-%m-%d")
    span = f"{start.strftime('%H:%M')}–{end.strftime('%H:%M')} CAT"
    if start_day == end_day:
        return f"{start_day} · {span}"
    return f"{start_day} {start.strftime('%H:%M')}–{end_day} {end.strftime('%H:%M')} CAT"


def _vtec_field(
    points: list[tuple[datetime, float, float, float]],
    start: datetime,
    end: datetime,
    *,
    label: str | None = None,
) -> dict[str, Any]:
    """Median code TEC on the 1° Zimbabwe grid for one window."""
    kept = []
    for stamp, lat, lon, tec in points:
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        else:
            stamp = stamp.astimezone(timezone.utc)
        if start < stamp <= end and _screen(lat, lon, tec):
            kept.append((stamp, lat, lon, tec))
    label = label or _window_label(start, end)
    empty: dict[str, Any] = {
        "available": False,
        "label": label,
        "window_start": start.isoformat(),
        "window_end": end.isoformat(),
        "grid": [],
        "lat0": None,
        "lon0": None,
        "min_tecu": None,
        "max_tecu": None,
        "mean_tecu": None,
        "pierce_points": len(kept),
        "message": "Fewer than 8 pierce points in this 15-minute window.",
    }
    if len(kept) < MIN_IPPS:
        return empty
    lat = np.array([item[1] for item in kept], dtype=float)
    lon = np.array([item[2] for item in kept], dtype=float)
    tec = np.array([item[3] for item in kept], dtype=float)
    bounds = _country_bounds()
    full, _occupied = _filtered(lat, lon, tec, bounds)
    inside = _zimbabwe_cells(full.shape, bounds)
    grid = _json_grid(full, inside)
    high, low, mean = _finite_stats(grid)
    if high is None:
        empty["message"] = "Pierce points did not fall inside the Zimbabwe outline."
        return empty
    return {
        **empty,
        "available": True,
        "observed_at": max(item[0] for item in kept).isoformat(),
        "grid": grid,
        "lat0": bounds[0],
        "lon0": bounds[2],
        "min_tecu": low,
        "max_tecu": high,
        "mean_tecu": mean,
        "pierce_points": len(kept),
        "message": "",
    }


_pair_cache: tuple[float, dict[str, Any]] | None = None
_pair_lock = threading.Lock()
_pair_compute_lock = threading.Lock()
_pair_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="iono-vtec-pair")
_pair_job = None
_pair_job_lock = threading.Lock()


_CAT = timezone(timedelta(hours=2))
# Matamba and Danskin (2022), https://doi.org/10.1029/2021SW003013
# Figure 2 nighttime map is 01:45 UT, so the 15-minute window ends then.
# They call 07:00–11:00 UT morning in South Africa; 09:00 UT is the middle of that range.
# Figure 2 daytime map is 10:40 UT. Local time in the paper is UT+2, the same offset as CAT.
_YESTERDAY_PERIODS = (
    ("night", "Night", 1, 30),
    ("morning", "Morning", 8, 45),
    ("noon", "Noon", 10, 25),
)


def _window_caption(start: datetime) -> str:
    """Local and UT span for one 15-minute map."""
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    else:
        start = start.astimezone(timezone.utc)
    end = start + timedelta(minutes=WINDOW_MINUTES)
    start_local = start.astimezone(_CAT)
    end_local = end.astimezone(_CAT)
    return (
        f"{start_local.strftime('%Y-%m-%d')} · {start_local.strftime('%H:%M')}–{end_local.strftime('%H:%M')} CAT"
        f" ({start.strftime('%H:%M')}–{end.strftime('%H:%M')} UT)"
    )


def _period_window(moment: datetime, hour: int, minute: int) -> tuple[datetime, datetime, str]:
    """A 15-minute UT window on yesterday's Zimbabwe local date."""
    local_day = moment.astimezone(_CAT).date() - timedelta(days=1)
    start = datetime(local_day.year, local_day.month, local_day.day, hour, minute, tzinfo=timezone.utc)
    end = start + timedelta(minutes=WINDOW_MINUTES)
    return start, end, _window_caption(start)


# When the paper's 15-minute window has no pierce points, use the next measured
# window on that same day. Four hours covers the midday gap seen on 2026-11-04.
_FALLBACK_LOOKAHEAD = timedelta(hours=4)
# Latest live map: walk backward when the current 15-minute bin is too sparse
# (night coverage, CORS lag). A day covers the overnight gap seen on 2026-12-04.
_CURRENT_LOOKBACK = timedelta(hours=24)
# Keep above MIN_IPPS so fallbacks still have enough points to paint a grid,
# but low enough that sparse daytime windows are found quickly.
_FALLBACK_MIN_ROWS = 24
_FALLBACK_TRIES = 3


def _first_dense_windows(
    counted: list[tuple[datetime, int]],
    after: datetime,
    *,
    min_rows: int = _FALLBACK_MIN_ROWS,
    limit: int = _FALLBACK_TRIES,
) -> list[tuple[datetime, datetime]]:
    """Earliest clock-aligned windows that start at or after ``after``."""
    if after.tzinfo is None:
        after = after.replace(tzinfo=timezone.utc)
    else:
        after = after.astimezone(timezone.utc)
    horizon = after + _FALLBACK_LOOKAHEAD
    chosen: list[tuple[datetime, datetime]] = []
    for win, count in sorted(counted, key=lambda item: item[0]):
        start = win if win.tzinfo else win.replace(tzinfo=timezone.utc)
        start = start.astimezone(timezone.utc)
        if start < after or start > horizon or count < min_rows:
            continue
        chosen.append((start, start + timedelta(minutes=WINDOW_MINUTES)))
        if len(chosen) >= limit:
            break
    return chosen


def _dense_window_counts(after: datetime, until: datetime) -> list[tuple[datetime, int]]:
    """Raw code-TEC rows in each clock-aligned 15-minute bin, UTC."""
    from zgiis.db.config import checkout, pooled_database_dsn, release

    dsn = pooled_database_dsn()
    if not dsn:
        return []
    conn = None
    try:
        conn = checkout(dsn)
        with conn.cursor() as cur:
            cur.execute("SET statement_timeout = 6000")
            cur.execute(
                f"""
                SELECT date_trunc('hour', time AT TIME ZONE 'UTC')
                       + (floor(extract(minute FROM (time AT TIME ZONE 'UTC')) / 15)
                          * interval '15 minutes') AS win,
                       COUNT(*) AS n
                FROM vtec_obs
                WHERE time > %s
                  AND time <= %s
                  AND vtec_tecu >= 0
                  AND vtec_tecu <= 50
                  AND elevation_deg >= {ELEVATION_MIN_DEG:g}
                  AND tec_method LIKE '%%code_live%%'
                  AND tec_method NOT LIKE 'dlr_%%'
                GROUP BY 1
                HAVING COUNT(*) >= %s
                ORDER BY 1
                """,
                (after.isoformat(), until.isoformat(), _FALLBACK_MIN_ROWS),
            )
            found: list[tuple[datetime, int]] = []
            for win, count in cur.fetchall():
                if win is None:
                    continue
                stamp = win if getattr(win, "tzinfo", None) else win.replace(tzinfo=timezone.utc)
                found.append((stamp, int(count)))
            return found
    except Exception as exc:
        message = str(exc).splitlines()[0]
        if "://" in message or "@" in message:
            message = type(exc).__name__
        log.warning("TEC fallback window read failed: %s", message[:240])
        return []
    finally:
        if conn is not None:
            try:
                if not getattr(conn, "closed", 1):
                    with conn.cursor() as cur:
                        cur.execute("SET statement_timeout = 0")
                release(conn)
            except Exception:
                release(conn, close=True)


def _later_vtec_field(title: str, after: datetime) -> dict[str, Any] | None:
    """Nearest later 15-minute map when the requested window has too few pierce points."""
    counted = _dense_window_counts(after, after + _FALLBACK_LOOKAHEAD)
    for start, end in _first_dense_windows(counted, after):
        try:
            rows = _query_windows([("fallback", start, end)]).get("fallback", [])
        except RuntimeError:
            return None
        placed = _place(rows) if rows else []
        if not placed:
            continue
        field = _vtec_field(placed, start, end, label=f"{title} · {_window_caption(start)}")
        if field.get("available"):
            return field
    return None


def _latest_dense_windows(
    counted: list[tuple[datetime, int]],
    before: datetime,
    *,
    min_rows: int = _FALLBACK_MIN_ROWS,
    limit: int = _FALLBACK_TRIES,
) -> list[tuple[datetime, datetime]]:
    """Most recent clock-aligned windows that end at or before ``before``."""
    if before.tzinfo is None:
        before = before.replace(tzinfo=timezone.utc)
    else:
        before = before.astimezone(timezone.utc)
    chosen: list[tuple[datetime, datetime]] = []
    for win, count in sorted(counted, key=lambda item: item[0], reverse=True):
        start = win if win.tzinfo else win.replace(tzinfo=timezone.utc)
        start = start.astimezone(timezone.utc)
        end = start + timedelta(minutes=WINDOW_MINUTES)
        if end > before or count < min_rows:
            continue
        chosen.append((start, end))
        if len(chosen) >= limit:
            break
    return chosen


def _earlier_vtec_field(title: str, before: datetime) -> dict[str, Any] | None:
    """Most recent earlier 15-minute map when the live window has too few pierce points."""
    if before.tzinfo is None:
        before = before.replace(tzinfo=timezone.utc)
    else:
        before = before.astimezone(timezone.utc)
    counted = _dense_window_counts(before - _CURRENT_LOOKBACK, before)
    for start, end in _latest_dense_windows(counted, before):
        try:
            rows = _query_windows([("fallback", start, end)]).get("fallback", [])
        except RuntimeError:
            return None
        placed = _place(rows) if rows else []
        if not placed:
            continue
        field = _vtec_field(placed, start, end, label=f"{title} · {_window_caption(start)}")
        if field.get("available"):
            field["fallback"] = True
            field["message"] = (
                f"Live 15-minute window had fewer than {MIN_IPPS} pierce points; "
                f"showing the latest measured window instead."
            )
            return field
    return None


def _yesterday_disk() -> Path:
    return Path(__file__).resolve().parents[2] / "static" / "data" / "iono_vtec_yesterday.json"


def _read_yesterday_disk() -> dict[str, Any]:
    path = _yesterday_disk()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _cached_yesterday_fields(
    moment: datetime,
    periods: dict[str, tuple[datetime, datetime, str]],
) -> dict[str, dict[str, Any]]:
    """Yesterday's three maps are fixed for the local day, so reuse the last good grids."""
    data = _read_yesterday_disk()
    day = (moment.astimezone(_CAT).date() - timedelta(days=1)).isoformat()
    if data.get("day") != day:
        return {}
    windows = data.get("windows") if isinstance(data.get("windows"), dict) else {}
    fields = data.get("fields") if isinstance(data.get("fields"), dict) else {}
    kept: dict[str, dict[str, Any]] = {}
    for key, _title, _hour, _minute in _YESTERDAY_PERIODS:
        _start, _end, label = periods[key]
        field = fields.get(key)
        if (
            isinstance(field, dict)
            and field.get("available")
            and field.get("grid")
            and windows.get(key) == label
        ):
            kept[key] = {**field, "cached": True}
    return kept


def _store_yesterday_fields(
    moment: datetime,
    periods: dict[str, tuple[datetime, datetime, str]],
    built: dict[str, Any],
) -> None:
    day = (moment.astimezone(_CAT).date() - timedelta(days=1)).isoformat()
    previous = _read_yesterday_disk()
    if previous.get("day") == day:
        windows = dict(previous.get("windows") or {})
        fields = dict(previous.get("fields") or {})
    else:
        windows, fields = {}, {}
    changed = False
    for key, title, _hour, _minute in _YESTERDAY_PERIODS:
        _start, _end, label = periods[key]
        field = built.get(key)
        if not isinstance(field, dict) or not field.get("available") or not field.get("grid") or field.get("cached"):
            continue
        if windows.get(key) == label and fields.get(key) == field:
            continue
        windows[key] = label
        fields[key] = field
        changed = True
    if not changed:
        return
    path = _yesterday_disk()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"day": day, "windows": windows, "fields": fields}
        temporary = path.with_suffix(".json.tmp")
        temporary.write_text(json.dumps(payload), encoding="utf-8")
        temporary.replace(path)
    except OSError:
        log.warning("Could not save yesterday TEC maps", exc_info=True)


def _compute_iono_vtec_pair(moment: datetime) -> dict[str, Any]:
    """Read the live window, and yesterday only when those three grids are not saved."""
    window = timedelta(minutes=WINDOW_MINUTES)
    current_start = moment - window
    periods = {
        key: _period_window(moment, hour, minute)
        for key, _title, hour, minute in _YESTERDAY_PERIODS
    }
    saved = _cached_yesterday_fields(moment, periods)
    needed: list[tuple[str, datetime, datetime]] = [("current", current_start, moment)]
    for key, (start, end, _label) in periods.items():
        if key not in saved:
            needed.append((key, start, end))

    def empty_fields() -> dict[str, Any]:
        built = {
            key: saved.get(key) or _vtec_field([], start, end, label=f"{title} · {label}")
            for key, title, _hour, _minute in _YESTERDAY_PERIODS
            for start, end, label in (periods[key],)
        }
        built["current"] = _vtec_field([], current_start, moment)
        return built

    try:
        queried = _query_windows(needed)
    except RuntimeError as exc:
        if not saved:
            raise
        built = empty_fields()
        return {
            "available": True,
            "message": str(exc),
            **built,
        }

    rows = [row for batch in queried.values() for row in batch]
    if not rows and not saved:
        built = empty_fields()
        return {
            "available": False,
            "message": "No code TEC with elevation in these 15-minute windows.",
            **built,
        }

    placed = _place(rows) if rows else []
    with _pair_lock:
        previous_pair = _pair_cache[1] if _pair_cache is not None else None
    if placed is None and not saved:
        built = empty_fields()
        note = (
            "GPS broadcast ephemeris is delayed, so new pierce points cannot be placed yet. "
            "Showing the latest measured TEC maps while retrying automatically."
        )
        if isinstance(previous_pair, dict):
            for key in ("night", "morning", "noon", "current"):
                prior = previous_pair.get(key)
                if isinstance(prior, dict) and prior.get("available"):
                    built[key] = {**prior, "cached": True, "message": note}
        available = any(isinstance(item, dict) and item.get("available") for item in built.values())
        if not available:
            for field in built.values():
                if isinstance(field, dict):
                    field["message"] = note
        return {
            "available": available,
            "message": note,
            **built,
        }
    points = placed or []
    built: dict[str, Any] = {}
    pending: list[tuple[str, str, datetime, dict[str, Any]]] = []
    for key, title, _hour, _minute in _YESTERDAY_PERIODS:
        start, end, label = periods[key]
        if key in saved:
            built[key] = saved[key]
            continue
        field = _vtec_field(points, start, end, label=f"{title} · {label}")
        if field.get("available"):
            built[key] = field
        else:
            pending.append((key, title, end, field))
    # Resolve sparse yesterday windows in parallel — sequential DB walks were the slow path.
    if pending:
        with ThreadPoolExecutor(max_workers=min(3, len(pending)), thread_name_prefix="iono-fallback") as pool:
            futures = {
                pool.submit(_later_vtec_field, title, after): (key, field)
                for key, title, after, field in pending
            }
            for future in as_completed(futures):
                key, field = futures[future]
                try:
                    built[key] = future.result() or field
                except Exception:
                    log.warning("Later TEC window failed for %s", key, exc_info=True)
                    built[key] = field
    current = _vtec_field(points, current_start, moment)
    if not current.get("available"):
        earlier = _earlier_vtec_field("Latest measured", current_start)
        if earlier is not None:
            current = earlier
        elif placed is None and isinstance(previous_pair, dict):
            prior_current = previous_pair.get("current")
            if isinstance(prior_current, dict) and prior_current.get("available"):
                current = {
                    **prior_current,
                    "cached": True,
                    "message": (
                        "GPS broadcast ephemeris is delayed; showing the latest measured TEC map "
                        "while automatic retries continue."
                    ),
                }
        else:
            current = {
                **current,
                "message": (
                    f"Fewer than {MIN_IPPS} pierce points in this 15-minute window. "
                    "No denser measured window was found in the last 24 hours."
                ),
            }
    built["current"] = current
    _store_yesterday_fields(moment, periods, built)
    message = ""
    if placed is None:
        message = (
            "GPS broadcast ephemeris is delayed; latest measured TEC maps are shown while "
            "automatic retries continue."
        )
    return {
        "available": any(item.get("available") for item in built.values()),
        "message": message,
        **built,
    }


def _store_pair(payload: dict[str, Any]) -> dict[str, Any]:
    global _pair_cache
    payload = {**payload, "generated_at": datetime.now(timezone.utc).isoformat()}
    with _pair_lock:
        _pair_cache = (time.time(), payload)
    return payload


def _empty_pair_for_refresh(moment: datetime) -> dict[str, Any]:
    periods = {
        key: _period_window(moment, hour, minute)
        for key, _title, hour, minute in _YESTERDAY_PERIODS
    }
    saved = _cached_yesterday_fields(moment, periods)
    fields = {
        key: saved.get(key) or _vtec_field([], start, end, label=f"{title} · {label}")
        for key, title, _hour, _minute in _YESTERDAY_PERIODS
        for start, end, label in (periods[key],)
    }
    fields["current"] = _vtec_field([], moment - timedelta(minutes=WINDOW_MINUTES), moment)
    return {
        "available": bool(saved),
        "message": "TEC maps are being calculated in the background. This panel refreshes automatically.",
        "cached": bool(saved),
        **fields,
    }


def _refresh_pair(moment: datetime) -> dict[str, Any]:
    try:
        return _store_pair(_compute_iono_vtec_pair(moment))
    except Exception:
        log.warning("Zimbabwe TEC map refresh failed", exc_info=True)
        payload = _empty_pair_for_refresh(moment)
        payload["message"] = "The TEC database is temporarily unavailable. This panel retries automatically."
        return _store_pair(payload)


def build_iono_vtec_pair(*, now: datetime | None = None) -> dict[str, Any]:
    """Current TEC map plus yesterday morning, noon, and night."""
    global _pair_job
    moment = now or datetime.now(timezone.utc)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    else:
        moment = moment.astimezone(timezone.utc)
    if now is not None:
        return _compute_iono_vtec_pair(moment)
    with _pair_lock:
        cached = _pair_cache
    if cached is not None:
        ttl = _CACHE_S if cached[1].get("available") else _FAIL_CACHE_S
        if time.time() - cached[0] < ttl:
            return {**cached[1], "cached": True}
    with _pair_job_lock:
        if _pair_job is None or _pair_job.done():
            _pair_job = _pair_pool.submit(_refresh_pair, moment)
        job = _pair_job
    if cached is not None:
        return {**cached[1], "cached": True}
    # Cold miss: wait for the shared worker so Vercel/local first paint gets grids.
    try:
        return job.result(timeout=_COLD_WAIT_S)
    except FuturesTimeout:
        return _empty_pair_for_refresh(moment)
    except Exception:
        log.warning("Zimbabwe TEC map cold build failed", exc_info=True)
        return _empty_pair_for_refresh(moment)
