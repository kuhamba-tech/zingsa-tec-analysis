"""Live Sun–Earth Observatory snapshot for Space Weather News (Phase 1).

Aggregates existing NOAA RTSW / IMF / Kp / Dst feeds with a Shue (1998)
magnetopause standoff and current NASA SDO quicklook URLs. No new ingestion.
"""
from __future__ import annotations

import logging
import math
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeout
from datetime import datetime, timedelta, timezone
from typing import Any

from zgiis.space_weather.heliospheric_monitor import build_heliospheric_monitor
from zgiis.space_weather.solar_disk import stable_monitor_frames

log = logging.getLogger(__name__)

# Proton-only dynamic pressure (nPa). Assumes protons dominate mass density;
# alpha particles and other ions are excluded.
_PDYN_FACTOR = 1.6726e-6

# RTSW / GOES minute-scale feeds.
_CURRENT_MAX_AGE_S = 20 * 60
_DELAYED_MAX_AGE_S = 45 * 60
_STALE_MAX_AGE_S = 3 * 3600

# Kyoto real-time Dst is an *hourly* mean, recalculated about every 30 minutes
# (WDC Kyoto). NOAA kyoto-dst.json timestamps are hour labels — not 1-minute
# samples — so RTSW freshness bands wrongly mark the latest hour as STALE.
# Ages are measured from end-of-hour (stamp + 1 h). Current covers ~one missed
# publish cycle; Delayed covers short Kyoto/NOAA lag; Stale is a stuck feed.
_HOURLY_CURRENT_MAX_AGE_S = 3 * 3600
_HOURLY_DELAYED_MAX_AGE_S = 5 * 3600
_HOURLY_STALE_MAX_AGE_S = 10 * 3600

# Planetary Kp covers a 3-hour window.
_KP_CURRENT_MAX_AGE_S = 4 * 3600
_KP_DELAYED_MAX_AGE_S = 7 * 3600
_KP_STALE_MAX_AGE_S = 12 * 3600

_CORE_CACHE_TTL_S = 30.0
_CORE_CACHE: dict[str, Any] = {"ts": 0.0, "data": None}


def proton_dynamic_pressure_npa(density_cm3: float | None, speed_km_s: float | None) -> float | None:
    """Pdyn ≈ 1.6726e-6 · n · V² (n in cm⁻³, V in km/s → nPa)."""
    if density_cm3 is None or speed_km_s is None:
        return None
    if not math.isfinite(density_cm3) or not math.isfinite(speed_km_s):
        return None
    if density_cm3 < 0 or speed_km_s <= 0:
        return None
    return round(_PDYN_FACTOR * density_cm3 * (speed_km_s ** 2), 3)


def shue_magnetopause_standoff_re(pdyn_npa: float | None, bz_nt: float | None) -> float | None:
    """Subsolar magnetopause standoff distance (Earth radii) — Shue et al. (1998).

    r0 = {10.22 + 1.29 tanh[0.184 (Bz + 8.14)]} · Pdyn^(-1/6.6)

    Bz in nT (GSM), Pdyn in nPa. Returns None when inputs are unusable.
    """
    if pdyn_npa is None or bz_nt is None:
        return None
    if not math.isfinite(pdyn_npa) or not math.isfinite(bz_nt):
        return None
    if pdyn_npa <= 0:
        return None
    r0 = (10.22 + 1.29 * math.tanh(0.184 * (bz_nt + 8.14))) * (pdyn_npa ** (-1.0 / 6.6))
    if not math.isfinite(r0) or r0 <= 0:
        return None
    return round(r0, 3)


def shue_flaring_parameter(pdyn_npa: float | None, bz_nt: float | None) -> float | None:
    """Shue (1998) flaring parameter α = (0.58 − 0.007 Bz)(1 + 0.024 Pdyn)."""
    if pdyn_npa is None or bz_nt is None:
        return None
    if not math.isfinite(pdyn_npa) or not math.isfinite(bz_nt) or pdyn_npa <= 0:
        return None
    alpha = (0.58 - 0.007 * bz_nt) * (1.0 + 0.024 * pdyn_npa)
    if not math.isfinite(alpha):
        return None
    return round(alpha, 4)


def _parse_iso(value: str | None) -> datetime | None:
    if not value or not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _age_seconds(stamp: datetime | None, now: datetime) -> float | None:
    if stamp is None:
        return None
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return max(0.0, (now - stamp).total_seconds())


