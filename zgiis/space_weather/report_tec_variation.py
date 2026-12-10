"""Comprehensive analysis of how Zimbabwe network-mean TEC varies in a report window.

The reading follows the Analysis explanation style: what the TEC record shows,
why it varies, how it trends, what it means for Zimbabwe, and how confident the
record is. Missing TEC stays unavailable and is not filled with quiet values.
"""
from __future__ import annotations

import os
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pandas as pd

_QUIET = {
    "night": (1.0, 12.0),
    "morning": (8.0, 30.0),
    "noon": (12.0, 45.0),
}


def _finite(value: Any) -> float | None:
    try:
        if value is None or pd.isna(value):
            return None
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number:
        return None
    return number


def _stamp(value: Any) -> datetime | None:
    stamp = pd.to_datetime(value, utc=True, errors="coerce")
    if pd.isna(stamp):
        return None
    parsed = stamp.to_pydatetime()
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _utc(stamp: datetime) -> str:
    return stamp.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def _cat(stamp: datetime) -> str:
    return (stamp + timedelta(hours=2)).strftime("%Y-%m-%d %H:%M CAT")


def _hour_cat(stamp: datetime) -> int:
    return (stamp.hour + 2) % 24


def _part_of_day(hour: int) -> str:
    if hour in {6, 7, 8, 9, 10}:
        return "morning"
    if hour in {11, 12, 13, 14, 15}:
        return "noon"
    if hour in {16, 17, 18, 19}:
        return "evening"
    return "night"


def _companion(row: pd.Series, key: str, label: str, unit: str, digits: int) -> str:
    value = _finite(row.get(key)) if key in row.index else None
    if value is None:
        return f"{label} unavailable"
    return f"{label} {value:.{digits}f}{unit}"


def _companions(row: pd.Series) -> str:
    return "; ".join(
        [
            _companion(row, "kp", "Kp", "", 2),
            _companion(row, "dst", "Dst", " nT", 0),
            _companion(row, "plasma_speed", "solar-wind speed", " km/s", 0),
            _companion(row, "f107", "F10.7", " sfu", 1),
            _companion(row, "s4", "S4", "", 3),
            _companion(row, "gnss_risk_score", "GNSS risk", "", 1),
            _companion(row, "stations_online", "CORS stations online", "", 0),
        ]
    )


def _driver_limit_seconds(period: str) -> float:
    return {
        "hourly": 45 * 60,
        "daily": 45 * 60,
        "weekly": 3 * 3600,
        "monthly": 6 * 3600,
        "yearly": 12 * 3600,
    }.get(period, 45 * 60)


def _nearest_driver(
    samples: list[dict[str, Any]],
    when: datetime,
    period: str = "daily",
) -> dict[str, Any] | None:
    best = None
    best_gap = None
    for sample in samples:
        stamp = _stamp(sample.get("time"))
        if stamp is None:
            continue
        gap = abs((stamp - when).total_seconds())
        if best_gap is None or gap < best_gap:
            best = dict(sample)
            best["_gap_minutes"] = gap / 60.0
            best_gap = gap
    if best is None or best_gap is None or best_gap > _driver_limit_seconds(period):
        return None
    return best


def _driver_text(sample: dict[str, Any] | None) -> str:
    if not sample:
        return "IMF Bz and proton density are unavailable at this TEC time."
    bits = []
    stamp = _stamp(sample.get("time"))
    if stamp is not None:
        bits.append(f"nearest driver reading at {_utc(stamp)}")
        gap = sample.get("_gap_minutes")
        if gap is not None and float(gap) > 45:
            bits.append(f"{float(gap):.0f} min from the TEC time")
    if sample.get("bz") is None:
        bits.append("IMF Bz unavailable")
    else:
        bz = float(sample["bz"])
        direction = "southward" if bz < 0 else "northward" if bz > 0 else "near zero"
        bits.append(f"IMF Bz {bz:.2f} nT ({direction})")
    if sample.get("density") is None:
        bits.append("proton density unavailable")
    else:
        bits.append(f"proton density {float(sample['density']):.2f} cm⁻³")
    if sample.get("speed") is not None:
        bits.append(f"speed {float(sample['speed']):.0f} km/s")
    return "; ".join(bits)


def _extreme(work: pd.DataFrame, key: str, *, lowest: bool = False) -> tuple[float, datetime] | None:
    if key not in work.columns:
        return None
    series = pd.to_numeric(work[key], errors="coerce")
    if series.dropna().empty:
        return None
    index = series.idxmin() if lowest else series.idxmax()
    stamp = work.loc[index, "time"]
    parsed = stamp.to_pydatetime() if hasattr(stamp, "to_pydatetime") else _stamp(stamp)
    if parsed is None:
        return None
    return float(series.loc[index]), parsed


