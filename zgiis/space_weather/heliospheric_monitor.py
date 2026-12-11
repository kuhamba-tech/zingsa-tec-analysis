"""NOAA heliospheric monitor series inspired by KNMI spaceweather panels.

Provides downsampled timelines for:
  - GOES integral proton flux (selected MeV channels)
  - RTSW IMF Bt / By / Bz (GSM)
  - RTSW solar-wind speed
  - NOAA planetary Kp observed + estimated + predicted

All values are genuine NOAA SWPC products — never fabricated.
"""
from __future__ import annotations

import datetime
import json
import logging
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from collections import defaultdict
from statistics import median
from typing import Any
from .source_cache import read_source, write_source

try:
    import requests

    _REQUESTS_OK = True
except ImportError:
    _REQUESTS_OK = False

NOAA_PROTONS_3D_URL = (
    "https://services.swpc.noaa.gov/json/goes/primary/integral-protons-3-day.json"
)
NOAA_XRAY_1D_URL = "https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json"
NOAA_MAG_URL = "https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json"
NOAA_WIND_URL = "https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json"
NOAA_KP_FORECAST_URL = (
    "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json"
)
NOAA_DST_URL = "https://services.swpc.noaa.gov/products/kyoto-dst.json"

# Match KNMI-style energy bands (subset of GOES integral channels).
PROTON_ENERGIES = (">=10 MeV", ">=50 MeV", ">=100 MeV", ">=500 MeV")

_HEADERS = {"Accept": "application/json", "User-Agent": "ZGIIS/1.0 (Zimbabwe space-weather dashboard)"}
_CACHE: dict[str, Any] = {}
_CACHE_LOCK = threading.Lock()
_CACHE_REFRESHING: set[str] = set()
_CACHE_REFRESH_STARTED: dict[str, float] = {}
_CACHE_TTL_SECONDS = 300
_UNAVAILABLE_CACHE_TTL_SECONDS = 45
# If a background refresh hangs, allow another attempt after this window.
_CACHE_REFRESH_LOCK_TIMEOUT_SECONDS = 120
# Do not keep serving SWR when the newest RTSW sample is older than this.
_MAX_STALE_OBSERVATION_SECONDS = 45 * 60
_FETCH_TIMEOUT_SECONDS = 8
_FETCH_WORKERS = 6
_FEED_CACHE = "heliospheric-live"
_FEED_CACHE_MAX_AGE_SECONDS = 6 * 60 * 60
_PROTON_DYNAMIC_PRESSURE_FACTOR = 1.6726e-6
log = logging.getLogger(__name__)


def _float_or_none(value: Any) -> float | None:
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    # NOAA sentinel for bad RTSW samples
    if number <= -9990:
        return None
    return number


def _parse_utc(value: Any) -> datetime.datetime | None:
    if not value:
        return None
    try:
        stamp = datetime.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=datetime.timezone.utc)
    return stamp.astimezone(datetime.timezone.utc)


def _label_hour(stamp: datetime.datetime) -> str:
    return stamp.strftime("%m-%d %H:%MZ")