def _quality(
    age_s: float | None,
    *,
    has_value: bool,
    cadence: str = "realtime",
) -> str:
    """Map observation age to UI quality, honouring product publication cadence.

    cadence:
      - realtime: RTSW / GOES minute feeds
      - hourly: Kyoto/NOAA Dst hourly means (hour-labelled)
      - kp: planetary Kp 3-hour index
    """
    if not has_value or age_s is None:
        return "Unavailable"
    if cadence == "hourly":
        current_s, delayed_s, stale_s = (
            _HOURLY_CURRENT_MAX_AGE_S,
            _HOURLY_DELAYED_MAX_AGE_S,
            _HOURLY_STALE_MAX_AGE_S,
        )
    elif cadence == "kp":
        current_s, delayed_s, stale_s = (
            _KP_CURRENT_MAX_AGE_S,
            _KP_DELAYED_MAX_AGE_S,
            _KP_STALE_MAX_AGE_S,
        )
    else:
        current_s, delayed_s, stale_s = (
            _CURRENT_MAX_AGE_S,
            _DELAYED_MAX_AGE_S,
            _STALE_MAX_AGE_S,
        )
    if age_s <= current_s:
        return "Current"
    if age_s <= delayed_s:
        return "Delayed"
    if age_s <= stale_s:
        return "Stale"
    return "Unavailable"


def _latest_pair(times: list[Any], values: list[Any]) -> tuple[Any | None, Any | None]:
    if not times or not values:
        return None, None
    n = min(len(times), len(values))
    for index in range(n - 1, -1, -1):
        value = values[index]
        if value is None:
            continue
        try:
            number = float(value)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(number):
            continue
        return times[index], number
    return None, None


def _effective_age_seconds(
    stamp: datetime | None,
    now: datetime,
    *,
    cadence: str,
) -> float | None:
    """Age used for quality. Hour-labelled Dst means cover [H, H+1), so treat
    end-of-hour as the freshness reference (matches how Kyoto publishes hours)."""
    if stamp is None:
        return None
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    reference = stamp
    if cadence == "hourly":
        # Hour label 18:00 UTC → mean for 18–19 UT; "current" until ~19:00+.
        reference = stamp + timedelta(hours=1)
    elif cadence == "kp":
        # Kp window is three hours; stamp is typically the window start.
        reference = stamp + timedelta(hours=3)
    return max(0.0, (now - reference).total_seconds())


def _metric(
    *,
    value: float | None,
    unit: str,
    time_tag: str | None,
    now: datetime,
    source: str,
    modelled: bool = False,
    cadence: str = "realtime",
) -> dict[str, Any]:
    stamp = _parse_iso(time_tag)
    wall_age = _age_seconds(stamp, now)
    age = _effective_age_seconds(stamp, now, cadence=cadence)
    quality = (
        "Modelled"
        if modelled and value is not None
        else _quality(age, has_value=value is not None, cadence=cadence)
    )
    return {
        "value": value,
        "unit": unit,
        "observed_at": time_tag,
        "age_seconds": None if wall_age is None else round(wall_age),
        "quality": quality,
        "source": source,
        "cadence": cadence,
    }


