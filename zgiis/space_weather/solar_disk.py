"""Visible solar disk from SDO, with NOAA active-region numbers.

The continuum image is the NASA SDO/HMI quick-look. Region numbers, the
active-region count, and the sunspot number come from the NOAA SWPC Solar
Region Summary. A region whose central-meridian distance is 90° or more is
on the far side and is not counted or drawn.
"""

from __future__ import annotations

import json
import math
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from typing import Any

SRS_URL = "https://services.swpc.noaa.gov/text/srs.txt"
REGIONS_URL = "https://services.swpc.noaa.gov/json/solar_regions.json"
# Synodic rotation used to carry a start-of-day region forward to the image time.
SOLAR_ROTATION_DEG_PER_DAY = 13.2
_MONTHS = {
    name: index
    for index, name in enumerate(
        ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"),
        1,
    )
}
_ISSUED_DAY = re.compile(r"(\d{4})\s+([A-Za-z]{3})\s+(\d{1,2})")
BROWSE_ROOT = "https://sdo.gsfc.nasa.gov/assets/img/browse"
# Fallback only. The stable "latest" name lags the browse frames and browsers cache it.
DISK_IMAGE_URL = "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_HMIIF.jpg"
_FRAME = re.compile(r"(\d{8})_(\d{6})_1024_HMIIF\.jpg")
# Measured on the 1024×1024 SDO/HMI quick-look continuum: the orange disk
# runs from about x=32 to x=990 and y=33 to y=990.
_IMAGE_PX = 1024.0
_CENTER_PX = 511.5
_RADIUS_PX = 479.0
# Short enough that a new 15-minute SDO frame is picked up on the next refresh.
_CACHE_S = 2 * 60

_REGION = re.compile(
    r"^(?P<number>\d{4})\s+"
    r"(?P<ns>[NS])(?P<lat>\d{2})(?P<ew>[EW])(?P<cmd>\d{2})\s+"
    r"(?P<lo>\d+)\s+(?P<area>\d+)\s+(?P<zurich>\S+)\s+"
    r"(?P<extent>\d+)\s+(?P<spots>\d+)\s+(?P<mag>\S+)"
)
_PLAGE = re.compile(
    r"^(?P<number>\d{4})\s+"
    r"(?P<ns>[NS])(?P<lat>\d{2})(?P<ew>[EW])(?P<cmd>\d{2})"
    r"(?:\s+(?P<lo>\d+))?"
)
_PRODUCTS = (
    ("aia193", "0193", "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg", "AIA 193 Å"),
    ("continuum", "HMIIF", DISK_IMAGE_URL, "HMI continuum"),
    ("magnetogram", "HMIB", "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_HMIB.jpg", "HMI magnetogram"),
    ("aia171", "0171", "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0171.jpg", "AIA 171 Å"),
    ("aia304", "0304", "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0304.jpg", "AIA 304 Å"),
    ("aia131", "0131", "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0131.jpg", "AIA 131 Å"),
)
_ISSUED = re.compile(r":Issued:\s*(.+)", re.IGNORECASE)

_LOCK = threading.Lock()
_CACHE: dict[str, Any] = {"ts": 0.0, "payload": None}
_REGION_CACHE: dict[str, Any] = {"ts": 0.0, "payload": None}
_OBS_CACHE: dict[str, Any] = {"ts": 0.0, "rows": None}
_AIA_ARCHIVE_FRAME = re.compile(r"(\d{8})_(\d{6})_(512_0131|1024_0193)\.jpg")
_NOAA_DAILY = "https://www.ngdc.noaa.gov/stp/space-weather/swpc-products/daily_reports"
_NOAA_GOES_FLARES = "https://services.swpc.noaa.gov/json/goes/primary/xray-flares-7-day.json"
_NOAA_EDITED_EVENTS = "https://services.swpc.noaa.gov/json/edited_events.json"
_XRA_REGION = re.compile(
    r"^\d{4}[ \t]+(\+?\s*\d{4})[ \t]+(\d{4})[ \t]+(\+?\s*\d{4})[ \t]+[^\r\n]*?\bXRA\s+\S+\s+([CMX]\d+(?:\.\d+)?)\s+\S+(?:[ \t]+(\d{4}))?[ \t]*\r?$",
    re.MULTILINE,
)