def _timeline_cache_path() -> Path:
    if os.getenv("VERCEL"):
        import tempfile

        return Path(tempfile.gettempdir()) / "zgiis_space_weather_timeline_cache.sqlite"
    return Path(__file__).resolve().parents[2] / "static" / "data" / "space_weather_timeline_cache.sqlite"


def _cache_points(
    conn: sqlite3.Connection,
    metric: str,
    start: datetime | None = None,
    end: datetime | None = None,
) -> list[tuple[datetime, float]]:
    if start is not None and end is not None:
        lower = (start - timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:%S")
        upper = (end + timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:%S") + "\uffff"
        rows = conn.execute(
            """
            SELECT time_tag, value
            FROM space_weather_timeline
            WHERE metric = ? AND value IS NOT NULL AND time_tag >= ? AND time_tag <= ?
            """,
            (metric, lower, upper),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT time_tag, value FROM space_weather_timeline WHERE metric = ? AND value IS NOT NULL",
            (metric,),
        ).fetchall()
    points: list[tuple[datetime, float]] = []
    for stamp, value in rows:
        parsed = _stamp(stamp)
        number = _finite(value)
        if parsed is None or number is None:
            continue
        points.append((parsed, number))
    points.sort(key=lambda item: item[0])
    return points


def _nearest_cached(points: list[tuple[datetime, float]], when: datetime, max_seconds: float) -> float | None:
    best = None
    best_gap = None
    for stamp, value in points:
        gap = abs((stamp - when).total_seconds())
        if best_gap is None or gap < best_gap:
            best = value
            best_gap = gap
        elif stamp > when and best_gap is not None and gap > best_gap:
            break
    if best is None or best_gap is None or best_gap > max_seconds:
        return None
    return best


def _load_cached_tec(start: datetime, end: datetime) -> pd.DataFrame:
    """Hourly network-mean TEC previously stored from measured archive samples."""
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return pd.DataFrame()
    path = _timeline_cache_path()
    if not path.exists():
        return pd.DataFrame()
    try:
        conn = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    except Exception:
        return pd.DataFrame()
    try:
        tec = [
            (stamp, value)
            for stamp, value in _cache_points(conn, "mean_vtec", start, end)
            if start <= stamp <= end and value > 0
        ]
        if not tec:
            return pd.DataFrame()
        companions = {
            "kp": (_cache_points(conn, "kp", start, end), 90 * 60),
            "dst": (_cache_points(conn, "dst", start, end), 90 * 60),
            "plasma_speed": (_cache_points(conn, "solar_wind", start, end), 20 * 60),
            "f107": (_cache_points(conn, "f107", start, end), 3 * 3600),
            "s4": (_cache_points(conn, "s4", start, end), 90 * 60),
            "gnss_risk_score": (_cache_points(conn, "gnss_risk", start, end), 20 * 60),
            "stations_online": (_cache_points(conn, "stations_online", start, end), 90 * 60),
        }
        rows = []
        for stamp, value in tec:
            row: dict[str, Any] = {"time": stamp, "mean_vtec": value}
            for key, (points, limit) in companions.items():
                row[key] = _nearest_cached(points, stamp, limit) if points else None
            rows.append(row)
        return pd.DataFrame(rows)
    except Exception:
        return pd.DataFrame()
    finally:
        conn.close()


def _load_observed_tec(start: datetime, end: datetime) -> pd.DataFrame:
    """Network-mean VTEC from measured CORS observations, without interpolation."""
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return pd.DataFrame()
    try:
        from zgiis.db.timescale import TecDB
        from zgiis.processing.measured_tec import measured_gopi_clause

        db = TecDB()
    except Exception:
        return pd.DataFrame()
    try:
        marker = "%s" if getattr(db, "_is_pg", False) else "?"
        clause, method_params = measured_gopi_clause(marker, elevation=True)
        bucket = (
            "date_trunc('hour', time) + (FLOOR(EXTRACT(MINUTE FROM time) / 15) * INTERVAL '15 minutes')"
            if getattr(db, "_is_pg", False)
            else "time"
        )
        sql = f"""
        SELECT bucket AS time, AVG(station_vtec) AS mean_vtec, COUNT(*) AS stations_sample
        FROM (
            SELECT {bucket} AS bucket, station, AVG(vtec_tecu) AS station_vtec
            FROM vtec_obs
            WHERE time >= {marker} AND time <= {marker}
              AND vtec_tecu IS NOT NULL
              AND {clause}
            GROUP BY 1, station
        ) station_bins
        GROUP BY bucket
        ORDER BY bucket
        """
        params = [start.isoformat(), end.isoformat(), *method_params]
        frame = pd.read_sql(sql, db._conn, params=params)
        return frame
    except Exception:
        return pd.DataFrame()
    finally:
        close = getattr(db, "close", None)
        if callable(close):
            try:
                close()
            except Exception:
                pass


def _prepare(df: pd.DataFrame) -> pd.DataFrame:
    if df is None or df.empty or "mean_vtec" not in df.columns or "time" not in df.columns:
        return pd.DataFrame()
    work = df.copy()
    work["time"] = pd.to_datetime(work["time"], utc=True, errors="coerce")
    work["mean_vtec"] = pd.to_numeric(work["mean_vtec"], errors="coerce")
    work = work.dropna(subset=["time", "mean_vtec"]).sort_values("time").reset_index(drop=True)
    return work


def _empty_analysis(start: datetime, end: datetime, reason: str) -> dict[str, Any]:
    lead = (
        f"Network-mean TEC variation from {_utc(start)} to {_utc(end)} cannot be assessed. {reason} "
        "Missing TEC is not replaced with a quiet daytime curve."
    )
    sections = {
        "whatHappening": "No valid network-mean TEC samples are available for this specified period.",
        "whyHappening": "TEC variation cannot be interpreted without measured vertical TEC for this window.",
        "trends": "No TEC trend can be calculated from an empty or unreadable record.",
        "literature": (
            "TEC interpretation still requires measured VTEC in TECU with the measurement time. "
            "A missing record cannot be compared with the quiet local-time band."
        ),
        "zimbabweImpact": "A Zimbabwe GNSS statement needs measured local TEC. This period does not supply that record.",
        "recommendations": "Regenerate the report when CORS TEC or the space-weather archive has samples for this window.",
        "confidence": "No valid TEC samples.",
        "forecast": "No TEC outlook is derived, because this report is a retrospective reading of measured values.",
    }
    return {
        "lead": lead,
        "insights": [lead],
        "bullets": [reason, "Missing TEC is left unavailable."],
        "sections": sections,
        "hourly": [],
        "daily": [],
        "paragraphs": [lead],
        "sample_count": 0,
        "source": "unavailable",
    }


def build_report_tec_variation(
    df: pd.DataFrame | None,
    *,
    period: str,
    start: datetime,
    end: datetime,
    driver: dict[str, Any] | None = None,
    solar: dict[str, Any] | None = None,
    allow_observations: bool = True,
) -> dict[str, Any]:
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    start = start.astimezone(timezone.utc)
    end = end.astimezone(timezone.utc)

    work = _prepare(df if df is not None else pd.DataFrame())
    source = "archived network-mean TEC"
    if work.empty and allow_observations:
        cached = _load_cached_tec(start, end)
        work = _prepare(cached)
        source = "hourly network-mean TEC retained from measured archive samples"
    if work.empty and allow_observations:
        observed = _load_observed_tec(start, end)
        work = _prepare(observed)
        source = "measured CORS VTEC observations"
    if work.empty:
        return _empty_analysis(
            start,
            end,
            "The archive and the CORS observation record have no valid TEC samples in this window.",
        )
    if len(work) < 2:
        only = work.iloc[0]
        stamp = only["time"].to_pydatetime()
        lead = (
            f"Only one valid TEC sample is present, {float(only['mean_vtec']):.1f} TECU at {_utc(stamp)} "
            f"({_cat(stamp)}). A single value cannot show how TEC varied across the specified period."
        )
        analysis = _empty_analysis(start, end, lead)
        analysis["lead"] = lead
        analysis["paragraphs"] = [lead]
        analysis["sample_count"] = 1
        analysis["source"] = source
        return analysis

    values = work["mean_vtec"]
    mean = float(values.mean())
    median = float(values.median())
    std = float(values.std(ddof=0)) if len(values) > 1 else 0.0
    lowest_i = values.idxmin()
    highest_i = values.idxmax()
    low_row = work.loc[lowest_i]
    high_row = work.loc[highest_i]
    low_t = low_row["time"].to_pydatetime()
    high_t = high_row["time"].to_pydatetime()
    first = work.iloc[0]
    last = work.iloc[-1]
    first_t = first["time"].to_pydatetime()
    last_t = last["time"].to_pydatetime()
    latest = float(last["mean_vtec"])
    peak = float(high_row["mean_vtec"])
    trough = float(low_row["mean_vtec"])
    span = peak - trough
    cv = (std / mean * 100.0) if mean else 0.0

    midpoint = start + (end - start) / 2
    first_half = work[work["time"] < midpoint]["mean_vtec"]
    second_half = work[work["time"] >= midpoint]["mean_vtec"]
    first_mean = float(first_half.mean()) if not first_half.empty else None
    second_mean = float(second_half.mean()) if not second_half.empty else None

    rises: list[tuple[float, datetime, datetime, float]] = []
    previous = None
    for _, row in work.iterrows():
        stamp = row["time"].to_pydatetime()
        value = float(row["mean_vtec"])
        if previous is not None:
            delta = value - previous[1]
            hours = max((stamp - previous[0]).total_seconds() / 3600.0, 1.0 / 60.0)
            rises.append((delta, previous[0], stamp, delta / hours))
        previous = (stamp, value)
    largest_rise = max(rises, key=lambda item: item[0]) if rises else None
    largest_fall = min(rises, key=lambda item: item[0]) if rises else None
    mean_abs_step = sum(abs(item[0]) for item in rises) / len(rises) if rises else 0.0

    work = work.copy()
    work["hour_cat"] = work["time"].map(lambda stamp: _hour_cat(stamp.to_pydatetime()))
    hourly = []
    for hour, group in work.groupby("hour_cat"):
        hourly.append(
            {
                "hour_cat": int(hour),
                "mean": round(float(group["mean_vtec"].mean()), 1),
                "min": round(float(group["mean_vtec"].min()), 1),
                "max": round(float(group["mean_vtec"].max()), 1),
                "samples": int(len(group)),
            }
        )
    hourly.sort(key=lambda row: row["hour_cat"])
    highest_hour = max(hourly, key=lambda row: row["mean"]) if hourly else None
    lowest_hour = min(hourly, key=lambda row: row["mean"]) if hourly else None

    daily = []
    if period in {"weekly", "monthly", "yearly"} or (end - start) > timedelta(hours=30):
        work["day_cat"] = work["time"].map(lambda stamp: (stamp.to_pydatetime() + timedelta(hours=2)).date().isoformat())
        for day, group in work.groupby("day_cat"):
            daily.append(
                {
                    "day": str(day),
                    "mean": round(float(group["mean_vtec"].mean()), 1),
                    "min": round(float(group["mean_vtec"].min()), 1),
                    "max": round(float(group["mean_vtec"].max()), 1),
                    "samples": int(len(group)),
                }
            )

    peak_hour = _hour_cat(high_t)
    trough_hour = _hour_cat(low_t)
    peak_part = _part_of_day(peak_hour)
    trough_part = _part_of_day(trough_hour)
    peak_kp = _finite(high_row.get("kp")) if "kp" in high_row.index else None
    peak_dst = _finite(high_row.get("dst")) if "dst" in high_row.index else None
    peak_s4 = _finite(high_row.get("s4")) if "s4" in high_row.index else None
    storm_context = (peak_kp is not None and peak_kp >= 5) or (peak_dst is not None and peak_dst <= -50)
    diurnal_shape = peak_part in {"morning", "noon", "evening"} and trough_part == "night"

    driver_samples = list((driver or {}).get("samples") or [])
    peak_driver = _nearest_driver(driver_samples, high_t, period)
    trough_driver = _nearest_driver(driver_samples, low_t, period)

    flares = list((solar or {}).get("flares") or [])
    nearby_flares = []
    for flare in flares:
        flare_time = _stamp(flare.get("time"))
        if flare_time is None:
            continue
        gap_h = abs((flare_time - high_t).total_seconds()) / 3600.0
        if gap_h <= 2:
            nearby_flares.append((gap_h, flare))
    nearby_flares.sort(key=lambda item: item[0])

    period_name = {
        "hourly": "last 1 hour",
        "daily": "last 24 hours",
        "weekly": "last 7 days",
        "monthly": "last 30 days",
        "yearly": "last 365 days",
    }.get(period, period)

    lead = (
        f"Zimbabwe network-mean TEC over the {period_name}, from {_utc(start)} to {_utc(end)}, "
        f"ranged from {trough:.1f} TECU at {_utc(low_t)} ({_cat(low_t)}) to {peak:.1f} TECU at {_utc(high_t)} ({_cat(high_t)}). "
        f"The mean was {mean:.1f} TECU and the latest value was {latest:.1f} TECU at {_utc(last_t)}. "
        + (
            " The peak and minimum follow the ordinary daytime curve of a daytime rise and a night-time fall."
            if diurnal_shape and not storm_context
            else " Kp or Dst at the TEC peak meets a storm marker, so the change is read with that geomagnetic timing."
            if storm_context
            else " The peak and minimum times do not follow the ordinary daytime curve, so the change is read with the driver values at those times."
        )
    )

    insights = [
        (
            f"Zimbabwe VTEC peak {peak:.1f} TECU at {_utc(high_t)}; lowest {trough:.1f} TECU at {_utc(low_t)}; "
            f"latest {latest:.1f} TECU. Absolute level alone is not a storm — compare the shape with the quiet diurnal EUV curve."
        ),
        (
            f"The peak fell in the {peak_part} ({peak_hour:02d}:00 CAT) and the lowest value fell in the {trough_part} ({trough_hour:02d}:00 CAT). "
            + (
                "That timing follows the ordinary pattern of a daytime rise and a night-time fall."
                if diurnal_shape
                else "That timing does not follow the simple daytime-peak and night-time-low pattern, so the shape needs the driver readings at those times."
            )
        ),
        (
            f"At the TEC peak, {_companions(high_row)}. {_driver_text(peak_driver)} "
            + (
                "Kp reached 5 or Dst reached −50 nT at the TEC peak, so the geomagnetic context supports a disturbed interval. Confirm station-level TEC and S4 before a local impact statement."
                if storm_context
                else "Kp and Dst at the TEC peak stay below the usual storm markers of Kp 5 and Dst −50 nT, so the quiet EUV reading is the first interpretation unless local CORS TEC or S4 shows a separate disturbance."
            )
        ),
        (
            f"At the TEC minimum, {_companions(low_row)}. {_driver_text(trough_driver)}"
        ),
    ]
    if nearby_flares:
        named = ", ".join(
            f"{flare.get('flare_class')} at {str(flare.get('time') or '')[:16].replace('T', ' ')} UTC"
            for _gap, flare in nearby_flares[:4]
        )
        insights.append(
            f"Flares within 2 hours of the TEC peak: {named}. A same-hour dayside TEC rise during sunlight can be flare ionization; a change many hours later with Kp or Dst is more consistent with storm electrodynamics. Timing alone does not prove either cause."
        )
    elif flares:
        insights.append(
            f"{len(flares)} catalogued flare{'s' if len(flares) != 1 else ''} occurred in this period, none within 2 hours of the TEC peak. A flare farther from the peak is not treated as the cause of that peak."
        )
    else:
        insights.append(
            "No catalogued flare is paired with the TEC peak, so a flare explanation is not used for that peak."
        )
    if peak_s4 is not None:
        insights.append(
            f"S4 at the TEC peak was {peak_s4:.3f}. "
            + (
                "S4 at or above 0.3 means scintillation should be read with this TEC change. "
                if peak_s4 >= 0.3
                else "S4 stayed below the moderate scintillation line of 0.3 at the TEC peak. "
            )
            + "Scintillation is the local GNSS-quality line and is not declared from TEC alone."
        )
    insights.append(
        "Chain for this panel: F10.7 sets the slower TEC background; solar-wind speed, proton density and IMF Bz describe the upstream driver; Kp and Dst record the planetary response; this TEC record is the Zimbabwe ionospheric measurement; S4 is read beside it. Correlation is not causation."
    )
    if period == "hourly" or (end - start) <= timedelta(hours=2):
        insights.append(
            "This window is too short to show a full diurnal cycle. The reading describes how TEC changed across the specified hours, and it does not treat that short change as a daily peak or night-time minimum."
        )

    kp_peak = _extreme(work, "kp")
    dst_min = _extreme(work, "dst", lowest=True)
    wind_peak = _extreme(work, "plasma_speed")
    f107_peak = _extreme(work, "f107")
    s4_peak = _extreme(work, "s4")
    timing_bits = []
    if kp_peak:
        gap = abs((kp_peak[1] - high_t).total_seconds()) / 3600.0
        timing_bits.append(
            f"highest Kp {kp_peak[0]:.2f} at {_utc(kp_peak[1])} is {gap:.1f} hours from the TEC peak"
        )
    if dst_min:
        gap = abs((dst_min[1] - high_t).total_seconds()) / 3600.0
        timing_bits.append(
            f"most negative Dst {dst_min[0]:.0f} nT at {_utc(dst_min[1])} is {gap:.1f} hours from the TEC peak"
        )
    if wind_peak:
        gap = abs((wind_peak[1] - high_t).total_seconds()) / 3600.0
        timing_bits.append(
            f"fastest archived solar wind {wind_peak[0]:.0f} km/s at {_utc(wind_peak[1])} is {gap:.1f} hours from the TEC peak"
        )
    if f107_peak:
        timing_bits.append(f"highest F10.7 {f107_peak[0]:.1f} sfu at {_utc(f107_peak[1])}")
    if s4_peak:
        gap = abs((s4_peak[1] - high_t).total_seconds()) / 3600.0
        timing_bits.append(
            f"highest S4 {s4_peak[0]:.3f} at {_utc(s4_peak[1])} is {gap:.1f} hours from the TEC peak"
        )
    if timing_bits:
        insights.append(
            "Timing against the other measured series: "
            + "; ".join(timing_bits)
            + ". A shared time is a reason to inspect the records together, and it is not proof that one series caused the TEC change."
        )

    evening = work[work["hour_cat"].isin({16, 17, 18, 19})]["mean_vtec"]
    if not evening.empty:
        insights.append(
            f"Evening TEC, 16:00–19:00 CAT, averaged {float(evening.mean()):.1f} TECU across {int(len(evening))} samples. "
            "After sunset the ordinary curve falls, so an evening rise is read with S4 and station coverage before it is called a disturbance."
        )

    if "stations_online" in work.columns and largest_rise:
        stations = pd.to_numeric(work["stations_online"], errors="coerce")
        if stations.dropna().shape[0] >= 2:
            insights.append(
                f"CORS stations online ranged from {float(stations.min()):.0f} to {float(stations.max()):.0f} while TEC was recorded. "
                "A change in station count can move the network mean even when each remaining station is steady."
            )

    what = (
        f"From {_utc(first_t)} to {_utc(last_t)}, {len(work)} valid TEC samples from {source} ranged from {trough:.1f} to {peak:.1f} TECU, "
        f"a span of {span:.1f} TECU. The mean was {mean:.1f} TECU, the median was {median:.1f} TECU, and the standard deviation was {std:.1f} TECU "
        f"({cv:.0f}% of the mean). TEC started at {float(first['mean_vtec']):.1f} TECU and ended at {latest:.1f} TECU, "
        f"{latest - float(first['mean_vtec']):+.1f} TECU across the recorded span. "
        f"The latest value is {latest - mean:+.1f} TECU relative to the period mean."
    )
    if highest_hour and lowest_hour:
        what += (
            f" By CAT hour, the highest mean was {highest_hour['mean']:.1f} TECU near {highest_hour['hour_cat']:02d}:00 CAT, "
            f"and the lowest mean was {lowest_hour['mean']:.1f} TECU near {lowest_hour['hour_cat']:02d}:00 CAT."
        )
    part_bits = []
    for name, hours in (
        ("night", {20, 21, 22, 23, 0, 1, 2, 3}),
        ("pre-dawn", {4, 5}),
        ("morning", {6, 7, 8, 9, 10}),
        ("noon and afternoon", {11, 12, 13, 14, 15}),
        ("evening", {16, 17, 18, 19}),
    ):
        subset = work[work["hour_cat"].isin(hours)]["mean_vtec"]
        if subset.empty:
            part_bits.append(f"{name} has no TEC samples in this window")
        else:
            part_bits.append(
                f"{name} mean {float(subset.mean()):.1f} TECU, from {float(subset.min()):.1f} to {float(subset.max()):.1f} TECU"
            )
    what += " Across the local day: " + "; ".join(part_bits) + "."
    if (end - start) <= timedelta(hours=48):
        sequence = [
            f"{_cat(row['time'].to_pydatetime())} {float(row['mean_vtec']):.1f}"
            for _, row in work.iterrows()
        ]
        what += " The recorded sequence in CAT is " + "; ".join(sequence) + " TECU."
    elif "day_cat" in work.columns:
        day_bits = []
        for day, group in work.groupby("day_cat"):
            peak_row = group.loc[group["mean_vtec"].idxmax()]
            low_row_day = group.loc[group["mean_vtec"].idxmin()]
            day_bits.append(
                f"{day}: peak {float(peak_row['mean_vtec']):.1f} TECU at {_cat(peak_row['time'].to_pydatetime())}, "
                f"lowest {float(low_row_day['mean_vtec']):.1f} TECU at {_cat(low_row_day['time'].to_pydatetime())}"
            )
        if day_bits:
            shown = day_bits[:31]
            what += " Day-by-day course: " + "; ".join(shown)
            if len(day_bits) > 31:
                what += f"; and {len(day_bits) - 31} further days"
            what += "."
    if (first_t - start) > timedelta(hours=2):
        what += f" The first TEC sample in this window is at {_utc(first_t)} ({_cat(first_t)})."
    if (end - last_t) > timedelta(hours=2):
        what += f" No later TEC sample is recorded after {_utc(last_t)} ({_cat(last_t)}), so the rest of the window is not described."

    why = (
        "Quiet-day Zimbabwe TEC normally rises after sunrise under solar EUV ionisation, peaks near local noon to afternoon, and falls at night as recombination dominates. "
        f"The observed peak at {_cat(high_t)} and the observed minimum at {_cat(low_t)} are read against that curve. "
    )
    if diurnal_shape and not storm_context:
        why += "In this period the peak is in the daytime or evening and the minimum is at night, while Kp and Dst at the peak stay below storm level. That pattern is consistent with ordinary diurnal variation, unless a sharp step or a station-coverage change says otherwise. "
    elif storm_context:
        why += "Kp or Dst at the TEC peak meets a storm marker, so storm-time electrodynamics is a candidate explanation. It is not confirmed until the TEC change follows the geomagnetic change and local S4 or station TEC agrees. "
    else:
        why += "The peak and minimum times do not match the ordinary daytime-high and night-time-low pattern, so the variation needs the speed, Bz, Kp, Dst and S4 readings at those times before it is called either quiet diurnal behaviour or a disturbance. "
    why += "F10.7 describes the slower background. A high absolute TEC value does not by itself identify a storm or prove GNSS degradation."

    if first_mean is None or second_mean is None:
        trend = "The first or second half of the period has no TEC samples, so a half-period trend cannot be stated."
    elif second_mean > first_mean + max(abs(first_mean) * 0.05, 0.5):
        trend = f"TEC was higher later in the period: first-half mean {first_mean:.1f} TECU, second-half mean {second_mean:.1f} TECU."
    elif first_mean > second_mean + max(abs(first_mean) * 0.05, 0.5):
        trend = f"TEC was higher earlier in the period: first-half mean {first_mean:.1f} TECU, second-half mean {second_mean:.1f} TECU."
    else:
        trend = f"TEC means were similar across the period: first-half mean {first_mean:.1f} TECU, second-half mean {second_mean:.1f} TECU."
    if largest_rise and largest_fall:
        trend += (
            f" The largest rise between consecutive samples was {largest_rise[0]:+.1f} TECU, from {_utc(largest_rise[1])} ({_cat(largest_rise[1])}) to {_utc(largest_rise[2])} ({_cat(largest_rise[2])}), "
            f"about {largest_rise[3]:+.1f} TECU per hour. "
            f"The largest fall was {largest_fall[0]:+.1f} TECU, from {_utc(largest_fall[1])} ({_cat(largest_fall[1])}) to {_utc(largest_fall[2])} ({_cat(largest_fall[2])}), "
            f"about {largest_fall[3]:+.1f} TECU per hour. "
            f"The mean absolute change between consecutive samples was {mean_abs_step:.1f} TECU. "
        )
        if largest_rise[0] >= 8 or abs(largest_fall[0]) >= 8:
            trend += "A step of 8 TECU or more is a sharp change for the network mean and should be checked against station coverage and S4 at the same times. "
        else:
            trend += "The largest steps stay below 8 TECU, so the network mean does not show a sharp jump of that size. "
    if daily:
        high_day = max(daily, key=lambda row: row["mean"])
        low_day = min(daily, key=lambda row: row["mean"])
        trend += (
            f" Across CAT days, the highest daily mean was {high_day['mean']:.1f} TECU on {high_day['day']}, "
            f"and the lowest daily mean was {low_day['mean']:.1f} TECU on {low_day['day']}. "
            + "; ".join(
                f"{row['day']}: mean {row['mean']:.1f}, minimum {row['min']:.1f}, maximum {row['max']:.1f} TECU"
                for row in daily[:14]
            )
            + ("." if len(daily) <= 14 else f"; and {len(daily) - 14} further days in the same record.")
        )

    bands = []
    for name, hours in (
        ("morning", {6, 7, 8, 9, 10}),
        ("noon", {11, 12, 13, 14, 15}),
        ("night", {20, 21, 22, 23, 0, 1, 2, 3}),
    ):
        subset = work[work["hour_cat"].isin(hours)]["mean_vtec"]
        if subset.empty:
            bands.append(f"{name} TEC unavailable")
            continue
        observed = float(subset.mean())
        low, high = _QUIET[name]
        if observed < low:
            place = "below"
        elif observed > high:
            place = "above"
        else:
            place = "inside"
        bands.append(f"{name} mean {observed:.1f} TECU is {place} the quiet band {low:.0f}–{high:.0f} TECU")
    why += " Quiet-band comparison: " + "; ".join(bands) + "."
    night_subset = work[work["hour_cat"].isin({20, 21, 22, 23, 0, 1, 2, 3})]["mean_vtec"]
    if not night_subset.empty and float(night_subset.mean()) > 12:
        why += (
            f" Night TEC averaged {float(night_subset.mean()):.1f} TECU, above the quiet night band of 1–12 TECU. "
            "That departure is reported as a measured difference from the quiet local-time band. "
            "It is not by itself a storm diagnosis, and it needs station coverage, S4 and the geomagnetic readings at those hours."
        )
    if largest_rise and largest_rise[0] >= 8:
        rise_hour = _hour_cat(largest_rise[2])
        why += (
            f" The sharpest rise ended at {_cat(largest_rise[2])}, in the {_part_of_day(rise_hour)}. "
            + (
                "A rise after sunrise can belong to the ordinary daytime increase, although a step this large still needs the station count at the same time."
                if _part_of_day(rise_hour) in {"morning", "noon"}
                else "A rise of this size outside the morning increase is not the ordinary sunrise curve, so it is read with station coverage and the driver values at that hour."
            )
        )
    why += (
        " Quote VTEC in TECU with the measurement time, and compare it with the local-time quiet band "
        "before calling an anomaly. High absolute TEC alone neither identifies a storm nor proves GNSS degradation."
    )

    literature = (
        "The platform TEC reading quotes VTEC in TECU with coverage and measurement time, and compares it with a local-time baseline "
        "to separate ordinary diurnal variability from an anomaly. High absolute TEC alone neither identifies a storm nor proves GNSS degradation. "
        "NOAA geomagnetic levels describe global activity and do not by themselves establish a Zimbabwe ionospheric disturbance. "
        "Local timestamped TEC variability, scintillation and measured GNSS performance are the relevant checks. Correlation is not causation. "
        "On a quiet day, TEC rises after sunrise under solar EUV ionisation, peaks near local noon to afternoon, and falls at night as recombination dominates."
    )

    impact = (
        "TEC sets the ionospheric delay context for GNSS over Zimbabwe. A high, steady daytime value is often ordinary EUV behaviour. "
        "Rapid TEC changes, a departure from the quiet local-time band, or a TEC change that arrives with elevated S4 matter more for positioning than the absolute daytime level alone. "
        "NOAA geomagnetic levels do not by themselves establish a Zimbabwe ionospheric disturbance. "
        "This network mean can hide a station-level gradient. Fewer online CORS stations reduce confidence in the mean for those times."
    )
    if storm_context or (peak_s4 is not None and peak_s4 >= 0.3):
        impact += " The peak-time geomagnetic or scintillation readings justify a closer look at station tracking, but they do not by themselves prove a positioning outage."
    else:
        impact += " On the peak-time readings, the network mean does not by itself support a storm-impact statement."

    recommendations = (
        "Compare the TEC peak and the largest rise with Kp, Dst, solar-wind speed, IMF Bz, proton density and S4 at the same times. "
        "If the TEC change follows sunrise and peaks near local afternoon while Kp stays below 5 and Dst stays above −50 nT, describe it as diurnal variation. "
        "If the change follows elevated Kp, depressed Dst, or southward Bz, describe the timing and still confirm station-level CORS TEC and S4 before advising GNSS users. "
        "Do not treat a missing TEC sample as a quiet value."
    )
    confidence = (
        f"{len(work)} valid TEC samples from {source}, covering {_utc(first_t)} to {_utc(last_t)}. "
        "The analysis uses measured values only. Chart sampling elsewhere in the report may omit a short-lived peak; this reading uses the available samples in the window. "
        "Repeated archive values are not independent measurements. Station coverage limits how well the network mean represents every CORS site."
    )

    paragraphs = [
        lead,
        what,
        why,
        trend,
        f"At the TEC peak: {_companions(high_row)}. {_driver_text(peak_driver)}",
        f"At the TEC minimum: {_companions(low_row)}. {_driver_text(trough_driver)}",
        literature,
        impact,
        recommendations,
        confidence,
    ]
    if hourly:
        paragraphs.append(
            "CAT-hour means: "
            + "; ".join(
                f"{row['hour_cat']:02d}:00 CAT mean {row['mean']:.1f} TECU (min {row['min']:.1f}, max {row['max']:.1f}, {row['samples']} samples)"
                for row in hourly
            )
            + "."
        )

    return {
        "lead": lead,
        "insights": insights,
        "bullets": [
            "Quote VTEC in TECU with the measurement time. Compare it with the local-time quiet band before calling an anomaly.",
            what,
            why,
            trend,
            impact,
        ],
        "sections": {
            "whatHappening": what,
            "whyHappening": why,
            "trends": trend,
            "literature": literature,
            "zimbabweImpact": impact,
            "recommendations": recommendations,
            "confidence": confidence,
            "forecast": "This is a retrospective reading of measured TEC in the selected period. It is not a forecast of the next TEC peak.",
        },
        "hourly": hourly,
        "daily": daily,
        "paragraphs": paragraphs,
        "sample_count": int(len(work)),
        "source": source,
        "peak_tecu": round(peak, 1),
        "trough_tecu": round(trough, 1),
        "mean_tecu": round(mean, 1),
        "series": [
            {
                "time": row["time"].to_pydatetime().isoformat(),
                "label": row["time"].strftime("%m-%d %H:%M" if (end - start).total_seconds() > 24 * 3600 else "%H:%M"),
                "mean_vtec": round(float(row["mean_vtec"]), 3),
            }
            for _, row in work.iterrows()
        ],
    }


def tec_variation_section(payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": "tec_variation",
        "title": "How TEC varied over this period",
        "paragraphs": list(payload.get("paragraphs") or []),
    }