def build_sun_earth_observatory(*, force_refresh: bool = False, include_context: bool = False) -> dict[str, Any]:
    """Aggregate live drivers for the News-tab Sun–Earth Observatory."""
    if force_refresh:
        _CORE_CACHE["ts"] = 0.0
        _CORE_CACHE["data"] = None
    if not force_refresh and not include_context:
        cached = _CORE_CACHE.get("data")
        age = time.time() - float(_CORE_CACHE.get("ts") or 0.0)
        if isinstance(cached, dict) and age < _CORE_CACHE_TTL_S:
            dst_quality = ((cached.get("geomagnetic") or {}).get("dst") or {}).get("quality")
            # Keep serving briefly, but do not sit on Delayed/Stale Dst — seek NOAA.
            if dst_quality not in {"Delayed", "Stale"}:
                return cached

    now = datetime.now(timezone.utc)
    # When Dst is lagging an hourly publish, force a live kyoto-dst pull.
    seek_dst = force_refresh
    if not seek_dst:
        cached = _CORE_CACHE.get("data")
        if isinstance(cached, dict):
            dst_quality = ((cached.get("geomagnetic") or {}).get("dst") or {}).get("quality")
            seek_dst = dst_quality in {"Delayed", "Stale"}
    monitor = build_heliospheric_monitor(force_refresh=seek_dst, include_archive=False)
    wind = monitor.get("solar_wind") or {}
    imf = monitor.get("imf") or {}
    kp = monitor.get("kp") or {}
    dst = monitor.get("dst") or {}
    xray = monitor.get("xray") or {}
    errors = monitor.get("errors") or {}

    wind_times = wind.get("times") or []
    speed_t, speed = _latest_pair(wind_times, wind.get("speed") or [])
    dens_t, density = _latest_pair(wind_times, wind.get("density") or [])
    temp_t, temperature = _latest_pair(wind_times, wind.get("temperature") or [])
    press_t, pressure = _latest_pair(wind_times, wind.get("pressure") or [])

    imf_times = imf.get("times") or []
    bz_t, bz = _latest_pair(imf_times, imf.get("bz") or [])
    bt_t, bt = _latest_pair(imf_times, imf.get("bt") or [])
    by_t, by = _latest_pair(imf_times, imf.get("by") or [])

    kp_times = kp.get("times") or []
    kp_t, kp_value = _latest_pair(kp_times, kp.get("observed") or kp.get("predicted") or [])
    dst_times = dst.get("times") or []
    dst_t, dst_value = _latest_pair(dst_times, dst.get("dst") or [])

    xray_times = xray.get("times") or []
    xray_t, xray_long = _latest_pair(xray_times, xray.get("flux") or xray.get("long") or [])

    pdyn = pressure
    pdyn_source = "NOAA RTSW proton dynamic pressure"
    pdyn_modelled = False
    pdyn_time = press_t
    if pdyn is None:
        computed = proton_dynamic_pressure_npa(density, speed)
        if computed is not None:
            pdyn = computed
            pdyn_modelled = True
            pdyn_source = "Proton-only Pdyn = 1.6726e-6 · n · V² (alpha particles excluded)"
            pdyn_time = dens_t or speed_t

    r_mp = shue_magnetopause_standoff_re(pdyn, bz)
    alpha = shue_flaring_parameter(pdyn, bz)

    frames = []
    try:
        frames = stable_monitor_frames()
    except Exception as exc:  # noqa: BLE001
        log.warning("SDO monitor frames unavailable: %s", exc)

    payload = {
        "mode": "live" if monitor.get("mode") == "live" else "unavailable",
        "updated_utc": now.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "disclaimer": (
            "Distances, sizes and animation times are compressed for education. "
            "The Sun uses real NASA SDO imagery; Earth uses real NASA DSCOVR EPIC natural-colour "
            "photography (not an illustration). Magnetopause standoff uses the Shue (1998) "
            "empirical model — not a full MHD simulation."
        ),
        "solar_wind": {
            "speed": _metric(value=speed, unit="km/s", time_tag=speed_t, now=now, source="NOAA RTSW"),
            "density": _metric(value=density, unit="cm⁻³", time_tag=dens_t, now=now, source="NOAA RTSW"),
            "temperature": _metric(value=temperature, unit="K", time_tag=temp_t, now=now, source="NOAA RTSW"),
            "dynamic_pressure": _metric(
                value=pdyn, unit="nPa", time_tag=pdyn_time, now=now, source=pdyn_source, modelled=pdyn_modelled,
            ),
        },
        "imf": {
            "bt": _metric(value=bt, unit="nT", time_tag=bt_t, now=now, source="NOAA RTSW magnetometer"),
            "bz": _metric(value=bz, unit="nT", time_tag=bz_t, now=now, source="NOAA RTSW magnetometer (GSM)"),
            "by": _metric(value=by, unit="nT", time_tag=by_t, now=now, source="NOAA RTSW magnetometer (GSM)"),
        },
        "geomagnetic": {
            "kp": _metric(
                value=kp_value,
                unit="Kp",
                time_tag=kp_t,
                now=now,
                source="NOAA planetary Kp",
                cadence="kp",
            ),
            "dst": _metric(
                value=dst_value,
                unit="nT",
                time_tag=dst_t,
                now=now,
                source="Kyoto real-time / NOAA kyoto-dst (hourly)",
                cadence="hourly",
            ),
        },
        "xray": _metric(value=xray_long, unit="W/m²", time_tag=xray_t, now=now, source="NOAA GOES X-ray"),
        "magnetopause": {
            "standoff_re": r_mp,
            "flaring_alpha": alpha,
            "model": "Shue et al. (1998)",
            "quality": "Modelled" if r_mp is not None else "Unavailable",
            "note": (
                "Subsolar standoff from measured/estimated Pdyn and IMF Bz. "
                "Not a complete magnetohydrodynamic simulation."
            ),
        },
        "sdo_frames": frames,
        **(build_observatory_context(force_refresh=force_refresh) if include_context else {
            "earth_epic": None,
            "zimbabwe_vtec": _empty_vtec(now),
        }),
        "errors": errors,
        "source": monitor.get("source") or "NOAA SWPC · NASA SDO · NASA DSCOVR EPIC",
    }
    if not include_context:
        _CORE_CACHE["ts"] = time.time()
        _CORE_CACHE["data"] = payload
    return payload