def _archive_text(url: str) -> str:
    import requests

    try:
        response = requests.get(url, timeout=(4, 10))
        response.raise_for_status()
        return response.text
    except requests.RequestException:
        return ""


def _aia_archive_frames(day: date, listing: str) -> dict[str, list[dict[str, str]]]:
    folder = f"{BROWSE_ROOT}/{day:%Y/%m/%d}"
    frames: dict[str, list[dict[str, str]]] = {"512_0131": [], "1024_0193": []}
    for stamp, clock, product in sorted(set(_AIA_ARCHIVE_FRAME.findall(listing))):
        if stamp != day.strftime("%Y%m%d"):
            continue
        try:
            time_utc = datetime.strptime(stamp + clock, "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        frames[product].append({"time": time_utc.isoformat(), "url": f"{folder}/{stamp}_{clock}_{product}.jpg"})
    return frames


def _flare_regions(day: date, event_report: str, region_summary: str) -> list[dict[str, Any]]:
    regions = {row["number"]: row for row in parse_solar_region_summary(region_summary)["regions"]}
    matches = set(_XRA_REGION.findall(event_report))
    flares = []
    for start_text, hhmm, end_text, flare_class, region_text in sorted(matches):
        try:
            peak = datetime.strptime(f"{day:%Y%m%d}{hhmm}", "%Y%m%d%H%M").replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        def event_time(text: str) -> datetime | None:
            try:
                return peak.replace(hour=int(text[-4:-2]), minute=int(text[-2:]))
            except ValueError:
                return None

        start, end = event_time(start_text), event_time(end_text)
        if start and start > peak:
            start -= timedelta(days=1)
        if end and end < peak:
            end += timedelta(days=1)
        number = int(region_text) or None if region_text else None
        region = regions.get(number)
        position = _project_region_at_peak(region, peak) if region else None
        flares.append({
            "time": peak.isoformat(),
            "start": start.isoformat() if start else None,
            "end": end.isoformat() if end else None,
            "flare_class": flare_class,
            "region": number,
            "x": position[0] if position else None,
            "y": position[1] if position else None,
        })
    return flares


def _project_region_at_peak(region: dict[str, Any], peak: datetime) -> tuple[float, float] | None:
    """Project an SRS region onto the disk at a flare peak time."""
    hours = peak.hour + peak.minute / 60 + peak.second / 3600
    longitude = float(region["central_meridian_deg"]) + hours * (13.2 / 24)
    if abs(longitude) > 100:
        return None
    placed = _place(float(region["latitude_deg"]), longitude)
    if placed is None:
        placed = _draw_near_limb(float(region["latitude_deg"]), longitude)
    if placed is None:
        return None
    return placed[0], placed[1]


def _project_flare_disk_positions(
    flares: list[dict[str, Any]],
    regions: list[dict[str, Any]],
) -> None:
    """Fill missing flare x/y from NOAA region summaries when AR is known."""
    by_number = {int(row["number"]): row for row in regions if row.get("number") is not None}
    for flare in flares:
        if flare.get("x") is not None and flare.get("y") is not None:
            continue
        number = flare.get("region")
        region = by_number.get(int(number)) if isinstance(number, int) or (isinstance(number, str) and number.isdigit()) else None
        if region is None:
            continue
        try:
            peak = datetime.fromisoformat(str(flare["time"]).replace("Z", "+00:00"))
        except ValueError:
            continue
        if peak.tzinfo is None:
            peak = peak.replace(tzinfo=timezone.utc)
        position = _project_region_at_peak(region, peak)
        if position is None:
            continue
        flare["x"], flare["y"] = position


def _recent_goes_flare_times(day: date, payload: str) -> list[dict[str, Any]]:
    """Recover recent GOES event times while the edited archive is unavailable."""
    try:
        rows = json.loads(payload)
    except ValueError:
        return []
    if not isinstance(rows, list):
        return []
    flares = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        peak = row.get("max_time")
        flare_class = str(row.get("max_class") or "").strip().upper()
        if not isinstance(peak, str) or peak[:10] != day.isoformat() or not re.fullmatch(r"[CMX]\d+(?:\.\d+)?", flare_class):
            continue
        flares.append({
            "time": peak, "start": row.get("begin_time"), "end": row.get("end_time"),
            "flare_class": flare_class, "region": None, "x": None, "y": None,
        })
    return flares


def _add_live_edited_regions(flares: list[dict[str, Any]], payload: str) -> None:
    """Join live edited X-ray events on UTC peak minute and flare class."""
    try:
        rows = json.loads(payload)
    except ValueError:
        return
    if not isinstance(rows, list):
        return
    regions: dict[tuple[str, str], set[int]] = {}
    for row in rows:
        if not isinstance(row, dict) or row.get("type") != "XRA":
            continue
        region = row.get("region")
        if not isinstance(region, int) or region <= 0:
            continue
        key = (str(row.get("max_datetime") or "")[:16], str(row.get("particulars1") or "").strip().upper())
        regions.setdefault(key, set()).add(region)
    for flare in flares:
        matches = regions.get((flare["time"][:16], flare["flare_class"]))
        if matches and len(matches) == 1:
            flare["region"] = next(iter(matches))


@lru_cache(maxsize=32)
def _load_solar_archive(day: date, cache_slot: int) -> dict[str, Any]:
    folder = f"{day:%Y/%m}"
    stamp = day.strftime("%Y%m%d")
    recent = 0 <= (datetime.now(timezone.utc).date() - day).days <= 7
    with ThreadPoolExecutor(max_workers=5) as pool:
        listing = pool.submit(_archive_text, f"{BROWSE_ROOT}/{day:%Y/%m/%d}/")
        events = pool.submit(_archive_text, f"{_NOAA_DAILY}/solar_event_reports/{folder}/{stamp}events.txt")
        regions = pool.submit(_archive_text, f"{_NOAA_DAILY}/solar_region_summaries/{folder}/{stamp}SRS.txt")
        report = events.result()
        goes = pool.submit(_archive_text, _NOAA_GOES_FLARES) if recent and not report else None
        edited = pool.submit(_archive_text, _NOAA_EDITED_EVENTS) if recent and not report else None
        frames = _aia_archive_frames(day, listing.result())
        summary = regions.result()
        parsed = parse_solar_region_summary(summary)
        flares = _flare_regions(day, report, summary)
        if not report and recent and goes is not None and edited is not None:
            flares = _recent_goes_flare_times(day, goes.result())
            _add_live_edited_regions(flares, edited.result())
        region_rows = parsed["regions"] + parsed["plages"]
        _project_flare_disk_positions(flares, region_rows)
        payload = {
            "frames": frames["512_0131"],
            "frames_193": frames["1024_0193"],
            "regions": [
                {key: row[key] for key in ("number", "latitude_deg", "central_meridian_deg")}
                for row in region_rows
            ],
            "flare_regions": flares,
            "edited_report_available": bool(report),
        }
        if not report:
            raise _IncompleteSolarArchive(payload)
        return payload


class _IncompleteSolarArchive(Exception):
    def __init__(self, payload: dict[str, Any]):
        self.payload = payload


def solar_archive_day(day: date) -> dict[str, Any]:
    try:
        return _load_solar_archive(day, int(time.time() // 300))
    except _IncompleteSolarArchive as incomplete:
        return incomplete.payload


def build_solar_disk(*, force_refresh: bool = False, include_image: bool = True) -> dict[str, Any]:
    now = time.monotonic()
    cache = _CACHE if include_image else _REGION_CACHE
    with _LOCK:
        cached = cache["payload"]
        if cached and not force_refresh and (now - float(cache["ts"])) < _CACHE_S:
            return cached
    payload = _load(include_image=include_image)
    if payload.get("image_time") or (not include_image and payload["mode"] == "live"):
        with _LOCK:
            cache["ts"] = time.monotonic()
            cache["payload"] = payload
    return payload


def parse_solar_region_summary(text: str) -> dict[str, Any]:
    """Parse the spotted-region table from an SWPC SRS bulletin."""
    issued = None
    found = _ISSUED.search(text or "")
    if found:
        issued = found.group(1).strip()
    regions: list[dict[str, Any]] = []
    plages: list[dict[str, Any]] = []
    section = ""
    for raw in (text or "").splitlines():
        line = raw.strip()
        if line.startswith("IA."):
            section = "plage"
            continue
        if line.startswith("II."):
            section = ""
            continue
        if line.startswith("I."):
            section = "spot"
            continue
        if section == "spot":
            match = _REGION.match(line)
            if match:
                regions.append(_region_row(match, kind="spot"))
        elif section == "plage":
            match = _PLAGE.match(line)
            if match:
                plages.append(_region_row(match, kind="plage"))
    visible = [row for row in regions if row["on_disk"]]
    spots = sum(int(row["spot_count"]) for row in visible)
    groups = len(visible)
    return {
        "issued": issued,
        "regions": regions,
        "plages": plages,
        "active_region_count": groups,
        "visible_spot_count": spots,
        "sunspot_number": 10 * groups + spots,
    }


def summary_valid_at(issued: str | None, when: datetime) -> datetime:
    """SRS locations are valid at 00:00 UTC on the issue date."""
    match = _ISSUED_DAY.search(issued or "")
    if match:
        month = _MONTHS.get(match.group(2)[:3].title())
        if month:
            return datetime(int(match.group(1)), month, int(match.group(3)), tzinfo=timezone.utc)
    current = when.astimezone(timezone.utc)
    return current.replace(hour=0, minute=0, second=0, microsecond=0)


def fetch_region_observations() -> list[dict[str, Any]]:
    """Later NOAA region positions for the current observing day."""
    now = time.monotonic()
    with _LOCK:
        cached = _OBS_CACHE["rows"]
        if cached is not None and now - float(_OBS_CACHE["ts"]) < _CACHE_S:
            return list(cached)
    rows: list[dict[str, Any]] = []
    try:
        import requests

        response = requests.get(REGIONS_URL, timeout=(4.0, 12.0))
        response.raise_for_status()
        payload = response.json()
        if isinstance(payload, list):
            rows = [row for row in payload if isinstance(row, dict)]
    except Exception:
        rows = []
    with _LOCK:
        _OBS_CACHE["ts"] = time.monotonic()
        _OBS_CACHE["rows"] = rows
    return list(rows)


def _observation_position(row: dict[str, Any]) -> tuple[float, float] | None:
    location = str(row.get("location") or "")
    if "*" in location:
        return None
    try:
        lat = float(row["latitude"])
        lon = float(row["longitude"])
    except (KeyError, TypeError, ValueError):
        return None
    if not math.isfinite(lat) or not math.isfinite(lon):
        return None
    # The JSON longitude is negative west of the central meridian.
    return lat, -lon


def _location_text(lat: float, cmd: float) -> str:
    ns = "S" if lat < 0 else "N"
    ew = "W" if cmd >= 0 else "E"
    return f"{ns}{abs(lat):02.0f}{ew}{abs(cmd):02.0f}"


def _reposition_region(row: dict[str, Any], lat: float, cmd: float) -> dict[str, Any]:
    placed = _place(lat, cmd)
    drawn = placed if placed is not None else _draw_near_limb(lat, cmd)
    updated = dict(row)
    updated["location"] = _location_text(lat, cmd)
    updated["latitude_deg"] = lat
    updated["central_meridian_deg"] = cmd
    updated["on_disk"] = placed is not None
    updated["x"] = None if placed is None else placed[0]
    updated["y"] = None if placed is None else placed[1]
    updated["label_x"] = None if placed is None else placed[2]
    updated["label_y"] = None if placed is None else placed[3]
    updated["draw_x"] = None if drawn is None else drawn[0]
    updated["draw_y"] = None if drawn is None else drawn[1]
    updated["draw_label_x"] = None if drawn is None else drawn[2]
    updated["draw_label_y"] = None if drawn is None else drawn[3]
    return updated


def _observations_for_day(rows: list[dict[str, Any]], day: date) -> dict[int, dict[str, Any]]:
    chosen: dict[int, dict[str, Any]] = {}
    stamp = day.isoformat()
    for row in rows:
        if str(row.get("observed_date") or "") != stamp:
            continue
        try:
            number = int(row["region"])
        except (KeyError, TypeError, ValueError):
            continue
        chosen[number] = row
    return chosen


def update_region_positions(
    parsed: dict[str, Any],
    observations: list[dict[str, Any]] | None,
    when: datetime,
) -> dict[str, Any]:
    """Check the start-of-day regions and move them to the annotation time.

    A later NOAA observation for the same UTC day replaces the 00:00 location,
    including a region that was numbered after the morning summary. Positions
    are then carried forward by solar rotation to ``when``.
    """
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    when = when.astimezone(timezone.utc)
    valid_at = summary_valid_at(parsed.get("issued"), when)
    later = _observations_for_day(observations or [], when.date())
    rate = SOLAR_ROTATION_DEG_PER_DAY / 24.0
    seen: set[int] = set()

    def advance(cmd: float, start: datetime) -> float:
        hours = (when - start).total_seconds() / 3600.0
        return cmd + hours * rate

    def updated_row(row: dict[str, Any]) -> dict[str, Any] | None:
        number = int(row["number"])
        seen.add(number)
        observed = later.get(number)
        position = _observation_position(observed) if observed is not None else None
        if observed is not None and (
            observed.get("status") == "d" or "*" in str(observed.get("location") or "")
        ):
            return None
        if position is not None:
            lat, cmd = position
            start_cmd = float(row.get("central_meridian_deg") or 0)
            elapsed = (cmd - start_cmd) / rate if rate else 0.0
            observed_at = valid_at + timedelta(hours=max(0.0, elapsed))
            if observed_at > when:
                observed_at = when
            cmd = advance(cmd, observed_at)
        else:
            lat = float(row["latitude_deg"])
            cmd = advance(float(row["central_meridian_deg"]), valid_at)
        return _reposition_region(row, lat, cmd)

    result = dict(parsed)
    for key in ("regions", "plages"):
        result[key] = [
            moved
            for row in (parsed.get(key) or [])
            if (moved := updated_row(row)) is not None
        ]

    for number, observed in later.items():
        if number in seen or observed.get("status") == "d":
            continue
        position = _observation_position(observed)
        if position is None:
            continue
        lat, cmd = position
        spots = observed.get("number_spots")
        kind = "spot" if spots is not None else "plage"
        row = {
            "number": number,
            "kind": kind,
            "location": _location_text(lat, cmd),
            "latitude_deg": lat,
            "central_meridian_deg": cmd,
            "area_millionths": observed.get("area") if kind == "spot" else None,
            "spot_count": spots if kind == "spot" else None,
            "magnetic_class": observed.get("mag_class") if kind == "spot" else None,
        }
        placed = _reposition_region(row, lat, cmd)
        result["regions" if kind == "spot" else "plages"].append(placed)

    visible = [row for row in result.get("regions") or [] if row.get("on_disk")]
    spots = sum(int(row["spot_count"] or 0) for row in visible)
    result["active_region_count"] = len(visible)
    result["visible_spot_count"] = spots
    result["sunspot_number"] = 10 * len(visible) + spots
    return result


def annotation_time(image_time: str | None = None) -> datetime:
    if image_time:
        try:
            return datetime.strptime(image_time, "%Y-%m-%d %H:%M UTC").replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return datetime.now(timezone.utc)


def _region_row(match: re.Match[str], *, kind: str) -> dict[str, Any]:
    lat = float(match.group("lat"))
    if match.group("ns") == "S":
        lat = -lat
    cmd = float(match.group("cmd"))
    if match.group("ew") == "E":
        cmd = -cmd
    placed = _place(lat, cmd)
    drawn = placed if placed is not None else _draw_near_limb(lat, cmd)
    spots = int(match.group("spots")) if kind == "spot" else None
    area = int(match.group("area")) if kind == "spot" else None
    magnetic = match.group("mag") if kind == "spot" else None
    return {
        "number": int(match.group("number")),
        "kind": kind,
        "location": f"{match.group('ns')}{match.group('lat')}{match.group('ew')}{match.group('cmd')}",
        "latitude_deg": lat,
        "central_meridian_deg": cmd,
        "area_millionths": area,
        "spot_count": spots,
        "magnetic_class": magnetic,
        "on_disk": placed is not None,
        "x": None if placed is None else placed[0],
        "y": None if placed is None else placed[1],
        "label_x": None if placed is None else placed[2],
        "label_y": None if placed is None else placed[3],
        "draw_x": None if drawn is None else drawn[0],
        "draw_y": None if drawn is None else drawn[1],
        "draw_label_x": None if drawn is None else drawn[2],
        "draw_label_y": None if drawn is None else drawn[3],
    }


def _draw_near_limb(lat_deg: float, cmd_deg: float) -> tuple[float, float, float, float] | None:
    """Keep a region whose center is just past the limb on the disk edge."""
    if abs(cmd_deg) > 100 or abs(lat_deg) > 90:
        return None
    clamped = math.copysign(min(abs(cmd_deg), 89.0), cmd_deg)
    return _place(lat_deg, clamped)


def _place(lat_deg: float, cmd_deg: float) -> tuple[float, float, float, float] | None:
    """Image fractions for a region. East is left and north is up."""
    lat = math.radians(lat_deg)
    cmd = math.radians(cmd_deg)
    # cos(latitude) × cos(central-meridian distance) is positive only on the
    # Earth-facing hemisphere. Past 90° the sine folds back onto the disk.
    if math.cos(lat) * math.cos(cmd) <= 0:
        return None
    east_west = math.cos(lat) * math.sin(cmd)
    north = math.sin(lat)
    center = _CENTER_PX / _IMAGE_PX
    radius = _RADIUS_PX / _IMAGE_PX
    x = center + east_west * radius
    y = center - north * radius
    reach = math.hypot(east_west, north)
    if reach > 0.62:
        push = min(1.16 / max(reach, 0.05), 1.35)
        label_x = center + east_west * radius * push
        label_y = center - north * radius * push
    else:
        label_x = x
        label_y = y - 0.045
    return (
        round(x, 4),
        round(y, 4),
        round(min(0.97, max(0.03, label_x)), 4),
        round(min(0.97, max(0.03, label_y)), 4),
    )


def newest_product_frame(listing: str, suffix: str) -> tuple[str, str] | None:
    """Newest 1024 frame of one SDO product in a browse-day listing."""
    found = re.findall(rf"(\d{{8}})_(\d{{6}})_1024_{suffix}\.jpg", listing or "")
    if not found:
        return None
    day, clock = max(found)
    name = f"{day}_{clock}_1024_{suffix}.jpg"
    label = f"{day[:4]}-{day[4:6]}-{day[6:8]} {clock[:2]}:{clock[2:4]} UTC"
    return name, label


def stable_monitor_frames() -> list[dict[str, Any]]:
    """Current SDO quick-looks. These URLs are the files NASA keeps up to date."""
    frames: list[dict[str, Any]] = []
    for key, _suffix, fallback, title in _PRODUCTS:
        frames.append(
            {
                "key": key,
                "title": title,
                "url": fallback,
                "fallback_url": fallback,
                "image_time": None,
                "credit": "SDO",
            }
        )
    return frames


def latest_labeled_frames(get_text) -> list[dict[str, Any]]:
    """Newest AIA 193, HMI continuum, and HMI magnetogram from the SDO browse day."""
    now = datetime.now(timezone.utc)
    listing = ""
    for day in (now, now - timedelta(days=1)):
        url = f"{BROWSE_ROOT}/{day.strftime('%Y/%m/%d')}/"
        try:
            text = get_text(url) or ""
        except Exception:
            text = ""
        if "1024_0193" in text or "1024_HMIIF" in text:
            listing = text
            break
    frames: list[dict[str, Any]] = []
    for key, suffix, fallback, title in _PRODUCTS:
        found = newest_product_frame(listing, suffix)
        if found:
            name, label = found
            day = name[:8]
            url = f"{BROWSE_ROOT}/{day[:4]}/{day[4:6]}/{day[6:8]}/{name}"
            frames.append(
                {
                    "key": key,
                    "title": title,
                    "url": url,
                    "fallback_url": fallback,
                    "image_time": label,
                    "credit": "SDO",
                }
            )
        else:
            frames.append(
                {
                    "key": key,
                    "title": title,
                    "url": fallback,
                    "fallback_url": fallback,
                    "image_time": None,
                    "credit": "SDO",
                }
            )
    return frames


def newest_continuum_frame(listing: str) -> tuple[str, str] | None:
    """Newest 1024 continuum name in an SDO browse listing, plus its UTC label."""
    found = _FRAME.findall(listing or "")
    if not found:
        return None
    day, clock = max(found)
    name = f"{day}_{clock}_1024_HMIIF.jpg"
    label = f"{day[:4]}-{day[4:6]}-{day[6:8]} {clock[:2]}:{clock[2:4]} UTC"
    return name, label


def _frame_url(moment: datetime) -> str:
    stamp = moment.strftime("%Y%m%d_%H%M")
    return f"{BROWSE_ROOT}/{moment.strftime('%Y/%m/%d')}/{stamp}00_1024_HMIIF.jpg"


def _latest_image(head) -> tuple[str, str | None]:
    """Newest published 15-minute continuum. The stable latest file lags this.

    A slow reply is not treated as a missing frame. Those slots are retried
    before an older image is accepted.
    """
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    start = now.replace(minute=(now.minute // 15) * 15)
    slots = [start - timedelta(minutes=15 * step) for step in range(8)]

    def probe(moment: datetime) -> tuple[datetime, str, int]:
        url = _frame_url(moment)
        try:
            response = head(url)
            return moment, url, int(getattr(response, "status_code", 0) or 0)
        except Exception:
            return moment, url, 0

    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=len(slots)) as pool:
        results = list(pool.map(probe, slots))
    found = [row for row in results if row[2] == 200]
    best = max(found, key=lambda row: row[0]) if found else None
    pending = [row for row in results if row[2] == 0 and (best is None or row[0] > best[0])]
    for moment, url, _status in sorted(pending, key=lambda row: row[0], reverse=True):
        _moment, retried, code = probe(moment)
        if code == 200:
            return retried, moment.strftime("%Y-%m-%d %H:%M UTC")
    if best:
        return best[1], best[0].strftime("%Y-%m-%d %H:%M UTC")
    return DISK_IMAGE_URL, None


def _load(*, include_image: bool = True) -> dict[str, Any]:
    empty = {
        "mode": "unavailable",
        "image_url": DISK_IMAGE_URL,
        "image_time": None,
        "issued": None,
        "active_region_count": None,
        "sunspot_number": None,
        "regions": [],
        "source": "NOAA SWPC Solar Region Summary and SDO/HMI continuum",
        "updated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "error": None,
    }
    try:
        import requests
    except ImportError:
        empty["error"] = "The solar-disk reader is unavailable."
        return empty
    try:
        response = requests.get(SRS_URL, timeout=(4.0, 12.0))
        response.raise_for_status()
        parsed = parse_solar_region_summary(response.text)
    except Exception:
        empty["error"] = "The NOAA solar region summary could not be read."
        return empty
    if include_image:
        try:
            empty["image_url"], empty["image_time"] = _latest_image(
                lambda url: requests.head(url, timeout=(2.0, 4.0), allow_redirects=True)
            )
        except Exception:
            pass
    parsed = update_region_positions(
        parsed,
        fetch_region_observations(),
        annotation_time(empty["image_time"] if include_image else None),
    )
    regions = []
    for row in parsed["regions"]:
        if not row["on_disk"]:
            continue
        regions.append({
            **row,
            "area_millionths": int(row["area_millionths"] or 0),
            "spot_count": int(row["spot_count"] or 0),
            "magnetic_class": str(row["magnetic_class"] or ""),
        })
    return {
        "mode": "live",
        "image_url": empty["image_url"],
        "image_time": empty["image_time"],
        "issued": parsed["issued"],
        "active_region_count": parsed["active_region_count"],
        "sunspot_number": parsed["sunspot_number"],
        "regions": regions,
        "source": "NOAA SWPC Solar Region Summary and SDO/HMI continuum",
        "updated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "error": None,
    }
