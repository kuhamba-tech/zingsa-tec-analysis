"""Flares and candidate coronal holes for one space-weather report window.

Flares come from NOAA GOES lists, NOAA daily event reports, and NASA DONKI.
Coronal-hole counts come from NASA SDO AIA 193 Å frames. Missing catalogues or
frames stay unavailable and are never replaced with invented counts.
"""
from __future__ import annotations

import json
import re
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone
from typing import Any

from zgiis.space_weather.coronal_hole_count import count_candidate_coronal_holes
from zgiis.space_weather.solar_disk import (
    BROWSE_ROOT,
    _NOAA_DAILY,
    _aia_archive_frames,
    _flare_regions,
)

_GOES_FLARES = "https://services.swpc.noaa.gov/json/goes/primary/xray-flares-7-day.json"
_EDITED_EVENTS = "https://services.swpc.noaa.gov/json/edited_events.json"
_DONKI_FLR = "https://ccmc.gsfc.nasa.gov/DONKI-API/get/FLR"
_HEADERS = {
    "User-Agent": "ZGIIS/1.0 (Zimbabwe space-weather dashboard)",
    "Accept": "*/*",
}
_CLASS = re.compile(r"^([ABCMX])(\d+(?:\.\d+)?)?$", re.IGNORECASE)

_LISTING_CACHE: dict[str, tuple[float, str]] = {}
_IMAGE_CACHE: dict[str, tuple[float, dict[str, Any] | None]] = {}
_CACHE_LOCK = threading.Lock()
_CACHE_TTL = 30 * 60

_EVOLUTION_SAMPLES = {
    "hourly": 4,
    "daily": 8,
    "weekly": 12,
    "monthly": 16,
    "yearly": 18,
}
_ANALYSIS_BUDGET = {
    "hourly": 8,
    "daily": 16,
    "weekly": 24,
    "monthly": 30,
    "yearly": 34,
}
_DETAIL_LIMIT = {
    "hourly": 8,
    "daily": 12,
    "weekly": 14,
    "monthly": 16,
    "yearly": 16,
}


def _now() -> float:
    import time

    return time.time()


