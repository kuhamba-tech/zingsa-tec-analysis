"""Cross-reference solar-wind speed, Dst, Kp, IMF Bz and proton density.

Every value comes from a measured archive or NOAA product. A missing series
stays unavailable and is not filled with a quiet or typical value.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import pandas as pd

_HEADERS = {
    "User-Agent": "ZGIIS/1.0 (Zimbabwe space-weather dashboard)",
    "Accept": "application/json",
}
_WIND_URL = "https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json"
_MAG_URL = "https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json"
_KP_URL = "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json"
_DST_URL = "https://services.swpc.noaa.gov/products/kyoto-dst.json"

_SAMPLE_ROWS = {
    "hourly": 8,
    "daily": 16,
    "weekly": 21,
    "monthly": 24,
    "yearly": 24,
}
_SOLAR1_DAYS = {
    "hourly": 2,
    "daily": 3,
    "weekly": 8,
    "monthly": 32,
    "yearly": 52,
}


def _parse_time(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        stamp = value
    elif isinstance(value, pd.Timestamp):
        stamp = value.to_pydatetime()
    elif isinstance(value, str) and value.strip():
        try:
            stamp = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
        except ValueError:
            return None
    else:
        return None
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp.astimezone(timezone.utc)


def _fmt(stamp: datetime | None) -> str:
    if stamp is None:
        return "time unavailable"
    return stamp.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def _finite(value: Any) -> float | None:
    try:
        if value is None or (isinstance(value, float) and pd.isna(value)):
            return None
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number:
        return None
    return number


def _bucket(stamp: datetime) -> datetime:
    return stamp.replace(minute=stamp.minute // 15 * 15, second=0, microsecond=0)


def _fetch_json(url: str) -> Any:
    import requests

    try:
        response = requests.get(url, timeout=(4, 16), headers=_HEADERS)
        response.raise_for_status()
        return response.json()
    except Exception:
        return None


def _prefer_source(current: dict[str, Any] | None, candidate: dict[str, Any]) -> dict[str, Any]:
    if current is None:
        return candidate
    if candidate.get("active") and not current.get("active"):
        return candidate
    if current.get("active") and not candidate.get("active"):
        return current
    rank = {"SOLAR1": 0, "DSCOVR": 1, "ACE": 2}
    if rank.get(str(candidate.get("source") or ""), 9) < rank.get(str(current.get("source") or ""), 9):
        return candidate
    return current


def _series_from_pairs(pairs: list[tuple[datetime, float]]) -> list[tuple[datetime, float]]:
    merged: dict[datetime, float] = {}
    for stamp, value in pairs:
        merged[stamp] = value
    return sorted(merged.items())


def _add(series: dict[datetime, float], stamp: datetime | None, value: float | None, start: datetime, end: datetime) -> None:
    if stamp is None or value is None or stamp < start or stamp > end:
        return
    series[stamp] = value


def _load_timeline(start: datetime, end: datetime) -> dict[str, list[tuple[datetime, float]]]:
    try:
        from zgiis.db.space_weather_db import SpaceWeatherDB

        db = SpaceWeatherDB()
        try:
            return db.read_timeline_bins(
                [
                    "imf_bz",
                    "solar_wind_density",
                    "solar_wind_speed",
                    "solar_wind",
                    "kp",
                    "kp_observed",
                    "dst",
                ],
                since=start,
                before=end + timedelta(minutes=1),
                bin_minutes=15,
            )
        finally:
            close = getattr(db, "close", None)
            if callable(close):
                close()
    except Exception:
        return {}


def _load_archive(df: pd.DataFrame | None, start: datetime, end: datetime) -> dict[str, list[tuple[datetime, float]]]:
    out: dict[str, list[tuple[datetime, float]]] = {"speed": [], "kp": [], "dst": []}
    if df is None or df.empty or "time" not in df.columns:
        return out
    for _, row in df.iterrows():
        stamp = _parse_time(row.get("time"))
        if stamp is None or stamp < start or stamp > end:
            continue
        speed = _finite(row.get("plasma_speed"))
        kp = _finite(row.get("kp"))
        dst = _finite(row.get("dst"))
        if speed is not None:
            out["speed"].append((stamp, speed))
        if kp is not None:
            out["kp"].append((stamp, kp))
        if dst is not None:
            out["dst"].append((stamp, dst))
    return out


def _load_rtsw(start: datetime, end: datetime) -> dict[str, list[tuple[datetime, float]]]:
    wind_rows = _fetch_json(_WIND_URL)
    mag_rows = _fetch_json(_MAG_URL)
    speed: dict[datetime, float] = {}
    density: dict[datetime, float] = {}
    bz: dict[datetime, float] = {}

    chosen_wind: dict[datetime, dict[str, Any]] = {}
    if isinstance(wind_rows, list):
        for row in wind_rows:
            if not isinstance(row, dict):
                continue
            stamp = _parse_time(row.get("time_tag"))
            if stamp is None:
                continue
            minute = stamp.replace(second=0, microsecond=0)
            chosen_wind[minute] = _prefer_source(chosen_wind.get(minute), row)
    for minute, row in chosen_wind.items():
        speed_value = _finite(row.get("proton_speed") if row.get("proton_speed") is not None else row.get("speed"))
        density_value = _finite(row.get("proton_density") if row.get("proton_density") is not None else row.get("density"))
        if speed_value is not None and speed_value <= 0:
            speed_value = None
        if density_value is not None and density_value < 0:
            density_value = None
        _add(speed, minute, speed_value, start, end)
        _add(density, minute, density_value, start, end)

    chosen_mag: dict[datetime, dict[str, Any]] = {}
    if isinstance(mag_rows, list):
        for row in mag_rows:
            if not isinstance(row, dict):
                continue
            stamp = _parse_time(row.get("time_tag"))
            if stamp is None:
                continue
            minute = stamp.replace(second=0, microsecond=0)
            chosen_mag[minute] = _prefer_source(chosen_mag.get(minute), row)
    for minute, row in chosen_mag.items():
        bz_value = _finite(row.get("bz_gsm") if row.get("bz_gsm") is not None else row.get("bz"))
        _add(bz, minute, bz_value, start, end)

    return {
        "speed": sorted(speed.items()),
        "density": sorted(density.items()),
        "bz": sorted(bz.items()),
    }


def _load_indices(start: datetime, end: datetime) -> dict[str, list[tuple[datetime, float]]]:
    kp_rows = _fetch_json(_KP_URL)
    dst_rows = _fetch_json(_DST_URL)
    kp: list[tuple[datetime, float]] = []
    dst: list[tuple[datetime, float]] = []
    if isinstance(kp_rows, list):
        for row in kp_rows:
            if not isinstance(row, dict):
                continue
            stamp = _parse_time(row.get("time_tag"))
            value = _finite(row.get("Kp") if row.get("Kp") is not None else row.get("kp"))
            if stamp is None or value is None or stamp < start - timedelta(hours=3) or stamp > end:
                continue
            kp.append((stamp, value))
    if isinstance(dst_rows, list):
        for row in dst_rows:
            if not isinstance(row, dict):
                continue
            stamp = _parse_time(row.get("time_tag"))
            value = _finite(row.get("dst"))
            if stamp is None or value is None or stamp < start - timedelta(hours=1) or stamp > end:
                continue
            dst.append((stamp, value))
    return {"kp": kp, "dst": dst}


def _days(start: datetime, end: datetime) -> list:
    day = start.date()
    last = end.date()
    days = []
    while day <= last:
        days.append(day)
        day += timedelta(days=1)
    return days


def _even(items: list, count: int) -> list:
    if count <= 0 or not items:
        return []
    if len(items) <= count:
        return list(items)
    if count == 1:
        return [items[len(items) // 2]]
    chosen = []
    used: set[int] = set()
    for index in range(count):
        position = round(index * (len(items) - 1) / (count - 1))
        if position in used:
            continue
        used.add(position)
        chosen.append(items[position])
    return chosen


def _load_solar1(start: datetime, end: datetime, period: str, need_bz: bool, need_density: bool) -> dict[str, list[tuple[datetime, float]]]:
    if not need_bz and not need_density:
        return {"speed": [], "density": [], "bz": []}
    window_days = _days(start, end)
    limit = _SOLAR1_DAYS.get(period, 3)
    days = window_days if len(window_days) <= limit else _even(window_days, limit)
    hour = int(datetime.now(timezone.utc).timestamp() // 3600)
    speed: list[tuple[datetime, float]] = []
    density: list[tuple[datetime, float]] = []
    bz: list[tuple[datetime, float]] = []
    try:
        from zgiis.space_weather.solar_magnetic_archive import _daily_bins as mag_bins
        from zgiis.space_weather.solar_plasma_archive import _daily_bins as plasma_bins
    except Exception:
        return {"speed": [], "density": [], "bz": []}

    def load_day(day):
        plasma = {}
        magnetic = {}
        if need_density:
            try:
                plasma = plasma_bins(day, hour)
            except Exception:
                plasma = {}
        if need_bz:
            try:
                magnetic = mag_bins(day, hour)
            except Exception:
                magnetic = {}
        return plasma, magnetic

    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=6) as pool:
        loaded = list(pool.map(load_day, days))
    for plasma, magnetic in loaded:
        for stamp, value in plasma.get("solar_wind_speed", []):
            if start <= stamp <= end:
                speed.append((stamp, float(value)))
        for stamp, value in plasma.get("solar_wind_density", []):
            if start <= stamp <= end:
                density.append((stamp, float(value)))
        for stamp, value in magnetic.get("imf_bz", []):
            if start <= stamp <= end:
                bz.append((stamp, float(value)))
    return {"speed": speed, "density": density, "bz": bz}


def _merge(*groups: list[tuple[datetime, float]]) -> list[tuple[datetime, float]]:
    merged: dict[datetime, float] = {}
    for group in groups:
        for stamp, value in group:
            merged[stamp] = value
    return sorted(merged.items())


def _nearest(series: list[tuple[datetime, float]], when: datetime, max_seconds: float) -> tuple[datetime, float] | None:
    if not series:
        return None
    best = min(series, key=lambda item: abs((item[0] - when).total_seconds()))
    if abs((best[0] - when).total_seconds()) > max_seconds:
        return None
    return best


def _extreme(series: list[tuple[datetime, float]], *, lowest: bool = False) -> tuple[datetime, float] | None:
    if not series:
        return None
    return min(series, key=lambda item: item[1]) if lowest else max(series, key=lambda item: item[1])


def _reading(series: dict[str, list[tuple[datetime, float]]], when: datetime) -> dict[str, float | None]:
    limits = {
        "speed": 20 * 60,
        "density": 20 * 60,
        "bz": 20 * 60,
        "kp": 3 * 3600,
        "dst": 90 * 60,
    }
    values: dict[str, float | None] = {}
    for key, limit in limits.items():
        found = _nearest(series[key], when, limit)
        values[key] = None if found is None else found[1]
    return values


def _companion_text(values: dict[str, float | None], skip: str) -> str:
    labels = (
        ("speed", "speed", " km/s", 0),
        ("density", "proton density", " cm⁻³", 2),
        ("bz", "IMF Bz", " nT", 2),
        ("kp", "Kp", "", 2),
        ("dst", "Dst", " nT", 0),
    )
    bits = []
    for key, label, unit, digits in labels:
        if key == skip:
            continue
        value = values.get(key)
        bits.append(f"{label} unavailable" if value is None else f"{label} {value:.{digits}f}{unit}")
    return "; ".join(bits)


def _bz_state(value: float | None) -> str:
    if value is None:
        return "unavailable"
    if value < 0:
        return "southward"
    if value > 0:
        return "northward"
    return "near zero"


def _longest_southward_minutes(bz: list[tuple[datetime, float]]) -> int:
    if not bz:
        return 0
    ordered = sorted((_bucket(stamp), value) for stamp, value in bz)
    longest = 0
    run = 0
    previous: datetime | None = None
    for stamp, value in ordered:
        if value < 0 and (previous is None or stamp - previous <= timedelta(minutes=20)):
            run += 15 if previous is None or stamp != previous else 0
            if previous is None:
                run = 15
            longest = max(longest, run)
        elif value < 0:
            run = 15
            longest = max(longest, run)
        else:
            run = 0
        previous = stamp
    return longest


def _downsample(rows: list[dict[str, Any]], count: int) -> list[dict[str, Any]]:
    if len(rows) <= count:
        return rows
    picked = _even(rows, count)
    if rows[-1] not in picked:
        picked[-1] = rows[-1]
    return picked


def _aligned_rows(series: dict[str, list[tuple[datetime, float]]], start: datetime, end: datetime, count: int) -> list[dict[str, Any]]:
    anchors = series["speed"] or series["density"] or series["bz"] or series["kp"] or series["dst"]
    if not anchors:
        return []
    rows = []
    for stamp, _value in anchors:
        if stamp < start or stamp > end:
            continue
        values = _reading(series, stamp)
        rows.append(
            {
                "time": stamp.isoformat(),
                "speed": None if values["speed"] is None else round(values["speed"], 1),
                "density": None if values["density"] is None else round(values["density"], 2),
                "bz": None if values["bz"] is None else round(values["bz"], 2),
                "kp": None if values["kp"] is None else round(values["kp"], 2),
                "dst": None if values["dst"] is None else round(values["dst"], 1),
            }
        )
    # Collapse to one row per 15-minute bucket so the table stays readable.
    collapsed: dict[str, dict[str, Any]] = {}
    for row in rows:
        stamp = _parse_time(row["time"])
        if stamp is None:
            continue
        collapsed[_bucket(stamp).isoformat()] = {**row, "time": _bucket(stamp).isoformat()}
    return _downsample([collapsed[key] for key in sorted(collapsed)], count)


def build_report_driver_cross(
    start: datetime,
    end: datetime,
    period: str,
    archive: pd.DataFrame | None = None,
    series: dict[str, list[tuple[datetime, float]]] | None = None,
) -> dict[str, Any]:
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    start = start.astimezone(timezone.utc)
    end = end.astimezone(timezone.utc)

    if series is None:
        timeline = _load_timeline(start, end)
        archive_series = _load_archive(archive, start, end)
        rtsw = _load_rtsw(start, end)
        indices = _load_indices(start, end)
        speed = _merge(
            [(stamp, value) for stamp, value in timeline.get("solar_wind_speed", [])],
            [(stamp, value) for stamp, value in timeline.get("solar_wind", [])],
            archive_series["speed"],
            rtsw["speed"],
        )
        density = _merge(timeline.get("solar_wind_density", []), rtsw["density"])
        bz = _merge(timeline.get("imf_bz", []), rtsw["bz"])
        kp = _merge(
            timeline.get("kp", []),
            timeline.get("kp_observed", []),
            archive_series["kp"],
            indices["kp"],
        )
        dst = _merge(timeline.get("dst", []), archive_series["dst"], indices["dst"])
        def _starts_late(points: list[tuple[datetime, float]]) -> bool:
            return not points or points[0][0] > start + timedelta(hours=6)

        need_density = _starts_late(density)
        need_bz = _starts_late(bz)
        if need_density or need_bz:
            filled = _load_solar1(start, end, period, need_bz, need_density)
            speed = _merge(filled["speed"], speed)
            density = _merge(filled["density"], density)
            bz = _merge(filled["bz"], bz)
        series = {"speed": speed, "density": density, "bz": bz, "kp": kp, "dst": dst}

    coverage = {key: len(series.get(key) or []) for key in ("speed", "density", "bz", "kp", "dst")}
    paragraphs = [
        (
            f"This cross-reference compares solar-wind speed, proton density, IMF Bz, Kp and Dst from {_fmt(start)} to {_fmt(end)}. "
            "Speed and proton density describe the solar wind arriving upstream. IMF Bz is the north–south magnetic field: negative Bz is southward and couples more readily into the magnetosphere, while positive Bz is northward and favours deflection around the magnetic shield. "
            "Kp is the planetary geomagnetic index, and Dst is the ring-current index in nanotesla. "
            "Each comparison uses the nearest measured value of the other series at that time. A shared time is a coincidence check, not proof that one measurement caused another."
        )
    ]

    missing = [
        label
        for key, label in (
            ("speed", "solar-wind speed"),
            ("density", "proton density"),
            ("bz", "IMF Bz"),
            ("kp", "Kp"),
            ("dst", "Dst"),
        )
        if not series.get(key)
    ]
    if missing:
        paragraphs.append(
            "Unavailable in this period, and not replaced with estimated values: " + ", ".join(missing) + "."
        )

    extremes = (
        ("speed", "fastest solar-wind speed", False, " km/s", 0),
        ("density", "highest proton density", False, " cm⁻³", 2),
        ("bz", "most southward IMF Bz", True, " nT", 2),
        ("kp", "highest Kp", False, "", 2),
        ("dst", "most negative Dst", True, " nT", 0),
    )
    extreme_rows = []
    for key, label, lowest, unit, digits in extremes:
        found = _extreme(series.get(key) or [], lowest=lowest)
        if found is None:
            paragraphs.append(f"{label[0].upper() + label[1:]} cannot be compared because that series has no measured samples in this period.")
            continue
        stamp, value = found
        companions = _reading(series, stamp)
        extreme_rows.append(
            {
                "parameter": label,
                "time": stamp.isoformat(),
                "value": round(value, digits if digits else 2),
                **{name: None if companions[name] is None else round(companions[name], 2) for name in companions},
            }
        )
        extra = ""
        if key == "bz":
            extra = f" At that time Bz was {_bz_state(value)}."
        elif key == "speed" and companions.get("bz") is not None:
            extra = f" Bz was {_bz_state(companions['bz'])} when the wind was fastest."
        elif key == "density" and companions.get("speed") is not None and companions.get("density") is not None:
            pressure = 1.6726e-6 * companions["density"] * companions["speed"] ** 2
            extra = f" Proton dynamic pressure at that nearest speed was about {pressure:.2f} nPa."
        paragraphs.append(
            f"The {label} in this period was {value:.{digits}f}{unit} at {_fmt(stamp)}. "
            f"At the nearest measured times, the other drivers read: {_companion_text(companions, key)}.{extra}"
        )

    bz_series = series.get("bz") or []
    if bz_series:
        south = sum(1 for _stamp, value in bz_series if value < 0)
        north = sum(1 for _stamp, value in bz_series if value > 0)
        share = 100.0 * south / len(bz_series)
        longest = _longest_southward_minutes(bz_series)
        paragraphs.append(
            f"IMF Bz was southward in {south} of {len(bz_series)} measured samples ({share:.0f}%) and northward in {north}. "
            f"The longest continuous southward stretch in the sampled record was about {longest} minutes. "
            + (
                "A sustained southward field, especially with faster or denser wind, is the condition under which Kp can rise and Dst can become more negative. "
                if longest >= 30
                else "The southward intervals were short, so a later Kp rise or Dst decrease should not be assigned to Bz from duration alone. "
            )
            + "Northward Bz does not by itself rule out a geomagnetic response already underway from an earlier southward interval."
        )

    speed_peak = _extreme(series.get("speed") or [], lowest=False)
    bz_min = _extreme(bz_series, lowest=True)
    kp_peak = _extreme(series.get("kp") or [], lowest=False)
    dst_min = _extreme(series.get("dst") or [], lowest=True)
    density_peak = _extreme(series.get("density") or [], lowest=False)

    if speed_peak and kp_peak:
        gap = (kp_peak[0] - speed_peak[0]).total_seconds() / 3600.0
        paragraphs.append(
            f"The fastest wind, {speed_peak[1]:.0f} km/s at {_fmt(speed_peak[0])}, and the highest Kp, {kp_peak[1]:.2f} at {_fmt(kp_peak[0])}, "
            f"are {abs(gap):.1f} hours apart. "
            + (
                "Kp peaked after the speed maximum, which is the order expected if a faster stream later disturbed the planetary field. "
                if gap > 0.25
                else "Kp peaked before or with the speed maximum, so this Kp peak is not a delayed response to that later wind maximum. "
                if gap < -0.25
                else "They fall in the same short interval. "
            )
            + (
                "Kp reached the G1 threshold of 5, so the planetary field was at storm level at that peak."
                if kp_peak[1] >= 5
                else "Kp stayed below the G1 storm threshold of 5 at that peak."
            )
        )

    if bz_min and dst_min:
        gap = (dst_min[0] - bz_min[0]).total_seconds() / 3600.0
        paragraphs.append(
            f"The most southward Bz, {bz_min[1]:.2f} nT at {_fmt(bz_min[0])}, and the most negative Dst, {dst_min[1]:.0f} nT at {_fmt(dst_min[0])}, "
            f"are {abs(gap):.1f} hours apart. "
            + (
                "Dst reached its minimum after the southward Bz extreme, which is consistent with a delayed ring-current response, but only if Bz was actually southward. "
                if gap > 0.25 and bz_min[1] < 0
                else "The most negative Bz in this period was not southward, so that Bz extreme is not evidence of southward coupling. "
                if bz_min[1] >= 0
                else "Dst reached its minimum before that southward extreme, so the Dst minimum should not be written as a response to the later Bz value. "
            )
            + (
                "Dst at or below −50 nT marks a disturbed ring current."
                if dst_min[1] <= -50
                else "Dst stayed above the −50 nT disturbance marker at its minimum."
            )
        )

    if density_peak and speed_peak:
        at_density = _reading(series, density_peak[0])
        speed_text = (
            f"Speed at that time was {at_density['speed']:.0f} km/s. "
            if at_density.get("speed") is not None
            else "Speed at that time was unavailable. "
        )
        paragraphs.append(
            f"Proton density peaked at {density_peak[1]:.2f} cm⁻³ at {_fmt(density_peak[0])}. {speed_text}"
        )
        paragraphs[-1] += (
            "Density raises the pressure on the magnetosphere when it arrives with the solar wind. "
            "A density peak with slow wind is a weaker compression than the same density with fast wind. "
            "Read density together with speed and Bz before treating it as a storm driver."
        )

    if kp_peak and dst_min:
        gap = abs((kp_peak[0] - dst_min[0]).total_seconds()) / 3600.0
        at_kp = _reading(series, kp_peak[0])
        dst_text = (
            f"At the Kp peak, Dst was {at_kp['dst']:.0f} nT"
            if at_kp.get("dst") is not None
            else "At the Kp peak, Dst was unavailable"
        )
        paragraphs.append(f"Highest Kp and most negative Dst are {gap:.1f} hours apart. {dst_text}")
        paragraphs[-1] += (
            f", IMF Bz was {at_kp['bz']:.2f} nT ({_bz_state(at_kp['bz'])})" if at_kp.get("bz") is not None else ", IMF Bz was unavailable"
        )
        paragraphs[-1] += (
            f", speed was {at_kp['speed']:.0f} km/s" if at_kp.get("speed") is not None else ", speed was unavailable"
        )
        paragraphs[-1] += (
            f", and proton density was {at_kp['density']:.2f} cm⁻³." if at_kp.get("density") is not None else ", and proton density was unavailable."
        )
        paragraphs[-1] += (
            " Kp and Dst describe the magnetospheric response. Speed, density and Bz describe the upstream driver. "
            "They support a coupled interval only when the response follows the driver and the other measurements agree."
        )

    samples = _aligned_rows(series, start, end, _SAMPLE_ROWS.get(period, 16))
    if samples:
        paragraphs.append(
            f"The table samples {len(samples)} times across this period, with speed, proton density, IMF Bz, Kp and Dst aligned to the nearest measured values. "
            "Blank cells mean that series had no measurement close enough to that time."
        )
    else:
        paragraphs.append(
            "No aligned driver samples could be assembled for this period, so the speed, density, Bz, Kp and Dst comparison is limited to the statements above."
        )

    paragraphs.append(
            "Sources for this comparison are the report archive where it stores speed, Kp and Dst; the graph timeline where it stores IMF Bz and proton density; "
        "NOAA RTSW solar-wind and magnetometer measurements; the NOAA planetary K-index; Kyoto Dst; and SOLAR-1 plasma and magnetic archives when the recent feeds do not cover the selected period."
        + (
            " For a yearly window, SOLAR-1 history is sampled across the year rather than read at every day, so an extreme between sampled days can be missed."
            if period == "yearly"
            else ""
        )
    )

    charts = {
        "labels": [_fmt(_parse_time(row["time"])).replace(" UTC", "") for row in samples],
        "speed": [row["speed"] for row in samples],
        "density": [row["density"] for row in samples],
        "bz": [row["bz"] for row in samples],
        "kp": [row["kp"] for row in samples],
        "dst": [row["dst"] for row in samples],
    }
    return {
        "coverage": coverage,
        "samples": samples,
        "extremes": extreme_rows,
        "charts": charts,
        "paragraphs": paragraphs,
    }


def driver_cross_section(payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": "driver_cross_reference",
        "title": "Cross-reference of speed, Dst, Kp, IMF Bz and proton density",
        "paragraphs": list(payload.get("paragraphs") or []),
    }


def unavailable_driver_cross(start: datetime, end: datetime) -> dict[str, Any]:
    return {
        "coverage": {"speed": 0, "density": 0, "bz": 0, "kp": 0, "dst": 0},
        "samples": [],
        "extremes": [],
        "charts": {"labels": [], "speed": [], "density": [], "bz": [], "kp": [], "dst": []},
        "paragraphs": [
            (
                f"The cross-reference of solar-wind speed, Dst, Kp, IMF Bz and proton density from {_fmt(start)} to {_fmt(end)} "
                "could not be assembled. Missing measurements are not replaced with estimated values."
            )
        ],
    }