def _empty_vtec(now: datetime) -> dict[str, Any]:
    return _metric(value=None, unit="TECU", time_tag=None, now=now, source="ZINGSA CORS live VTEC")


def build_observatory_context(*, force_refresh: bool = False) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    # EPIC / VTEC can stall on upstream or DB locks — bound them so wind/IMF still reach the UI.
    epic = None
    vtec = _empty_vtec(now)

    def _fetch_epic() -> Any:
        from zgiis.space_weather.epic_earth import latest_epic_earth

        return latest_epic_earth(prefer_africa=True, force_refresh=force_refresh)

    pool = ThreadPoolExecutor(max_workers=2)
    try:
        epic_future = pool.submit(_fetch_epic)
        vtec_future = pool.submit(_try_latest_vtec, now)
        try:
            epic = epic_future.result(timeout=8)
        except FuturesTimeout:
            log.warning("EPIC Earth frame timed out after 8s")
        except Exception as exc:  # noqa: BLE001
            log.warning("EPIC Earth frame unavailable: %s", exc)
        try:
            vtec = vtec_future.result(timeout=6)
        except FuturesTimeout:
            log.warning("Zimbabwe VTEC lookup timed out after 6s")
        except Exception as exc:  # noqa: BLE001
            log.warning("Zimbabwe VTEC unavailable: %s", exc)
    finally:
        # Do not wait on hung upstream calls — return wind/IMF to the UI promptly.
        pool.shutdown(wait=False, cancel_futures=True)

    return {"earth_epic": epic, "zimbabwe_vtec": vtec}


def _try_latest_vtec(now: datetime) -> dict[str, Any]:
    """Best-effort live Zimbabwe mean VTEC — same sources as the dashboard ionosphere card."""
    empty = _empty_vtec(now)
    now_tag = now.replace(microsecond=0).isoformat().replace("+00:00", "Z")

    # 1) Live per-station CORS means (in-memory NTRIP + short DB window) — same as /current.
    try:
        from backend.routers.cors_network import _safe_station_live_vtec

        vals = [
            float(v)
            for v in _safe_station_live_vtec(0.25, allow_db=True).values()
            if v is not None and float(v) > 1.0
        ]
        if vals:
            return _metric(
                value=round(sum(vals) / len(vals), 2),
                unit="TECU",
                time_tag=now_tag,
                now=now,
                source="ZINGSA CORS live VTEC",
            )
    except Exception as exc:  # noqa: BLE001
        log.debug("Observatory live CORS VTEC skipped: %s", exc)

    # 2) Latest space-weather snapshot written by the logger.
    try:
        from backend.space_weather_logger import get_db as get_sw_db

        latest = get_sw_db().latest_snapshot()
        raw = latest.get("mean_vtec") if latest is not None and hasattr(latest, "get") else None
        stamp = None
        if latest is not None and hasattr(latest, "get"):
            stamp = latest.get("time") or latest.get("observed_at") or latest.get("updated_utc")
        if raw is not None and float(raw) > 1.0:
            return _metric(
                value=round(float(raw), 2),
                unit="TECU",
                time_tag=str(stamp) if stamp else now_tag,
                now=now,
                source="ZINGSA CORS live VTEC",
            )
    except Exception as exc:  # noqa: BLE001
        log.debug("Observatory snapshot VTEC skipped: %s", exc)

    # 3) Short mean_vtec timeseries tail from TecDB.
    try:
        from zgiis.db.config import pooled_database_dsn

        if not pooled_database_dsn():
            return empty
    except Exception:
        return empty

    db = None
    try:
        from zgiis.db.timescale import TecDB

        db = TecDB()
        series = db.mean_vtec_timeseries(hours=2.0, resample="15min")
        if series is not None and not series.empty:
            value = float(series.iloc[-1])
            if math.isfinite(value) and value > 1.0:
                stamp = None
                try:
                    idx = series.index[-1]
                    stamp = idx.isoformat().replace("+00:00", "Z") if hasattr(idx, "isoformat") else str(idx)
                except Exception:
                    stamp = now_tag
                return _metric(
                    value=round(value, 2),
                    unit="TECU",
                    time_tag=stamp or now_tag,
                    now=now,
                    source="ZINGSA CORS live VTEC",
                )
    except Exception as exc:  # noqa: BLE001
        log.debug("Observatory timeseries VTEC skipped: %s", exc)
    finally:
        if db is not None:
            try:
                db.close()
            except Exception:
                pass
    return empty