def _parse_time(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        stamp = value
    elif isinstance(value, str) and value.strip():
        text = value.strip().replace("Z", "+00:00")
        if " " in text and "T" not in text:
            text = text.replace(" ", "T", 1)
        try:
            stamp = datetime.fromisoformat(text)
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


def _class_text(value: Any) -> str | None:
    text = str(value or "").strip().upper().replace(" ", "")
    match = _CLASS.match(text)
    if not match:
        return None
    letter = match.group(1).upper()
    magnitude = match.group(2) or ""
    return f"{letter}{magnitude}"


def _class_strength(flare_class: str) -> float:
    letter = flare_class[:1].upper()
    try:
        magnitude = float(flare_class[1:] or 1.0)
    except ValueError:
        magnitude = 1.0
    base = {"A": 0, "B": 100, "C": 200, "M": 300, "X": 400}.get(letter, -100)
    return base + magnitude


def _class_number(flare_class: str) -> float:
    try:
        return float(flare_class[1:] or 0.0)
    except ValueError:
        return 0.0


def _is_noticeable(flare_class: str) -> bool:
    letter = flare_class[:1].upper()
    if letter in {"M", "X"}:
        return True
    return letter == "C" and _class_number(flare_class) >= 5.0


def _fetch_text(url: str, timeout: tuple[float, float] = (4, 12)) -> str:
    import requests

    try:
        response = requests.get(url, timeout=timeout, headers=_HEADERS)
        response.raise_for_status()
        return response.text
    except requests.RequestException:
        return ""


def _fetch_bytes(url: str, timeout: tuple[float, float] = (4, 14)) -> bytes:
    import requests

    try:
        response = requests.get(url, timeout=timeout, headers=_HEADERS)
        response.raise_for_status()
        return response.content
    except requests.RequestException:
        return b""


def _listing(day: date) -> str:
    key = day.isoformat()
    with _CACHE_LOCK:
        cached = _LISTING_CACHE.get(key)
        if cached and _now() - cached[0] < _CACHE_TTL:
            return cached[1]
    text = _fetch_text(f"{BROWSE_ROOT}/{day:%Y/%m/%d}/", timeout=(4, 12))
    with _CACHE_LOCK:
        _LISTING_CACHE[key] = (_now(), text)
    return text


def _frames_for_day(day: date) -> list[dict[str, Any]]:
    listing = _listing(day)
    if not listing:
        return []
    frames = []
    for row in _aia_archive_frames(day, listing).get("1024_0193", []):
        stamp = _parse_time(row.get("time"))
        url = str(row.get("url") or "")
        if stamp is None or not url:
            continue
        frames.append({"time": stamp, "url": url})
    frames.sort(key=lambda item: item["time"])
    return frames


def _days_between(start: datetime, end: datetime) -> list[date]:
    day = start.date()
    last = end.date()
    days: list[date] = []
    while day <= last:
        days.append(day)
        day += timedelta(days=1)
    return days


def _even_pick(items: list[Any], count: int) -> list[Any]:
    if count <= 0 or not items:
        return []
    if len(items) <= count:
        return list(items)
    if count == 1:
        return [items[len(items) // 2]]
    chosen: list[Any] = []
    used: set[int] = set()
    for index in range(count):
        position = round(index * (len(items) - 1) / (count - 1))
        if position in used:
            continue
        used.add(position)
        chosen.append(items[position])
    return chosen


def _analyse_frame(url: str) -> dict[str, Any] | None:
    with _CACHE_LOCK:
        cached = _IMAGE_CACHE.get(url)
        if cached and _now() - cached[0] < _CACHE_TTL:
            return cached[1]
    payload = _fetch_bytes(url)
    result = count_candidate_coronal_holes(payload) if payload else None
    with _CACHE_LOCK:
        _IMAGE_CACHE[url] = (_now(), result)
    return result


def _normalise_flare(
    *,
    peak: datetime,
    flare_class: str,
    start: Any = None,
    end: Any = None,
    region: Any = None,
    source: str,
) -> dict[str, Any] | None:
    klass = _class_text(flare_class)
    if klass is None:
        return None
    region_number = None
    try:
        if region not in (None, "", 0, "0"):
            region_number = int(region)
    except (TypeError, ValueError):
        region_number = None
    return {
        "time": peak,
        "start": _parse_time(start),
        "end": _parse_time(end),
        "flare_class": klass,
        "region": region_number,
        "source": source,
    }


def _goes_flares(start: datetime, end: datetime) -> list[dict[str, Any]]:
    text = _fetch_text(_GOES_FLARES)
    if not text:
        return []
    try:
        rows = json.loads(text)
    except ValueError:
        return []
    if not isinstance(rows, list):
        return []
    flares = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        peak = _parse_time(row.get("max_time") or row.get("begin_time"))
        if peak is None or peak < start or peak > end:
            continue
        item = _normalise_flare(
            peak=peak,
            flare_class=str(row.get("max_class") or ""),
            start=row.get("begin_time"),
            end=row.get("end_time"),
            region=row.get("region") or row.get("active_region"),
            source="NOAA GOES X-ray flare list",
        )
        if item:
            flares.append(item)
    return flares


def _edited_regions() -> list[dict[str, Any]]:
    text = _fetch_text(_EDITED_EVENTS)
    if not text:
        return []
    try:
        rows = json.loads(text)
    except ValueError:
        return []
    return rows if isinstance(rows, list) else []


def _apply_edited_regions(flares: list[dict[str, Any]], rows: list[dict[str, Any]]) -> None:
    regions: dict[tuple[str, str], set[int]] = {}
    for row in rows:
        if not isinstance(row, dict) or row.get("type") != "XRA":
            continue
        region = row.get("region")
        if not isinstance(region, int) or region <= 0:
            continue
        key = (
            str(row.get("max_datetime") or "")[:16],
            str(row.get("particulars1") or "").strip().upper(),
        )
        regions.setdefault(key, set()).add(region)
    for flare in flares:
        if flare.get("region"):
            continue
        stamp = flare["time"].strftime("%Y-%m-%dT%H:%M")
        matches = regions.get((stamp, flare["flare_class"]))
        if matches and len(matches) == 1:
            flare["region"] = next(iter(matches))


def _daily_report_flares(day: date, start: datetime, end: datetime) -> list[dict[str, Any]]:
    folder = f"{day:%Y/%m}"
    stamp = day.strftime("%Y%m%d")
    events = _fetch_text(f"{_NOAA_DAILY}/solar_event_reports/{folder}/{stamp}events.txt")
    if not events:
        return []
    summary = _fetch_text(f"{_NOAA_DAILY}/solar_region_summaries/{folder}/{stamp}SRS.txt")
    flares = []
    for row in _flare_regions(day, events, summary):
        peak = _parse_time(row.get("time"))
        if peak is None or peak < start or peak > end:
            continue
        item = _normalise_flare(
            peak=peak,
            flare_class=str(row.get("flare_class") or ""),
            start=row.get("start"),
            end=row.get("end"),
            region=row.get("region"),
            source="NOAA daily solar event report",
        )
        if item:
            flares.append(item)
    return flares


def _donki_flares(start: datetime, end: datetime) -> tuple[list[dict[str, Any]], bool]:
    import requests

    flares: list[dict[str, Any]] = []
    cursor = start.date()
    last = end.date()
    reached = False
    try:
        while cursor <= last:
            stop = min(cursor + timedelta(days=29), last)
            url = f"{_DONKI_FLR}?startDate={cursor.isoformat()}&endDate={stop.isoformat()}"
            response = requests.get(url, timeout=(5, 20), headers=_HEADERS)
            response.raise_for_status()
            payload = response.json()
            reached = True
            if isinstance(payload, list):
                for row in payload:
                    if not isinstance(row, dict):
                        continue
                    peak = _parse_time(row.get("peakTime") or row.get("beginTime"))
                    if peak is None or peak < start or peak > end:
                        continue
                    item = _normalise_flare(
                        peak=peak,
                        flare_class=str(row.get("classType") or ""),
                        start=row.get("beginTime"),
                        end=row.get("endTime"),
                        region=row.get("activeRegionNum"),
                        source="NASA DONKI flare catalogue",
                    )
                    if item:
                        flares.append(item)
            cursor = stop + timedelta(days=1)
    except Exception:
        return flares, reached
    return flares, reached


def _dedupe(flares: list[dict[str, Any]]) -> list[dict[str, Any]]:
    ordered = sorted(flares, key=lambda item: item["time"])
    kept: list[dict[str, Any]] = []
    for flare in ordered:
        duplicate = None
        for previous in kept:
            same_class = previous["flare_class"][:1] == flare["flare_class"][:1]
            close = abs((previous["time"] - flare["time"]).total_seconds()) <= 180
            if same_class and close:
                duplicate = previous
                break
        if duplicate is None:
            kept.append(flare)
            continue
        if duplicate.get("region") is None and flare.get("region") is not None:
            duplicate["region"] = flare["region"]
        if _class_strength(flare["flare_class"]) > _class_strength(duplicate["flare_class"]):
            duplicate["flare_class"] = flare["flare_class"]
    return kept


def _collect_flares(start: datetime, end: datetime, period: str) -> tuple[list[dict[str, Any]], str, bool]:
    span_days = max(1, (end.date() - start.date()).days + 1)
    flares: list[dict[str, Any]] = []
    sources: list[str] = []
    catalogue_reached = False

    if span_days <= 8:
        days = _days_between(start, end)
        with ThreadPoolExecutor(max_workers=6) as pool:
            futures = [pool.submit(_daily_report_flares, day, start, end) for day in days]
            for future in futures:
                rows = future.result()
                if rows:
                    catalogue_reached = True
                    flares.extend(rows)
        if flares:
            sources.append("NOAA daily solar event reports")
        goes = _goes_flares(start, end)
        if goes:
            catalogue_reached = True
            sources.append("NOAA GOES X-ray flare list")
            flares.extend(goes)
        elif _fetch_text(_GOES_FLARES):
            catalogue_reached = True
            sources.append("NOAA GOES X-ray flare list")
        if flares:
            _apply_edited_regions(flares, _edited_regions())
    else:
        donki, reached = _donki_flares(start, end)
        catalogue_reached = reached
        if reached:
            sources.append("NASA DONKI flare catalogue")
            flares.extend(donki)
        goes = _goes_flares(start, end)
        if goes or _fetch_text(_GOES_FLARES):
            catalogue_reached = True
            sources.append("NOAA GOES X-ray flare list")
            flares.extend(goes)
            _apply_edited_regions(flares, _edited_regions())

    source = " and ".join(dict.fromkeys(sources)) if sources else "flare catalogues unavailable"
    return _dedupe(flares), source, catalogue_reached


def _nearest_frame(frames: list[dict[str, Any]], when: datetime) -> dict[str, Any] | None:
    if not frames:
        return None
    return min(frames, key=lambda item: abs((item["time"] - when).total_seconds()))


def _half_counts(flares: list[dict[str, Any]], start: datetime, end: datetime) -> tuple[int, int]:
    midpoint = start + (end - start) / 2
    first = sum(1 for flare in flares if flare["time"] < midpoint)
    second = sum(1 for flare in flares if flare["time"] >= midpoint)
    return first, second


def _trend_sentence(first: int, second: int, noun: str) -> str:
    if first == 0 and second == 0:
        return f"No {noun} were recorded in either half of the period."
    if second > first:
        return (
            f"{noun[0].upper() + noun[1:]} were more frequent later in the period: "
            f"{first} in the first half and {second} in the second half."
        )
    if first > second:
        return (
            f"{noun[0].upper() + noun[1:]} were more frequent earlier in the period: "
            f"{first} in the first half and {second} in the second half."
        )
    return f"{noun[0].upper() + noun[1:]} were evenly split across the period, with {first} in each half."


def _hole_evolution(samples: list[dict[str, Any]]) -> list[str]:
    measured = [sample for sample in samples if sample.get("count") is not None]
    if not measured:
        return [
            "Candidate coronal-hole counts could not be measured for this period because the AIA 193 Å frames were unavailable or could not be read. No hole count is invented for those times."
        ]
    first = measured[0]
    last = measured[-1]
    counts = [int(sample["count"]) for sample in measured]
    lowest = min(measured, key=lambda sample: sample["count"])
    highest = max(measured, key=lambda sample: sample["count"])
    paragraphs = [
        (
            f"Candidate coronal holes were counted on {len(measured)} NASA SDO AIA 193 Å images across this period. "
            f"The first readable image, at {_fmt(first['time'])}, showed {first['count']} candidate "
            f"hole{'s' if first['count'] != 1 else ''}"
            + (
                f", with the largest dark patch on the {first['largest_place']}"
                if first.get("largest_place")
                else ""
            )
            + (
                f" and dark patches covering about {first['area_percent']:.1f}% of the disk"
                if first.get("area_percent") is not None
                else ""
            )
            + ". "
            f"The last readable image, at {_fmt(last['time'])}, showed {last['count']} candidate "
            f"hole{'s' if last['count'] != 1 else ''}"
            + (
                f", with the largest dark patch on the {last['largest_place']}"
                if last.get("largest_place")
                else ""
            )
            + (
                f" and dark patches covering about {last['area_percent']:.1f}% of the disk"
                if last.get("area_percent") is not None
                else ""
            )
            + "."
        )
    ]
    if last["count"] > first["count"]:
        change = f"The candidate-hole count rose from {first['count']} to {last['count']} during the period."
    elif last["count"] < first["count"]:
        change = f"The candidate-hole count fell from {first['count']} to {last['count']} during the period."
    else:
        change = f"The candidate-hole count was {first['count']} at both the start and the end of the sampled images."
    paragraphs.append(
        f"{change} The lowest sampled count was {lowest['count']} at {_fmt(lowest['time'])}. "
        f"The highest sampled count was {highest['count']} at {_fmt(highest['time'])}. "
        "These outlines are candidate coronal holes from dark AIA 193 Å patches. They are not confirmed NOAA coronal-hole numbers, and a change in count can also reflect a hole rotating onto or off the Earth-facing disk."
    )
    if len(measured) >= 3:
        sequence = ", ".join(
            f"{sample['count']} at {_fmt(sample['time'])}" for sample in measured
        )
        paragraphs.append(f"Sampled candidate-hole counts through the period were: {sequence}.")
    return paragraphs


def _flare_evolution(flares: list[dict[str, Any]], start: datetime, end: datetime, catalogue_ok: bool) -> list[str]:
    if not catalogue_ok:
        return [
            "The flare catalogues could not be read for this period, so flare evolution is unavailable. Missing flare records are not treated as a quiet Sun."
        ]
    if not flares:
        return [
            "No GOES X-ray flares were listed in the available catalogues for this period. That means no catalogued flare eruption was recorded in the window, not that solar images were unchecked."
        ]
    by_letter = {"C": 0, "M": 0, "X": 0, "B": 0, "A": 0}
    for flare in flares:
        letter = flare["flare_class"][:1]
        if letter in by_letter:
            by_letter[letter] += 1
    strongest = max(flares, key=lambda item: _class_strength(item["flare_class"]))
    noticeable = [flare for flare in flares if _is_noticeable(flare["flare_class"])]
    first, second = _half_counts(flares, start, end)
    paragraphs = [
        (
            f"The catalogues list {len(flares)} flare{'s' if len(flares) != 1 else ''} in this period: "
            f"{by_letter['X']} X-class, {by_letter['M']} M-class, {by_letter['C']} C-class"
            + (f", and {by_letter['B'] + by_letter['A']} weaker A- or B-class events" if by_letter["A"] or by_letter["B"] else "")
            + ". "
            f"The strongest was {strongest['flare_class']} at {_fmt(strongest['time'])}"
            + (f" from active region {strongest['region']}" if strongest.get("region") else "")
            + ". "
            f"{len(noticeable)} of these are treated as noticeable: M-class and X-class flares, and C-class flares of C5.0 or stronger. "
            "M and X flares are the ones most often associated with radio blackouts. A C-class flare is weaker and is named separately when it meets the C5.0 line."
        ),
        _trend_sentence(first, second, "catalogued flares"),
    ]
    if noticeable:
        sequence = "; ".join(
            f"{flare['flare_class']} at {_fmt(flare['time'])}"
            + (f" from region {flare['region']}" if flare.get("region") else "")
            for flare in sorted(noticeable, key=lambda item: item["time"])[:16]
        )
        paragraphs.append(f"Noticeable flares, in time order, were: {sequence}.")
        if len(noticeable) > 16:
            paragraphs.append(
                f"{len(noticeable) - 16} further noticeable flares occurred in this period and are included in the class counts."
            )
    else:
        weaker = max(flares, key=lambda item: _class_strength(item["flare_class"]))
        paragraphs.append(
            f"No M-class, X-class, or C5.0-or-stronger flare occurred. The strongest catalogued flare was {weaker['flare_class']} at {_fmt(weaker['time'])}."
        )
    return paragraphs


def _association_sentence(flare: dict[str, Any]) -> str:
    when = _fmt(flare["time"])
    region = f" from active region {flare['region']}" if flare.get("region") else ""
    count = flare.get("coronal_hole_count")
    if count is None:
        return (
            f"When the {flare['flare_class']} flare erupted at {when}{region}, the number of candidate coronal holes "
            "could not be measured from a nearby AIA 193 Å image. The count is left unavailable."
        )
    observed = flare.get("coronal_hole_time")
    gap = flare.get("coronal_hole_gap_minutes")
    hole_word = "hole" if count == 1 else "holes"
    gap_text = ""
    if isinstance(gap, (int, float)):
        gap_value = int(round(gap))
        unit = "minute" if gap_value == 1 else "minutes"
        gap_text = f", {gap_value} {unit} from the flare peak"
    place = ""
    if flare.get("largest_place"):
        place = f" The largest dark patch on that image was on the {flare['largest_place']}."
    return (
        f"When the {flare['flare_class']} flare erupted at {when}{region}, "
        f"{count} candidate coronal {hole_word} "
        f"{'was' if count == 1 else 'were'} present on the Earth-facing disk. "
        f"That count comes from the nearest AIA 193 Å image, taken at {observed}{gap_text}.{place}"
    )


def build_report_solar_events(
    start: datetime,
    end: datetime,
    period: str,
) -> dict[str, Any]:
    """Build flare and coronal-hole findings for one report window."""
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    start = start.astimezone(timezone.utc)
    end = end.astimezone(timezone.utc)

    flares, flare_source, catalogue_ok = _collect_flares(start, end, period)
    sample_target = _EVOLUTION_SAMPLES.get(period, 8)
    budget = _ANALYSIS_BUDGET.get(period, 16)
    detail_limit = _DETAIL_LIMIT.get(period, 12)

    span_days = max(1, (end.date() - start.date()).days + 1)
    days = _days_between(start, end)
    if span_days > 32:
        days = _even_pick(days, min(len(days), sample_target + 4))

    frames: list[dict[str, Any]] = []
    frames_by_day: dict[date, list[dict[str, Any]]] = {}
    list_days = list(days)
    noticeable = [flare for flare in flares if _is_noticeable(flare["flare_class"])]
    detail_pool = noticeable or sorted(flares, key=lambda item: _class_strength(item["flare_class"]), reverse=True)[:detail_limit]
    detail_pool = sorted(detail_pool, key=lambda item: _class_strength(item["flare_class"]), reverse=True)[:detail_limit]
    for flare in detail_pool:
        flare_day = flare["time"].date()
        if flare_day not in list_days:
            list_days.append(flare_day)
        previous = flare_day - timedelta(days=1)
        following = flare_day + timedelta(days=1)
        if previous not in list_days:
            list_days.append(previous)
        if following not in list_days and following <= end.date() + timedelta(days=1):
            list_days.append(following)

    with ThreadPoolExecutor(max_workers=6) as pool:
        loaded = {day: pool.submit(_frames_for_day, day) for day in list_days}
        for day, future in loaded.items():
            day_frames = future.result()
            frames_by_day[day] = day_frames
            frames.extend(
                frame for frame in day_frames if start - timedelta(hours=6) <= frame["time"] <= end + timedelta(hours=1)
            )
    frames.sort(key=lambda item: item["time"])
    window_frames = [frame for frame in frames if start <= frame["time"] <= end]
    evolution_frames = _even_pick(window_frames or frames, sample_target)

    analysed: dict[str, dict[str, Any] | None] = {}
    remaining = budget

    def analyse(frame: dict[str, Any]) -> dict[str, Any] | None:
        nonlocal remaining
        url = frame["url"]
        if url in analysed:
            return analysed[url]
        if remaining <= 0:
            return None
        remaining -= 1
        analysed[url] = _analyse_frame(url)
        return analysed[url]

    # Analyse evolution frames in parallel batches, still respecting the budget.
    to_analyse = evolution_frames[:budget]
    if to_analyse:
        with ThreadPoolExecutor(max_workers=4) as pool:
            futures = {pool.submit(_analyse_frame, frame["url"]): frame for frame in to_analyse}
            for future in as_completed(futures):
                frame = futures[future]
                analysed[frame["url"]] = future.result()
        remaining = max(0, budget - len(to_analyse))

    hole_samples = []
    for frame in evolution_frames:
        result = analysed.get(frame["url"])
        hole_samples.append(
            {
                "time": frame["time"],
                "count": None if result is None else result["count"],
                "area_percent": None if result is None else result["area_percent"],
                "largest_place": None if result is None else result.get("largest_place"),
                "url": frame["url"],
            }
        )

    detailed = sorted(detail_pool, key=lambda item: item["time"])
    flare_rows = []
    for flare in flares:
        row = {
            "time": flare["time"].isoformat(),
            "flare_class": flare["flare_class"],
            "region": flare.get("region"),
            "noticeable": _is_noticeable(flare["flare_class"]),
            "coronal_hole_count": None,
            "coronal_hole_time": None,
            "coronal_hole_gap_minutes": None,
            "largest_place": None,
            "source": flare.get("source"),
            "detailed": False,
        }
        flare_rows.append(row)

    association_rows = []
    for flare in detailed:
        day_frames = list(frames_by_day.get(flare["time"].date(), []))
        day_frames.extend(frames_by_day.get(flare["time"].date() - timedelta(days=1), []))
        day_frames.extend(frames_by_day.get(flare["time"].date() + timedelta(days=1), []))
        nearest = _nearest_frame(day_frames, flare["time"])
        result = None
        gap_minutes = None
        observed = None
        if nearest is not None:
            gap_minutes = abs((nearest["time"] - flare["time"]).total_seconds()) / 60.0
            if gap_minutes <= 6 * 60:
                result = analyse(nearest)
                observed = nearest["time"]
            else:
                nearest = None
        match = next(
            (
                row
                for row in flare_rows
                if row["time"] == flare["time"].isoformat() and row["flare_class"] == flare["flare_class"]
            ),
            None,
        )
        payload = {
            "time": flare["time"],
            "flare_class": flare["flare_class"],
            "region": flare.get("region"),
            "coronal_hole_count": None if result is None else result["count"],
            "coronal_hole_time": None if observed is None or result is None else _fmt(observed),
            "coronal_hole_gap_minutes": None if gap_minutes is None or result is None else round(gap_minutes, 1),
            "largest_place": None if result is None else result.get("largest_place"),
        }
        association_rows.append(payload)
        if match is not None:
            match["detailed"] = True
            match["coronal_hole_count"] = payload["coronal_hole_count"]
            match["coronal_hole_time"] = None if observed is None or result is None else observed.isoformat()
            match["coronal_hole_gap_minutes"] = payload["coronal_hole_gap_minutes"]
            match["largest_place"] = payload["largest_place"]

    paragraphs = [
        (
            f"This section covers flares and coronal holes from {_fmt(start)} to {_fmt(end)}. "
            f"Flare times and classes come from {flare_source}. "
            "Coronal-hole numbers are candidate counts from NASA SDO AIA 193 Å images of the Earth-facing disk."
        )
    ]
    paragraphs.extend(_flare_evolution(flares, start, end, catalogue_ok))
    paragraphs.extend(_hole_evolution(hole_samples))
    if association_rows:
        paragraphs.append(
            "The number below is the candidate coronal-hole count on the disk when each reported flare erupted. "
            "A coronal hole does not itself produce the flare. Flares usually erupt from active regions. "
            "The hole count records what the solar disk looked like at the nearest available image."
        )
        for payload in association_rows:
            paragraphs.append(_association_sentence(payload))
        if len(noticeable) > len(association_rows):
            paragraphs.append(
                f"{len(noticeable) - len(association_rows)} further noticeable flares are included in the period totals. "
                "Their eruption-time hole counts were not measured individually in this report sample."
            )
    elif catalogue_ok and flares:
        paragraphs.append(
            "No flare in this period was selected for an eruption-time coronal-hole count."
        )
    elif catalogue_ok:
        latest = next((sample for sample in reversed(hole_samples) if sample.get("count") is not None), None)
        if latest is not None:
            paragraphs.append(
                f"No flare eruption is listed for this period, so there is no flare-time hole count. "
                f"The latest readable AIA 193 Å image in the period, at {_fmt(latest['time'])}, showed {latest['count']} candidate coronal holes."
            )
        else:
            paragraphs.append(
                "No flare eruption is listed for this period, and no AIA 193 Å image could be counted, so a flare-time coronal-hole number is unavailable."
            )

    return {
        "flare_source": flare_source,
        "hole_source": "NASA SDO AIA 193 Å candidate coronal-hole detection",
        "noticeable_flare_count": len(noticeable),
        "flare_count": len(flares),
        "flares": [
            {
                **row,
                "time": row["time"],
            }
            for row in flare_rows
            if row["noticeable"] or row["detailed"] or len(flare_rows) <= 20
        ][:40],
        "hole_samples": [
            {
                "time": sample["time"].isoformat(),
                "count": sample["count"],
                "area_percent": sample["area_percent"],
                "largest_place": sample["largest_place"],
            }
            for sample in hole_samples
        ],
        "paragraphs": paragraphs,
    }


def solar_events_section(payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": "solar_events",
        "title": "Flares and coronal holes in this period",
        "paragraphs": list(payload.get("paragraphs") or []),
    }


def unavailable_solar_events(start: datetime, end: datetime) -> dict[str, Any]:
    return {
        "flare_source": "unavailable",
        "hole_source": "NASA SDO AIA 193 Å candidate coronal-hole detection",
        "noticeable_flare_count": 0,
        "flare_count": 0,
        "flares": [],
        "hole_samples": [],
        "paragraphs": [
            (
                f"Flares and coronal holes from {_fmt(start)} to {_fmt(end)} could not be assembled. "
                "Catalogue or image retrieval failed, so no flare count or coronal-hole count is invented for this period."
            )
        ],
    }