def downsample(points: list[dict[str, Any]], *, max_points: int = 288) -> list[dict[str, Any]]:
    """Keep chronological order (oldest → newest) and thin to max_points."""
    if not points:
        return points
    points = sorted(
        points,
        key=lambda p: (
            p.get("epoch_ms")
            if isinstance(p.get("epoch_ms"), (int, float))
            else str(p.get("t") or "")
        ),
    )
    if len(points) <= max_points:
        return points
    step = max(1, len(points) // max_points)
    sampled = points[::step]
    if sampled[-1] is not points[-1]:
        sampled.append(points[-1])
    return sampled


def parse_proton_series(
    rows: list[Any],
    *,
    energies: tuple[str, ...] = PROTON_ENERGIES,
    max_points: int | None = 288,
) -> dict[str, Any]:
    """Pivot GOES integral proton rows into per-energy timelines aligned by time."""
    wanted = set(energies)
    by_time: dict[str, dict[str, float]] = defaultdict(dict)
    stamps: dict[str, datetime.datetime] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        energy = str(row.get("energy") or "").strip()
        if energy not in wanted:
            continue
        stamp = _parse_utc(row.get("time_tag"))
        flux = _float_or_none(row.get("flux"))
        if stamp is None or flux is None or flux < 0:
            continue
        key = stamp.isoformat().replace("+00:00", "Z")
        by_time[key][energy] = flux
        stamps[key] = stamp

    ordered_keys = sorted(by_time.keys())
    points = []
    for key in ordered_keys:
        stamp = stamps[key]
        values = by_time[key]
        points.append(
            {
                "t": key,
                "label": _label_hour(stamp),
                "fluxes": {energy: values.get(energy) for energy in energies},
            }
        )
    points = [row for row in points if row.get("t")]
    if max_points:
        points = downsample(points, max_points=max_points)
    series = {
        energy: [p["fluxes"].get(energy) for p in points]
        for energy in energies
    }
    return {
        "labels": [p["label"] for p in points],
        "times": [p["t"] for p in points],
        "epoch_ms": [
            int(_parse_utc(p["t"]).timestamp() * 1000) if _parse_utc(p["t"]) else None
            for p in points
        ],
        "series": series,
        "unit": "pfu",
    }


def parse_imf_series(rows: list[Any], *, max_points: int | None = 288) -> dict[str, Any]:
    points: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        if row.get("active") is False:
            continue
        stamp = _parse_utc(row.get("time_tag"))
        bt = _float_or_none(row.get("bt"))
        bx = _float_or_none(row.get("bx_gsm"))
        by = _float_or_none(row.get("by_gsm"))
        bz = _float_or_none(row.get("bz_gsm"))
        if stamp is None or all(value is None for value in (bt, bx, by, bz)):
            continue
        points.append(
            {
                "t": stamp.isoformat().replace("+00:00", "Z"),
                "label": _label_hour(stamp),
                "bt": bt,
                "bx": bx,
                "by": by,
                "bz": bz,
                "epoch_ms": int(stamp.timestamp() * 1000),
            }
        )
    points.sort(key=lambda point: point["epoch_ms"])
    if max_points:
        points = downsample(points, max_points=max_points)
    return {
        "labels": [p["label"] for p in points],
        "times": [p["t"] for p in points],
        "epoch_ms": [p["epoch_ms"] for p in points],
        "bt": [p["bt"] for p in points],
        "bx": [p["bx"] for p in points],
        "by": [p["by"] for p in points],
        "bz": [p["bz"] for p in points],
        "unit": "nT",
    }


def parse_solar_wind_speed_series(rows: list[Any], *, max_points: int | None = 288) -> dict[str, Any]:
    points: list[dict[str, Any]] = []
    fallback_rows: list[dict[str, Any]] = []
    pressure_observations: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        active = row.get("active") is not False
        stamp = _parse_utc(row.get("time_tag"))
        speed = _float_or_none(row.get("proton_speed") or row.get("speed"))
        density = _float_or_none(row.get("proton_density") or row.get("density"))
        temperature = _float_or_none(
            row.get("proton_temperature") or row.get("temperature")
        )
        if stamp is None or (speed is None and density is None and temperature is None):
            continue
        if speed is not None and speed <= 0:
            speed = None
        if density is not None and density < 0:
            density = None
        if temperature is not None and temperature <= 0:
            temperature = None
        if speed is None and density is None and temperature is None:
            continue
        pressure = (
            _PROTON_DYNAMIC_PRESSURE_FACTOR * density * speed**2
            if speed is not None and speed > 0 and density is not None and density >= 0
            else None
        )
        source = str(row.get("source") or "")
        minute = stamp.replace(second=0, microsecond=0)
        if pressure is not None:
            pressure_observations.append(
                {
                    "minute": minute,
                    "source": source,
                    "active": active,
                    "pressure": pressure,
                }
            )
        point = {
            "t": stamp.isoformat().replace("+00:00", "Z"),
            "label": _label_hour(stamp),
            "speed": speed,
            "density": density,
            "temperature": temperature,
            "pressure": pressure,
            "epoch_ms": int(stamp.timestamp() * 1000),
            "_stamp": stamp,
            "_source": source,
            "_minute": minute,
        }
        if active:
            points.append(point)
        else:
            fallback_rows.append(point)
    active_minutes = {
        point["_minute"]
        for point in points
        if point["speed"] is not None or point["density"] is not None or point["temperature"] is not None
    }
    fallback_by_minute: dict[datetime.datetime, list[dict[str, Any]]] = defaultdict(list)
    for point in fallback_rows:
        if point["_minute"] in active_minutes:
            continue
        if point["speed"] is None and point["density"] is None and point["temperature"] is None:
            continue
        fallback_by_minute[point["_minute"]].append(point)
    source_rank = {"ACE": 0, "IMAP": 1}
    for candidates in fallback_by_minute.values():
        chosen = min(
            candidates,
            key=lambda item: (source_rank.get(item["_source"], 2), item["epoch_ms"]),
        )
        points.append(chosen)
    active_by_time = {
        (sample["minute"], sample["source"]): sample["pressure"]
        for sample in pressure_observations
        if sample["active"] and sample["source"]
    }
    all_by_minute: dict[datetime.datetime, list[dict[str, Any]]] = defaultdict(list)
    for sample in pressure_observations:
        all_by_minute[sample["minute"]].append(sample)
    pressure_invalid_times: list[str] = []
    for point in points:
        stamp = point["_stamp"]
        source = point["_source"]
        if point["pressure"] is not None and source:
            minute = stamp.replace(second=0, microsecond=0)
            neighbors = [
                active_by_time.get((minute + datetime.timedelta(minutes=offset), source))
                for offset in (-1, 1)
            ]
            alternatives = [
                sample["pressure"]
                for sample in all_by_minute.get(minute, [])
                if not sample["active"] and sample["source"] and sample["source"] != source
            ]
            if all(value is not None for value in neighbors) and alternatives:
                references = [*neighbors, *alternatives]
            else:
                references = []
            if references and min(references) > 0:
                baseline = median(references)
                if (
                    max(references) <= min(references) * 1.5
                    and point["pressure"] > baseline * 3
                ):
                    pressure_invalid_times.append(point["t"])
                    log.warning(
                        "Omitting isolated NOAA RTSW pressure outlier at %s from %s "
                        "(%.3f nPa; neighboring/corroborating readings %.3f nPa)",
                        point["t"],
                        source,
                        point["pressure"],
                        baseline,
                    )
                    point["pressure"] = None
        del point["_stamp"]
        del point["_source"]
        point.pop("_minute", None)
    points.sort(key=lambda point: point["epoch_ms"])
    if max_points:
        points = downsample(points, max_points=max_points)
    return {
        "labels": [p["label"] for p in points],
        "times": [p["t"] for p in points],
        "epoch_ms": [p["epoch_ms"] for p in points],
        "speed": [p["speed"] for p in points],
        "density": [p["density"] for p in points],
        "temperature": [p["temperature"] for p in points],
        "pressure": [p["pressure"] for p in points],
        "_pressure_invalid_times": pressure_invalid_times,
        "unit": "km/s · cm⁻³ · K · nPa",
    }


def parse_xray_series(rows: list[Any], *, max_points: int | None = 360) -> dict[str, Any]:
    """GOES long- and short-band flux with ISO times (W/m²)."""
    by_time: dict[str, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        energy = str(row.get("energy") or "")
        if energy not in {"0.1-0.8nm", "0.05-0.4nm"}:
            continue
        stamp = _parse_utc(row.get("time_tag"))
        flux = _float_or_none(row.get("flux"))
        if stamp is None or flux is None or flux <= 0:
            continue
        key = stamp.isoformat().replace("+00:00", "Z")
        point = by_time.setdefault(
            key,
            {
                "t": key,
                "label": _label_hour(stamp),
                "flux": None,
                "short_flux": None,
                "epoch_ms": int(stamp.timestamp() * 1000),
            },
        )
        point["flux" if energy == "0.1-0.8nm" else "short_flux"] = flux
    points = [by_time[key] for key in sorted(by_time)]
    if max_points:
        points = downsample(points, max_points=max_points)
    return {
        "labels": [p["label"] for p in points],
        "times": [p["t"] for p in points],
        "epoch_ms": [p["epoch_ms"] for p in points],
        "flux": [p["flux"] for p in points],
        "short_flux": [p["short_flux"] for p in points],
        "unit": "W/m²",
    }


def parse_dst_series(rows: list[Any], *, max_points: int | None = 360) -> dict[str, Any]:
    """Kyoto Dst product — supports dict rows ({time_tag, dst}) or legacy [time, dst] lists."""
    points: list[dict[str, Any]] = []
    if not isinstance(rows, list) or not rows:
        return {"labels": [], "times": [], "epoch_ms": [], "dst": [], "unit": "nT"}

    for row in rows:
        stamp = None
        dst = None
        if isinstance(row, dict):
            stamp = _parse_utc(row.get("time_tag") or row.get("time"))
            dst = _float_or_none(row.get("dst"))
        elif isinstance(row, (list, tuple)) and len(row) >= 2:
            # Skip header row like ["time_tag", "dst"]
            if str(row[0]).lower().startswith("time"):
                continue
            stamp = _parse_utc(row[0])
            dst = _float_or_none(row[1])
        if stamp is None or dst is None:
            continue
        points.append(
            {
                "t": stamp.isoformat().replace("+00:00", "Z"),
                "label": _label_hour(stamp),
                "dst": dst,
                "epoch_ms": int(stamp.timestamp() * 1000),
            }
        )
    if max_points:
        points = downsample(points, max_points=max_points)
    return {
        "labels": [p["label"] for p in points],
        "times": [p["t"] for p in points],
        "epoch_ms": [p["epoch_ms"] for p in points],
        "dst": [p["dst"] for p in points],
        "unit": "nT",
    }


def parse_kp_forecast_series(rows: list[Any]) -> dict[str, Any]:
    """Split NOAA Kp forecast product into observed / estimated / predicted bars."""
    labels: list[str] = []
    times: list[str] = []
    observed: list[float | None] = []
    estimated: list[float | None] = []
    predicted: list[float | None] = []
    kinds: list[str] = []

    for row in rows:
        if not isinstance(row, dict):
            continue
        stamp = _parse_utc(row.get("time_tag"))
        kp = _float_or_none(row.get("kp"))
        kind = str(row.get("observed") or "").strip().lower() or "unknown"
        if stamp is None or kp is None:
            continue
        iso = stamp.isoformat().replace("+00:00", "Z")
        labels.append(stamp.strftime("%d %b %HZ"))
        times.append(iso)
        kinds.append(kind)
        observed.append(kp if kind == "observed" else None)
        estimated.append(kp if kind == "estimated" else None)
        predicted.append(kp if kind == "predicted" else None)

    return {
        "labels": labels,
        "times": times,
        "epoch_ms": [
            int(_parse_utc(t).timestamp() * 1000) if _parse_utc(t) else None for t in times
        ],
        "kinds": kinds,
        "observed": observed,
        "estimated": estimated,
        "predicted": predicted,
        "unit": "Kp",
    }


def _fetch_json(url: str, *, timeout: int = _FETCH_TIMEOUT_SECONDS) -> Any:
    if not _REQUESTS_OK:
        raise RuntimeError("requests not installed")
    resp = requests.get(url, timeout=timeout, headers=_HEADERS)
    resp.raise_for_status()
    return resp.json()


def _soft_fetch(url: str) -> tuple[Any | None, str | None]:
    try:
        payload = _fetch_json(url)
        write_source(
            _FEED_CACHE,
            url,
            json.dumps({
                "cached_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "payload": payload,
            }).encode("utf-8"),
        )
        return payload, None
    except Exception as exc:  # noqa: BLE001
        log.warning("NOAA feed request failed for %s: %s", url, exc)
        cached = read_source(
            _FEED_CACHE,
            url,
            max_age=_FEED_CACHE_MAX_AGE_SECONDS,
        )
        if cached is not None:
            try:
                record = json.loads(cached)
                payload = record.get("payload")
                cached_at = str(record.get("cached_at") or "")
                if isinstance(payload, (list, dict)):
                    when = cached_at[:19].replace("T", " ")
                    return payload, f"NOAA feed unreachable; showing last successful feed received {when} UTC."
            except (UnicodeDecodeError, json.JSONDecodeError, AttributeError, TypeError):
                log.warning("Ignoring invalid cached NOAA feed for %s", url)
        return None, "NOAA feed is temporarily unreachable; no recent cached observations are available."


def _fetch_all_sources(*, include_protons: bool = True) -> dict[str, tuple[Any | None, str | None]]:
    """Fetch NOAA feeds in parallel — cold load must stay interactive."""
    jobs = {
        "protons": NOAA_PROTONS_3D_URL,
        "xray": NOAA_XRAY_1D_URL,
        "imf": NOAA_MAG_URL,
        "solar_wind": NOAA_WIND_URL,
        "kp": NOAA_KP_FORECAST_URL,
        "dst": NOAA_DST_URL,
    }
    results: dict[str, tuple[Any | None, str | None]] = {
        key: (None, "not fetched") for key in jobs
    }
    if not include_protons:
        jobs.pop("protons")
    with ThreadPoolExecutor(max_workers=_FETCH_WORKERS) as pool:
        futures = {pool.submit(_soft_fetch, url): key for key, url in jobs.items()}
        for fut in as_completed(futures):
            key = futures[fut]
            try:
                results[key] = fut.result()
            except Exception as exc:  # noqa: BLE001
                results[key] = (None, str(exc))
    return results


def _build_payload_from_sources(*, include_archive: bool = True) -> dict[str, Any]:
    fetched = _fetch_all_sources() if include_archive else _fetch_all_sources(include_protons=False)
    protons_raw, protons_err = fetched["protons"]
    xray_raw, xray_err = fetched["xray"]
    mag_raw, mag_err = fetched["imf"]
    wind_raw, wind_err = fetched["solar_wind"]
    kp_raw, kp_err = fetched["kp"]
    dst_raw, dst_err = fetched["dst"]

    protons = parse_proton_series(
        protons_raw if isinstance(protons_raw, list) else [],
        max_points=None,
    )
    xray = parse_xray_series(xray_raw if isinstance(xray_raw, list) else [], max_points=None)
    imf = parse_imf_series(mag_raw if isinstance(mag_raw, list) else [], max_points=None)
    wind = parse_solar_wind_speed_series(wind_raw if isinstance(wind_raw, list) else [], max_points=None)
    kp = parse_kp_forecast_series(kp_raw if isinstance(kp_raw, list) else [])
    dst = parse_dst_series(dst_raw if isinstance(dst_raw, list) else [], max_points=None)

    has_any = bool(
        protons["labels"]
        or xray["labels"]
        or imf["labels"]
        or wind["labels"]
        or kp["labels"]
        or dst["labels"]
    )
    payload = {
        "mode": "live" if has_any else "unavailable",
        "source": "NOAA SWPC GOES X-ray/protons · RTSW mag/wind · planetary Kp · Kyoto Dst",
        "updated_utc": datetime.datetime.now(datetime.timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z"),
        "xray": xray,
        "protons": protons,
        "imf": imf,
        "solar_wind": wind,
        "kp": kp,
        "dst": dst,
        "errors": {
            "xray": xray_err,
            "protons": protons_err,
            "imf": mag_err,
            "solar_wind": wind_err,
            "kp": kp_err,
            "dst": dst_err,
        },
    }
    if not include_archive:
        return payload

    from zgiis.space_weather.graph_archive import prepare_monitor_payload

    return prepare_monitor_payload(payload)


def _payload_has_series(payload: dict[str, Any] | None) -> bool:
    if not isinstance(payload, dict):
        return False
    if payload.get("mode") == "live":
        return True
    for key in ("xray", "protons", "imf", "solar_wind", "kp", "dst"):
        series = payload.get(key) or {}
        if isinstance(series, dict) and series.get("labels"):
            return True
    return False


def _parse_iso_utc(value: Any) -> datetime.datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        stamp = datetime.datetime.fromisoformat(text)
    except ValueError:
        return None
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=datetime.timezone.utc)
    return stamp.astimezone(datetime.timezone.utc)


def _latest_observation_age_seconds(payload: dict[str, Any] | None) -> float | None:
    """Age of the newest RTSW wind/IMF sample. None when no usable stamps exist."""
    if not isinstance(payload, dict):
        return None
    latest: datetime.datetime | None = None
    for key in ("solar_wind", "imf"):
        series = payload.get(key) or {}
        times = series.get("times") if isinstance(series, dict) else None
        if not isinstance(times, list):
            continue
        for raw in times:
            stamp = _parse_iso_utc(raw)
            if stamp is None:
                continue
            if latest is None or stamp > latest:
                latest = stamp
    if latest is None:
        return None
    return max(0.0, (datetime.datetime.now(datetime.timezone.utc) - latest).total_seconds())


def _observations_are_stale(payload: dict[str, Any] | None) -> bool:
    age = _latest_observation_age_seconds(payload)
    return age is not None and age > _MAX_STALE_OBSERVATION_SECONDS


def _dst_hour_lagging(payload: dict[str, Any] | None, *, grace_minutes: float = 90.0) -> bool:
    """True when Kyoto/NOAA hourly Dst should already have a newer hour.

    Hour labels cover [H, H+1). After end-of-hour + grace, keep seeking a
    newer kyoto-dst.json sample instead of sitting on a Delayed card.
    """
    if not isinstance(payload, dict):
        return False
    series = payload.get("dst") or {}
    times = series.get("times") if isinstance(series, dict) else None
    values = series.get("dst") if isinstance(series, dict) else None
    if not isinstance(times, list) or not isinstance(values, list):
        return False
    latest_stamp: datetime.datetime | None = None
    n = min(len(times), len(values))
    for index in range(n - 1, -1, -1):
        if values[index] is None:
            continue
        try:
            number = float(values[index])
        except (TypeError, ValueError):
            continue
        if not math.isfinite(number):
            continue
        stamp = _parse_iso_utc(times[index])
        if stamp is None:
            continue
        latest_stamp = stamp
        break
    if latest_stamp is None:
        return True
    hour_end = latest_stamp + datetime.timedelta(hours=1)
    age = (datetime.datetime.now(datetime.timezone.utc) - hour_end).total_seconds()
    return age > grace_minutes * 60.0


def _refresh_heliospheric_cache(cache_key: str, stale: dict[str, Any] | None) -> None:
    try:
        payload = _build_payload_from_sources() if cache_key == "heliospheric_monitor" else _build_payload_from_sources(include_archive=False)
        # Keep a usable last-known payload if NOAA is briefly all-down.
        if _payload_has_series(payload) or not _payload_has_series(stale):
            with _CACHE_LOCK:
                _CACHE[cache_key] = {"ts": time.time(), "data": payload}
    finally:
        with _CACHE_LOCK:
            _CACHE_REFRESHING.discard(cache_key)
            _CACHE_REFRESH_STARTED.pop(cache_key, None)


def _start_background_refresh(cache_key: str, data: dict[str, Any]) -> None:
    now = time.time()
    with _CACHE_LOCK:
        started = _CACHE_REFRESH_STARTED.get(cache_key)
        if cache_key in _CACHE_REFRESHING:
            if started is not None and now - started < _CACHE_REFRESH_LOCK_TIMEOUT_SECONDS:
                return
            # Previous refresh hung or stalled — allow another attempt.
            _CACHE_REFRESHING.discard(cache_key)
            _CACHE_REFRESH_STARTED.pop(cache_key, None)
        _CACHE_REFRESHING.add(cache_key)
        _CACHE_REFRESH_STARTED[cache_key] = now
    threading.Thread(
        target=_refresh_heliospheric_cache,
        args=(cache_key, data),
        daemon=True,
        name="heliospheric-swr",
    ).start()


def build_heliospheric_monitor(*, force_refresh: bool = False, include_archive: bool = True) -> dict[str, Any]:
    """Return heliospheric panels. Prefer cache; never block the UI on TTL expiry.

    Fresh cache hits return immediately. Expired-but-usable payloads are served
    stale-while-revalidate (background NOAA refresh). Only a true cold miss
    waits on the NOAA fan-out. Stale observations are also served while a
    background refresh runs, so an upstream outage cannot block the dashboard.
    """
    cache_key = "heliospheric_monitor" if include_archive else "heliospheric_observations"
    load = _build_payload_from_sources if include_archive else lambda: _build_payload_from_sources(include_archive=False)
    now = time.time()
    with _CACHE_LOCK:
        cached = _CACHE.get(cache_key)

    if force_refresh:
        payload = load()
        if not _payload_has_series(payload):
            with _CACHE_LOCK:
                cached = _CACHE.get(cache_key)
            if cached and isinstance(cached.get("data"), dict) and _payload_has_series(cached["data"]):
                return cached["data"]
        with _CACHE_LOCK:
            _CACHE[cache_key] = {"ts": time.time(), "data": payload}
        return payload

    if cached and isinstance(cached.get("data"), dict):
        data = cached["data"]
        ttl = (
            _UNAVAILABLE_CACHE_TTL_SECONDS
            if data.get("mode") == "unavailable"
            else _CACHE_TTL_SECONDS
        )
        age = now - float(cached.get("ts") or 0.0)
        stale_obs = _observations_are_stale(data)
        dst_lagging = _dst_hour_lagging(data)
        if age < ttl:
            # Even inside TTL, keep hunting for the next Kyoto hour when Dst
            # lags the wall clock (hourly product, ~30 min recalculation).
            if dst_lagging and _payload_has_series(data):
                _start_background_refresh(cache_key, data)
            return data
        if stale_obs:
            log.warning(
                "Heliospheric monitor observations are stale (%.0fs); refreshing in background",
                _latest_observation_age_seconds(data) or -1,
            )
            if _payload_has_series(data):
                _start_background_refresh(cache_key, data)
                return data
        if _payload_has_series(data):
            _start_background_refresh(cache_key, data)
            return data

    payload = load()
    with _CACHE_LOCK:
        _CACHE[cache_key] = {"ts": time.time(), "data": payload}
    return payload


def clear_heliospheric_monitor_cache() -> None:
    with _CACHE_LOCK:
        _CACHE.clear()
        _CACHE_REFRESHING.clear()
        _CACHE_REFRESH_STARTED.clear()


def archive_current_graphs() -> None:
    """Fetch the live NOAA graph files, store them, and refresh the chart cache."""
    payload = _build_payload_from_sources()
    with _CACHE_LOCK:
        _CACHE["heliospheric_monitor"] = {"ts": time.time(), "data": payload}
