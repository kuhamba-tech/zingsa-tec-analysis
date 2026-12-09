"""Timestamped observations for the Space Weather dashboard assistant."""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from statistics import median

from zgiis.space_weather.heliospheric_monitor import build_heliospheric_monitor

OBSERVATIONS = (
    ("solar_wind", "speed", "Solar wind speed · NOAA SWPC", "km/s", 1, 20),
    ("imf", "bz", "IMF Bz · NOAA SWPC", "nT", 2, 20),
    ("solar_wind", "pressure", "Proton dynamic pressure · NOAA SWPC inputs", "nPa", 2, 20),
    ("dst", "dst", "Dst · Kyoto WDC via NOAA SWPC", "nT", 0, 90),
)

GRAPH_SERIES = {
    "wind": ("solar_wind", "speed", "Solar wind speed · NOAA SWPC", "km/s", 1),
    "bz": ("imf", "bz", "IMF Bz · NOAA SWPC", "nT", 2),
    "pressure": ("solar_wind", "pressure", "Proton dynamic pressure · NOAA SWPC inputs", "nPa", 2),
    "dst": ("dst", "dst", "Dst · Kyoto WDC via NOAA SWPC", "nT", 0),
    "xray": ("xray", "flux", "GOES X-ray flux · NOAA SWPC", "W/m²", 2),
}


def _samples(rows, start: datetime | None, end: datetime) -> dict[datetime, float]:
    samples: dict[datetime, float] = {}
    for raw_time, raw_value in rows:
        try:
            stamp = datetime.fromisoformat(raw_time)
            stamp = stamp.replace(tzinfo=timezone.utc) if stamp.tzinfo is None else stamp.astimezone(timezone.utc)
            value = float(raw_value)
        except (TypeError, ValueError):
            continue
        if math.isfinite(value) and stamp <= end and (start is None or stamp >= start):
            samples[stamp] = value
    return samples


def _monitor_samples(monitor: dict, group: str, field: str, start: datetime, end: datetime):
    series = monitor.get(group) or {}
    return _samples(zip(series.get("times") or [], series.get(field) or []), start, end)


def coupling_evidence(monitor: dict, now: datetime, window_start: datetime | None = None) -> list[str]:
    """Calculate a signed L1 coupling proxy only from coincident recent observations."""
    start = now - timedelta(minutes=20)
    if window_start is not None:
        start = max(start, window_start)
    speed = _monitor_samples(monitor, "solar_wind", "speed", start, now)
    bz = _monitor_samples(monitor, "imf", "bz", start, now)
    shared = [stamp for stamp in speed.keys() & bz.keys() if speed[stamp] > 0]
    if not shared:
        return [f"Coupling calculation unavailable: no coincident wind speed and IMF Bz from {_utc(start)} to {_utc(now)}."]
    stamp = max(shared)
    ey = -speed[stamp] * bz[stamp] * 1e-3
    orientation = "southward" if bz[stamp] < 0 else "northward" if bz[stamp] > 0 else "neutral"
    evidence = [
        f"Calculated L1 electric-field proxy at {_utc(stamp)}: Ey ≈ −V·Bz × 10⁻³ = {ey:+.2f} mV/m "
        f"from {speed[stamp]:.1f} km/s and {bz[stamp]:+.2f} nT ({orientation} IMF).",
        "Southward IMF can favour dayside reconnection if sustained. This instantaneous proxy does "
        "not establish a storm, its future intensity, or an infrastructure impact in Zimbabwe.",
    ]
    if bz[stamp] < 0:
        run_start = stamp
        for earlier in sorted((time for time in bz if time < stamp), reverse=True):
            if bz[earlier] >= 0 or run_start - earlier > timedelta(minutes=2):
                break
            run_start = earlier
        if run_start < stamp:
            minutes = (stamp - run_start).total_seconds() / 60
            evidence.append(f"Southward samples at the paired timestamp extend at least {minutes:.1f} min within the analysis interval, with no gap above two minutes.")
    return evidence


def _observation_line(series: dict, field: str, label: str, unit: str, digits: int,
                      fresh_minutes: int, now: datetime) -> str:
    samples = _samples(zip(series.get("times") or [], series.get(field) or []), None, now)
    if not samples:
        return f"{label} — unavailable."
    latest = max(samples)
    age = now - latest
    line = f"{label} — {samples[latest]:.{digits}f} {unit} at {latest:%Y-%m-%d %H:%M} UTC."
    if age > timedelta(minutes=fresh_minutes):
        quality = "stale" if age > timedelta(hours=3) else "delayed"
        return f"{line} Feed {quality}; no current hour comparison."

    target = latest - timedelta(hours=1)
    candidates = [stamp for stamp in samples if abs(stamp - target) <= timedelta(minutes=15)]
    if not candidates:
        return f"{line} No reading near the one-hour baseline."
    baseline = min(candidates, key=lambda stamp: (abs(stamp - target), stamp))
    delta = samples[latest] - samples[baseline]
    span = round((latest - baseline).total_seconds() / 60)
    return (
        f"{line} Previously {samples[baseline]:.{digits}f} {unit} at "
        f"{baseline:%Y-%m-%d %H:%M} UTC ({delta:+.{digits}f} {unit} over {span} min)."
    )


def observation_brief(now: datetime | None = None) -> list[str]:
    monitor = build_heliospheric_monitor(include_archive=False)
    now = now or datetime.now(timezone.utc)
    return [
        _observation_line(monitor.get(group) or {}, field, label, unit, digits, freshness, now)
        for group, field, label, unit, digits, freshness in OBSERVATIONS
    ] + coupling_evidence(monitor, now)


def _utc(stamp: datetime) -> str:
    return f"{stamp:%Y-%m-%d %H:%M} UTC"


def _series_evidence(samples: dict[datetime, float], label: str, unit: str, digits: int,
                     expected_interval: timedelta, start: datetime, end: datetime) -> list[str]:
    if not samples:
        return [f"{label} — no observations in the selected window."]
    stamps = sorted(samples)
    first, last = stamps[0], stamps[-1]
    low = min(stamps, key=samples.__getitem__)
    high = max(stamps, key=samples.__getitem__)
    number = f".{digits}e" if unit == "W/m²" else f".{digits}f"
    evidence = [
        f"{label} — {len(stamps)} readings from {_utc(first)} to {_utc(last)}.",
        f"First {samples[first]:{number}} {unit}; last {samples[last]:{number}} {unit}.",
        f"Minimum {samples[low]:{number}} {unit} at {_utc(low)}; maximum "
        f"{samples[high]:{number}} {unit} at {_utc(high)}.",
    ]
    gap = max(b - a for a, b in zip([start, *stamps], [*stamps, end]))
    if gap > expected_interval * 2:
        evidence.append(f"Largest gap including window edges: {gap.total_seconds() / 60:.0f} minutes.")
    if first == last:
        evidence.append("One reading cannot establish a trend.")
    else:
        first_value, last_value = samples[first], samples[last]
        delta = last_value - first_value
        change = f"; {delta / first_value * 100:+.1f}%" if first_value > 0 and unit != "nT" else ""
        evidence.append(
            f"Observed endpoint change: {delta:{number}} {unit}{change}. "
            f"Median of available samples: {median(samples.values()):{number}} {unit}."
        )
        evidence.append("A change within this window does not establish an anomaly against a historical baseline.")
    return evidence


def graph_evidence(metric: str, hours: float) -> list[str]:
    group, field, label, unit, digits = GRAPH_SERIES[metric]
    monitor = build_heliospheric_monitor(include_archive=hours > 24)
    end = datetime.now(timezone.utc)
    start = end - timedelta(hours=hours)
    samples = _monitor_samples(monitor, group, field, start, end)
    cadence = 60 if metric == "dst" else 15 if hours > 24 else 1
    evidence = [
        f"Selected window: {_utc(start)} to {_utc(end)}.",
        *_series_evidence(samples, label, unit, digits, timedelta(minutes=cadence), start, end),
    ]
    if metric in {"wind", "bz", "pressure"}:
        evidence.extend(coupling_evidence(monitor, end, start))
    return evidence


def station_evidence(rows, station_codes: tuple[str, str], hours: int, bin_minutes: int) -> list[str]:
    end = datetime.now(timezone.utc)
    start = end - timedelta(hours=hours)
    by_code = {row.station.lower().rstrip("_"): row for row in rows}
    evidence = [f"Zimbabwe CORS GOPI VTEC · {_utc(start)} to {_utc(end)} · {bin_minutes}-minute bins."]
    station_samples = []
    for code in station_codes:
        row = by_code.get(code)
        samples = _samples(((point.time, point.vtec_tecu) for point in row.points), start, end) if row else {}
        station_samples.append(samples)
        label = f"{row.name} ({code.upper()})" if row else code.upper()
        evidence.extend(_series_evidence(samples, label, "TECU", 1, timedelta(minutes=bin_minutes), start, end))

    a, b = station_samples
    shared = sorted(a.keys() & b.keys())
    if len(shared) < 2:
        evidence.append(f"{len(shared)} shared timestamp bins. Too little overlap to compare changes.")
    else:
        first, last = shared[0], shared[-1]
        evidence.append(
            f"{len(shared)} shared bins, {_utc(first)} to {_utc(last)}. "
            f"Over those same endpoints, {station_codes[0].upper()} changed by {a[last] - a[first]:+.1f} TECU "
            f"and {station_codes[1].upper()} by {b[last] - b[first]:+.1f} TECU."
        )
    return evidence
