"""Evidence-gated public news for the Space Weather News page.

Every story is produced from a measured condition. The story texts are reviewed
templates; numbers, region names and times are always taken from the current
assessment, and a template is skipped when the data that supports it is missing.
Nothing here invents an observation: unavailable measurements are reported as
"Data Unavailable" and unassessed conclusions as "Assessment Pending".

Publication policy (all values configurable through ``ZGIIS_NEWS_POLICY``, a JSON
object merged onto ``DEFAULTS``):

* one open story per event template, so a changing measurement updates the story
  instead of creating a new one (deduplication);
* a minimum interval between new stories of the same category;
* escalation to a higher severity publishes a follow-up that supersedes the
  original; severity 3 (breaking) bypasses the minimum interval;
* a story is resolved once its condition has been absent for ``resolve_after_min``;
  recovery stories are published once per resolved event;
* the daily summary, the weekly review and the educational stories are scheduled,
  keyed by period, and never repeated within that period.
"""
from __future__ import annotations

import json
import math
import os
import uuid
from datetime import datetime, timedelta, timezone

from .hourly_bulletin import numeric, stamp

CAT = timezone(timedelta(hours=2))
HOUR = timedelta(hours=1)
MINUTE = timedelta(minutes=1)
BANDS = ("Northern", "Central", "Southern")
ANALYSIS_URL = "/space-weather/?tab=analysis"
MAP_URL = "/tec-heatmap/"
PENDING = "Assessment Pending"
UNAVAILABLE = "Data Unavailable"

CATEGORIES = (
    ("latest", "Latest Space Weather News"),
    ("today", "Zimbabwe Space Weather Today"),
    ("international", "International Space Weather"),
    ("tec", "Zimbabwe TEC Intelligence"),
    ("regional", "Regional Ionospheric Conditions"),
    ("gnss", "GNSS and Technology"),
    ("infrastructure", "Infrastructure Protection"),
    ("forecast", "Space Weather Forecast"),
    ("education", "Space Weather Education"),
    ("science", "Scientific Discoveries"),
)
CATEGORY_LABEL = dict(CATEGORIES)

DEFAULTS = {
    "min_matched": 5,                 # stations needed for a national assessment
    "stale_minutes": 30,              # station data older than this is not assessed
    "assessment_minutes": 30,         # intended national TEC assessment cadence
    "newsworthiness_minutes": 30,     # intended newsworthiness cadence
    "min_interval_h": {"international": 3, "tec": 3, "regional": 12, "gnss": 6,
                       "infrastructure": 6, "forecast": 12},
    "update_interval_min": 60,        # minimum gap between in-place updates
    "resolve_after_min": 90,          # condition absent this long -> story resolved
    "recovery_window_h": 72,          # a recovery story follows events this recent
    "recovery_hold_min": 60,          # condition must stay absent this long before "returns to normal"
    "flare_m_percent": 50,
    "flare_x_percent": 10,
    "forecast_watch_kp": 5,
    "regional_contrast_tecu": 4.0,
    "regional_contrast_ratio": 0.20,
    "daily_hour_cat": 7,
    "weekly_weekday": 0,              # Monday
    "weekly_hour_cat": 8,
    "weekly_min_days": 3,
    "education_per_week": 3,
    "education_min_gap_h": 40,
    "education_window_cat": [8, 17],
}


def policy(raw: str | None = None) -> dict:
    """Defaults merged with validated overrides; unknown or mistyped keys are ignored."""
    cfg = json.loads(json.dumps(DEFAULTS))
    raw = os.getenv("ZGIIS_NEWS_POLICY") if raw is None else raw
    try:
        override = json.loads(raw) if raw else {}
    except ValueError:
        override = {}
    if not isinstance(override, dict):
        return cfg
    for key, value in override.items():
        base = cfg.get(key)
        if isinstance(base, dict) and isinstance(value, dict):
            base.update({k: v for k, v in value.items() if numeric(v) and v >= 0})
        elif isinstance(base, list) and isinstance(value, list) and len(value) == len(base) \
                and all(numeric(v) for v in value):
            cfg[key] = value
        elif numeric(base) and numeric(value) and value >= 0:
            cfg[key] = value
    return cfg


# ---------------------------------------------------------------- formatting

def _cat(value) -> str:
    when = value if isinstance(value, datetime) else stamp(value)
    return when.astimezone(CAT).strftime("%d %b %H:%M CAT") if when else PENDING


def _fresh(value, now, minutes) -> bool:
    when = stamp(value)
    return bool(when and now - timedelta(minutes=minutes) <= when <= now + 5 * MINUTE)


def _pct(value: float, digits: int = 0) -> str:
    return f"{abs(value):.{digits}f}%"


def _place(band: str | None) -> str:
    return "Zimbabwe" if not band else f"{band.lower()} Zimbabwe"


def _join(names: list[str]) -> str:
    return " and ".join(names) if len(names) < 3 else ", ".join(names[:-1]) + " and " + names[-1]


def _minutes(body: list[str]) -> int:
    words = sum(len(paragraph.split()) for paragraph in body)
    return max(1, math.ceil(words / 200))


# --------------------------------------------------------------------- facts

def build_facts(bulletin: dict, news: dict | None, now: datetime, cfg: dict) -> dict:
    """Reduce the bulletin to the measured quantities that stories may cite."""
    news = news or {}
    solar = bulletin.get("solar") or {}
    national = news.get("national") or {}
    kp = news.get("kp") if numeric(news.get("kp")) else None
    storm = int((news.get("event") or {}).get("storm") or 0) if kp is not None else 0
    speed = ((bulletin.get("metrics") or {}).get("speed") or {})
    wind = speed.get("latest")
    if not (numeric(wind) and wind > 0 and _fresh(speed.get("time"), now, 60)):
        wind = None
    local_fresh = _fresh(news.get("latest"), now, cfg["stale_minutes"])
    assessable = bool(local_fresh and national.get("matched", 0) >= cfg["min_matched"]
                      and "delta" in national)
    regions = {}
    for band in BANDS:
        area = (news.get("regions") or {}).get(band) or {}
        regions[band] = dict(
            count=area.get("count", 0), mean=area.get("mean"),
            percent=area.get("percent") if numeric(area.get("percent")) else None,
            direction=area.get("direction", 0) if local_fresh and "delta" in area else 0,
            assessable=bool(local_fresh and area.get("matched", 0) >= 2 and "delta" in area
                            and area.get("mean") is not None),
        )
    flare_issue = stamp(solar.get("flare_issue"))
    flare_current = bool(flare_issue and now - 36 * HOUR <= flare_issue <= now + 5 * MINUTE)
    xray = ((bulletin.get("metrics") or {}).get("xray") or {}).get("latest")
    flux_level = solar.get("flux_level") if numeric(xray) and xray > 0 else None
    return dict(
        now=now, cat=now.astimezone(CAT), news=news, kp=kp, kp_time=news.get("kp_time"), storm=storm,
        wind=wind, local_fresh=local_fresh, assessable=assessable, national=national, regions=regions,
        total=news.get("total", 0), latest=news.get("latest"), assessed=news.get("assessed"),
        event=news.get("event") or {}, recent_storm=news.get("recent_storm"),
        m_percent=solar.get("m_percent") if flare_current and numeric(solar.get("m_percent")) else None,
        x_percent=solar.get("x_percent") if flare_current and numeric(solar.get("x_percent")) else None,
        flare_issue=solar.get("flare_issue") if flare_current else None,
        active_regions=solar.get("active_regions") if numeric(solar.get("active_regions")) else None,
        flux_level=flux_level, aia193=solar.get("aia193") if isinstance(solar.get("aia193"), dict) else None,
        weekly=news.get("weekly") or [],
    )


def _deviation(f: dict) -> float | None:
    percent = f["national"].get("percent")
    return percent if f["assessable"] and numeric(percent) else None


def _flagged(f: dict, sign: int | None = None) -> list[tuple[str, dict]]:
    """Assessed regions whose readings stand out from their own recent history."""
    rows = [(band, r) for band, r in f["regions"].items()
            if r["assessable"] and r["direction"] and r["percent"] is not None
            and (sign is None or r["direction"] == sign)]
    return sorted(rows, key=lambda item: abs(item[1]["percent"] or 0), reverse=True)


def _storm_text(f: dict) -> str:
    return f"G{f['storm']} geomagnetic storm (Kp {f['kp']:g}, observed {_cat(f['kp_time'])})"


# ------------------------------------------------------------------- visuals

def station_points(news: dict, with_values: bool = True) -> list[dict]:
    """Real CORS station positions, with the latest measured TEC when requested."""
    from zgiis.cors.stations import is_surveyor_general, zingsa_cors_stations

    observed = (news or {}).get("stations") or {}
    points = []
    for station in zingsa_cors_stations():
        code = station.code.lower().rstrip("_")
        if is_surveyor_general(code):
            continue
        row = observed.get(code) or {}
        value = row.get("value") if numeric(row.get("value")) else None
        if with_values and value is None:
            continue
        points.append(dict(code=code, name=station.name, lat=station.lat, lon=station.lon,
                           value=value if with_values else None,
                           percent=row.get("percent") if with_values and numeric(row.get("percent")) else None))
    return points


def _tec_visual(f: dict) -> dict | None:
    points = station_points(f["news"])
    if len(points) < 3:
        return None
    return dict(type="station_tec", points=points, unit="TECU", time=f["latest"],
                caption="Latest TEC measured at ZINGSA CORS stations", credit="ZINGSA National CORS Network")


def _network_visual(news: dict) -> dict | None:
    points = station_points(news, with_values=False)
    return dict(type="cors_network", points=points, caption="ZINGSA CORS stations",
                credit="ZINGSA National CORS Network") if points else None


def _sun_visual(f: dict) -> dict | None:
    image = f["aia193"]
    if not image or not isinstance(image.get("url"), str):
        return None
    return dict(type="image", url=image["url"], alt=image.get("title") or "SDO AIA 193 Å image of the Sun",
                time=image.get("image_time"), caption="Earth-facing Sun in extreme ultraviolet light (AIA 193 Å)",
                credit="NASA SDO / GSFC")


# ------------------------------------------------------------- today summary

def _tone(status: str) -> str:
    return "off" if status in (PENDING, UNAVAILABLE) else "ok"


def build_outlook(bulletin: dict, f: dict) -> dict:
    """Three-day outlook that keeps the four evidence classes separate."""
    now = f["now"]
    today = now.date().isoformat()
    days = []
    for row in bulletin.get("forecast") or []:
        date = str(row.get("date") or "")[:10]
        issued = row.get("geomag_issued_utc") or row.get("issued_utc")
        max_kp = row.get("max_kp")
        if not (date >= today and _fresh(issued, now, 36 * 60) and numeric(max_kp) and 0 <= max_kp <= 9):
            continue
        start = stamp(f"{date}T00:00:00Z")
        if start is None or start >= now + 72 * HOUR:
            continue
        level = "Storm level possible" if max_kp >= 5 else "Below storm level"
        probs = {key: row.get(key) for key in ("g1_percent", "g2_percent", "g3_g5_percent", "r1_r2_percent",
                                               "r3_percent", "s1_percent") if numeric(row.get(key))}
        days.append(dict(date=date, max_kp=max_kp, level=level, issued_utc=issued, probabilities=probs,
                         confidence=("NOAA probabilities shown" if probs else "Confidence unavailable")))
    days = days[:3]
    watch = [d for d in days if d["max_kp"] >= 5]
    conditional = []
    if watch:
        conditional.append(
            "If storm-level activity develops, electron content over Zimbabwe may change. "
            "The size, timing and location of any local change cannot be predicted from the international "
            "forecast alone, and ZINGSA will report what its stations measure.")
    elif days:
        conditional.append(
            "No storm-level global activity is forecast. Local ionospheric conditions can still vary, "
            "and ZINGSA will report what its stations measure.")
    current = dict(
        status=_ionosphere_status(f), assessed=f["assessed"], deviation=_deviation(f),
        matched=f["national"].get("matched", 0), total=f["total"])
    return dict(
        updated=now.isoformat(),
        verified_international=dict(source="NOAA SWPC 3-day forecast", days=days,
                                    status="available" if days else UNAVAILABLE),
        current_zimbabwe=current,
        conditional_local=dict(statements=conditional,
                               status="available" if conditional else PENDING,
                               basis="Reasoning from the international forecast; not a measurement"),
        zimbabwe_forecast=dict(available=False, status=PENDING,
                               note="ZINGSA does not publish a national TEC forecast because no validated "
                                    "Zimbabwe-specific model is available."),
    )


def _ionosphere_status(f: dict) -> str:
    if not f["assessable"]:
        return PENDING
    direction = f["national"].get("direction", 0)
    return "Above typical range" if direction > 0 else "Below typical range" if direction < 0 else "Within typical range"


def _gnss_text(f: dict) -> str:
    flagged = _flagged(f)
    if f["assessable"] and (f["national"].get("direction") or flagged):
        return ("Electron content differs from its recent typical level. Changes in either direction can affect "
                "satellite signal delay, so precision users should check positioning solution quality. "
                "ZINGSA cannot confirm positioning errors from these readings alone.")
    if f["assessable"]:
        return ("Station electron content is within its typical range, so no measurable ionospheric driver of "
                "GNSS error is indicated. This does not rule out local effects at individual sites.")
    return PENDING


def _deviation_detail(f: dict, deviation: float | None) -> str | None:
    """Say plainly when a sizeable difference is still inside normal day-to-day variation."""
    if deviation is None:
        return None
    base = "Compared with the same hour on recent days"
    if f["national"].get("direction") or abs(deviation) < 10:
        return base
    return (f"{base}. {'Lower' if deviation < 0 else 'Higher'} than the recent average, but within the normal "
            "day-to-day variation, so it is not flagged as a disturbance")


_FLARE_MEANING = {
    "A": "the lowest flare class, so no flare is disturbing Earth's upper atmosphere",
    "B": "a low background level, so no flare is disturbing Earth's upper atmosphere",
    "C": "a minor level; flares this size rarely affect Earth",
    "M": "a moderate flare level; flares this size can briefly disturb shortwave radio on the sunlit side of Earth",
    "X": "a strong flare level, which can disturb radio and navigation signals on the sunlit side of Earth",
}


def _international_text(f: dict) -> str:
    """What the Sun and Earth's magnetic field are doing, and why that matters for the upper atmosphere."""
    level = f["flux_level"]
    parts = []
    if level:
        parts.append(f"The Sun's X-ray output is at {level}, {_FLARE_MEANING.get(level[:1].upper(), 'the current level')}.")
    if f["kp"] is not None and f["storm"]:
        parts.append(f"Earth's magnetic field is in a G{f['storm']} storm (Kp {f['kp']:g}). In a storm, energy is driven "
                     "into the upper atmosphere and can change its electron content.")
    elif f["kp"] is not None:
        parts.append(f"Earth's magnetic field is below storm level (Kp {f['kp']:g}; storms begin at Kp 5), so little "
                     "energy is being driven into the upper atmosphere.")
    return " ".join(parts) if parts else f"International conditions: {UNAVAILABLE}."


def _zimbabwe_text(f: dict, iono: str, deviation: float | None) -> str:
    """How Zimbabwe's ionosphere compares with its own recent pattern, and whether space weather explains it."""
    if iono == PENDING or deviation is None:
        return f"Zimbabwe's ionospheric status: {PENDING}."
    size = f"{abs(deviation):.0f}% {'above' if deviation > 0 else 'below'}"
    if f["national"].get("direction"):
        cause = (" It coincides with the geomagnetic storm, though this does not prove one caused the other."
                 if f["storm"] else
                 " Global magnetic activity is below storm level, so a storm does not explain it; the cause has not "
                 "been established." if f["kp"] is not None else "")
        return (f"Electron content over Zimbabwe is {size} the usual level for this hour on recent days, which is "
                f"outside normal day-to-day variation.{cause}")
    if abs(deviation) >= 10:
        cause = (" With global magnetic activity below storm level, this is consistent with natural variation "
                 "rather than space weather." if f["kp"] is not None and not f["storm"] else "")
        return (f"Electron content over Zimbabwe is {size} the average for this hour on recent days, but day-to-day "
                f"swings are wide, so ZINGSA does not flag it as a disturbance.{cause}")
    return (f"Electron content over Zimbabwe is close to the usual level for this hour ({deviation:+.0f}%), so the "
            "ionosphere is behaving normally.")


def _period_items(f):
    periods = f["news"].get("periods") or {}
    if not _fresh(f["assessed"], f["now"], 60):
        return []
    items = []
    for key, labels in (("daytime", ("Morning", "Midday", "Afternoon")), ("nighttime", ("Nighttime",))):
        lines = []
        for label in labels:
            rows = periods.get(label) or {}
            if rows:
                values = [f"{name} {r['percent']:+.1f}% ({r['hours']} h)" for name, r in rows.items()]
                lines.append(f"{label} ? " + ", ".join(values))
        items.append(dict(key=key, label=key.capitalize() + " TEC over the past 24 hours",
                          status="Average change from the usual level for each hour" if lines else PENDING,
                          detail=". ".join(lines) if lines else "At least two comparable hours are needed.",
                          tone="ok" if lines else "off"))
    return items


def _sector_items(bulletin, f, days):
    local = bulletin.get("local") or {}
    fresh = _fresh(f["assessed"], f["now"], 60)
    roti = local.get("roti_max") if fresh else None
    high = numeric(roti) and roti >= 1
    quality = local.get("positioning_quality") if fresh else None
    fix = local.get("rtk_fix_availability_percent") if fresh else None
    measured = numeric(fix) and 0 <= fix <= 100
    status = "Positioning performance unverified"
    if measured:
        status = f"RTK fixes available {fix:g}% of the time"
        if quality == "degraded" and high:
            status += f" with degraded positioning and high ROTI ({roti:g} TECU/min). The cause is uncertain."
        elif quality == "stable" and f["assessable"] and not f["national"].get("direction") and not _flagged(f):
            status += " with stable reported positioning and typical national TEC."
    field = (f"Peak ROTI reached {roti:g} TECU/min. Check tractor guidance before planting."
             if high else "Check the guidance receiver?s fix and correction link before planting.")
    storms = [d["date"] for d in days if d["max_kp"] >= 5]
    outlook = ("Global storm potential on " + ", ".join(storms) + " UTC" if storms else
               "Below storm level on available forecast days" if days else PENDING)
    magnetic = local.get("max_dbdt") if fresh else None
    advice = "Check local base station magnetic records before accepting survey lines."
    if numeric(magnetic) and magnetic >= 0:
        advice = f"Local peak magnetic rate of change was {magnetic:g} nT/min. " + advice
    xray = (bulletin.get("metrics") or {}).get("xray") or {}
    level = f["flux_level"] if _fresh(xray.get("time"), f["now"], 60) else None
    flare = bool(level and level.startswith(("M", "X")))
    return [
        dict(key="radio", label="Aviation and HF radio",
             status="Shortwave fading possible on sunlit paths" if flare else
                    f"Solar X-ray level {level}" if level else PENDING,
             detail="Check route-specific radio reports. Solar measurements alone cannot confirm a local outage.",
             tone="watch" if flare else "ok" if level else "off"),
        dict(key="mining", label="Mining and aeromagnetic surveys", status=outlook, detail=advice,
             tone="watch" if storms else "ok" if days else "off"),
        dict(key="agriculture", label="Precision farming", status=field, detail=None,
             tone="watch" if high else "ok" if numeric(roti) else "off"),
        dict(key="surveying", label="Surveying and satellite positioning", status=status,
             detail="Check a known point before relying on centimetre precision.",
             tone="watch" if high or quality == "degraded" else "ok" if measured else "off"),
    ]


def build_today(bulletin: dict, f: dict, outlook: dict) -> dict:
    """The national daily summary: what is happening, how Zimbabwe responds, and what it means."""
    regions = [(band, r) for band, r in f["regions"].items() if r["assessable"] and r["percent"] is not None]
    peak = max(regions, key=lambda item: abs(item[1]["percent"]), default=None)
    solar_status = f"{f['flux_level']} X-ray level" if f["flux_level"] else UNAVAILABLE
    solar_detail = (f"NOAA flare chances: M-class {f['m_percent']:g}%, X-class {f['x_percent']:g}%"
                    if f["m_percent"] is not None and f["x_percent"] is not None else None)
    if f["kp"] is None:
        geo_status, geo_tone = UNAVAILABLE, "off"
    elif f["storm"]:
        geo_status, geo_tone = f"G{f['storm']} storm (Kp {f['kp']:g})", "alert"
    else:
        geo_status, geo_tone = f"Below storm level (Kp {f['kp']:g})", "ok"
    iono = _ionosphere_status(f)
    deviation = _deviation(f)
    days = outlook["verified_international"]["days"]
    if not days:
        short = PENDING
    elif any(d["max_kp"] >= 5 for d in days):
        short = ("NOAA forecasts storm-level geomagnetic activity within 72 hours. The effect on Zimbabwe "
                 "cannot be forecast precisely.")
    else:
        short = "NOAA forecasts geomagnetic activity below storm level for the next 72 hours."
    if f["storm"]:
        infra = ("A geomagnetic storm is under way, so ZINGSA is monitoring for induced currents. No disruption "
                 "to national infrastructure has been confirmed from the information available to ZINGSA.")
    elif f["kp"] is not None:
        infra = ("Global geomagnetic activity is below storm level. ZINGSA's GIC monitor shows local "
                 "measurements where available.")
    else:
        infra = PENDING
    items = [
        dict(key="solar", label="Solar activity", status=solar_status, detail=solar_detail,
             tone="off" if not f["flux_level"] else "ok"),
        dict(key="geomagnetic", label="International geomagnetic activity", status=geo_status,
             detail=_cat(f["kp_time"]) if f["kp"] is not None else None, tone=geo_tone),
        dict(key="ionosphere", label="Zimbabwe ionospheric status", status=iono,
             detail=f"{f['national'].get('matched', 0)} of {f['total']} stations compared" if f["assessable"] else None,
             tone=_tone(iono) if iono in (PENDING, UNAVAILABLE) else ("ok" if "Within" in iono else "watch")),
        dict(key="tec_deviation", label="National TEC deviation",
             status=f"{deviation:+.1f}% from typical" if deviation is not None else PENDING,
             detail=_deviation_detail(f, deviation),
             tone="off" if deviation is None else "ok"),
        dict(key="regional", label="Most significant regional observation",
             status=(f"{peak[0]} Zimbabwe {peak[1]['percent']:+.1f}%" if peak else PENDING),
             detail=("Outside its usual range" if peak and peak[1]["direction"] else
                     "Within its usual range" if peak else None),
             tone="off" if not peak else "watch" if peak[1]["direction"] else "ok"),
        dict(key="gnss", label="Potential GNSS implications", status=_gnss_text(f), detail=None,
             tone="off" if _gnss_text(f) == PENDING else "ok"),
        dict(key="infrastructure", label="National infrastructure assessment", status=infra, detail=None,
             tone="off" if infra == PENDING else "watch" if f["storm"] else "ok"),
        dict(key="outlook", label="Short outlook", status=short, detail=None,
             tone="off" if short == PENDING else "ok"),
    ]
    items.extend(_period_items(f))
    sectors = _sector_items(bulletin, f, days)
    items.extend(sectors)
    agriculture = next(item for item in sectors if item["key"] == "agriculture")
    meaning = _gnss_text(f)
    if agriculture["tone"] == "watch":
        meaning = agriculture["status"] + " Rapid signal changes alone cannot confirm a positioning error."
        gnss = next(item for item in items if item["key"] == "gnss")
        gnss.update(status=meaning, tone="watch")
    international = _international_text(f)
    if f["wind"] is not None:
        international += f" Solar wind speed is {f['wind']:.0f} km/s."
    zimbabwe = _zimbabwe_text(f, iono, deviation)
    if _flagged(f):
        zimbabwe += " Regional departures from typical levels include " + ", ".join(
            f"{band} Zimbabwe ({row['percent']:+.1f}%)" for band, row in _flagged(f)) + "."
    return dict(assessed=f["assessed"], updated=f["now"].isoformat(), items=items,
                answers=dict(international=international, zimbabwe=zimbabwe, meaning=meaning))


# ----------------------------------------------------------------- stories

SECTION_TITLES = (
    ("what", "What happened"),
    ("why", "Why it happened"),
    ("now", "What is happening now"),
    ("affects", "How it affects Zimbabwe"),
    ("next", "What happens next"),
)


def _five(what, why, now, affects, upcoming) -> list[dict]:
    """The five questions every news story answers, in order. Empty answers are left out, never invented."""
    return [dict(key=key, title=title, text=text)
            for (key, title), text in zip(SECTION_TITLES, (what, why, now, affects, upcoming)) if text]


def _story(template, category, severity, headline, body, *, f, sources, visual=None, evidence=None,
           fingerprint="", kind="event", also=(), key=None, preview=None, links=None, parent=None):
    body = [paragraph for paragraph in body if paragraph]
    sections = body if body and isinstance(body[0], dict) else []
    if sections:
        body = [section["text"] for section in sections]
    return dict(
        template=template, category=category, categories=[category, *also], severity=severity, kind=kind,
        sections=sections, key=key, headline=headline, preview=preview or body[0], body=body, sources=list(sources),
        visual=visual, evidence=evidence or {}, fingerprint=fingerprint, reading_minutes=_minutes(body),
        analysis_url=ANALYSIS_URL, links=links or [], parent_key=parent,
    )


NOAA, ZINGSA, SDO = "NOAA SWPC", "ZINGSA National CORS Network", "NASA SDO / GSFC"


def _t_solar(f, cfg):
    m, x = f["m_percent"], f["x_percent"]
    if m is None or x is None or not (m >= cfg["flare_m_percent"] or x >= cfg["flare_x_percent"]):
        return None
    regions = (f"{f['active_regions']:g} sunspot regions currently face Earth. " if f["active_regions"] is not None
               else "")
    body = _five(
        f"The Sun is in an active phase. NOAA's Space Weather Prediction Center gives a {m:g}% chance of M-class "
        f"flares and a {x:g}% chance of X-class flares in its latest forecast (issued {_cat(f['flare_issue'])}). "
        "M-class flares are moderate and X-class flares are the most powerful.",
        "Flares are sudden releases of magnetic energy stored in the twisted magnetic fields above sunspots. "
        f"{regions}The more numerous and complex these regions are, the more energy is available to be released, "
        "which is why the forecast chances rise.",
        (f"The latest GOES X-ray measurement is at {f['flux_level']}, the background level against which any flare "
         "would stand out. " if f["flux_level"] else "") + _zim_line(f),
        "The X-rays from a flare reach Earth in about eight minutes and ionise the sunlit upper atmosphere. That can "
        "disturb shortwave (HF) radio and briefly add electrons that delay satellite navigation signals. The effect "
        "depends on the flare's strength and on whether Zimbabwe is in daylight when it happens. No impact on "
        "Zimbabwe has been confirmed.",
        "Flares cannot be predicted to the hour, so NOAA's chances are updated as the regions evolve. ZINGSA will "
        "report if its stations record a response. HF radio operators and precision GNSS users should be aware that "
        "short disturbances are possible during daylight.",
    )
    return _story("solar_flare_risk", "international", 2 if x >= 25 else 1,
                  "Sun Is Active, With an Elevated Risk of Powerful Solar Flares", body, f=f,
                  sources=[NOAA, SDO, ZINGSA], visual=_sun_visual(f),
                  evidence=dict(m_percent=m, x_percent=x, active_regions=f["active_regions"],
                                flux_level=f["flux_level"]),
                  fingerprint=f"{m // 10}:{x // 5}:{(f['flux_level'] or '')[:1]}")


def _zim_line(f) -> str:
    deviation = _deviation(f)
    if not f["assessable"]:
        return f"Zimbabwe's ionospheric status: {PENDING}."
    if f["national"].get("direction"):
        word = "above" if f["national"]["direction"] > 0 else "below"
        return (f"ZINGSA's stations measure electron content over Zimbabwe about {_pct(deviation)} {word} its recent "
                f"typical level (assessed {_cat(f['latest'])}). The cause has not been established.")
    return ("ZINGSA's CORS stations measure electron content over Zimbabwe within its recent typical range for this "
            f"time of day (assessed {_cat(f['latest'])}).")


def _t_storm_enhancement(f, cfg):
    if not (f["storm"] and f["assessable"] and f["national"].get("direction", 0) > 0):
        return None
    percent = _deviation(f)
    raised = _flagged(f, 1)[:2]
    where = (f", with the largest increases over {_join([_place(b) for b, _ in raised])}" if raised else "")
    body = _five(
        f"Global monitors report a {_storm_text(f)}, and at the same time ZINGSA's stations show more electrons in "
        "the upper atmosphere above Zimbabwe than usual.",
        "A geomagnetic storm begins when the solar wind carries a magnetic field that points opposite to Earth's. "
        "Energy then flows into the upper atmosphere, driving electric fields and heating that can redistribute "
        "charged particles and raise electron content in some regions. The two observations coincide; this analysis "
        "does not prove one caused the other.",
        f"ZINGSA's CORS stations measure electron content about {_pct(percent)} above its recent typical level for "
        f"this time of day, averaged over {f['national']['matched']} of {f['total']} stations{where} "
        f"(assessed {_cat(f['latest'])}). The increase is seen across the network rather than at a single station, "
        "which points to a regional change rather than a local fault.",
        "Satellite navigation signals are delayed in proportion to electron content, so a rise changes the delay "
        "that receivers must correct. High-precision users such as surveyors, precision farmers and construction "
        "teams should check the quality of their positioning solutions. ZINGSA cannot confirm positioning errors "
        "from these measurements alone.",
        "Storm effects on the ionosphere can change over hours as the storm evolves. ZINGSA continues to monitor "
        "conditions and will update this story. Until then, check solution quality indicators and repeat critical "
        "measurements where accuracy matters.",
    )
    powerful = "Powerful " if f["storm"] >= 3 else ""
    return _story("storm_tec_enhancement", "tec", 3 if f["storm"] >= 3 else 2,
                  f"{powerful}Geomagnetic Storm Coincides With Atmospheric Changes Over Zimbabwe", body, f=f,
                  sources=[NOAA, ZINGSA], visual=_tec_visual(f), also=("gnss",),
                  evidence=dict(storm=f["storm"], kp=f["kp"], percent=percent, matched=f["national"]["matched"]),
                  fingerprint=f"{f['storm']}:{round(percent / 5)}:" + ",".join(b for b, _ in raised))


def _t_provincial(f, cfg):
    findings = [dict(row, province=name)
                for name, area in (f["news"].get("provinces") or {}).items()
                for row in area["findings"]
                if _fresh(row["time"], f["now"], 15 if row["kind"] == "roti" else cfg["stale_minutes"])]
    if not findings:
        return None
    findings.sort(key=lambda r: (r["kind"] != "roti", r["kind"] == "near",
                                 -abs(r.get("percent", r["value"])), r["code"]))
    lead = findings[0]
    night = not 5 <= stamp(lead["time"]).astimezone(CAT).hour < 18
    title = {"above": "Unusually High Nighttime Electron Content" if night else "Elevated Daytime Electron Content",
             "below": "Lower Than Usual Electron Content", "near": "Electron Content Back Near Typical Levels",
             "roti": "Rapid Changes in Satellite Signal Delay"}[lead["kind"]]
    headline = f"{lead['site']} Station in {lead['province']} Records {title}"
    lines = []
    for row in findings:
        where = f"At {row['site']} in {row['province']} ({_cat(row['time'])})"
        if row["kind"] == "roti":
            lines.append(f"{where}, the rate of TEC index (ROTI) reached {row['value']:.2f} TECU/min.")
        else:
            comparison = ("back within 10% of" if row["kind"] == "near"
                          else f"{abs(row['percent']):.0f}% {row['kind']}")
            lines.append(f"{where}, electron content was {row['value']:.1f} TECU, {comparison} "
                         f"the usual {row['reference']:.1f} TECU for this time.")
    if f["local_fresh"]:
        for name in ("Eastern", "Western", "Northeastern", "Southeastern"):
            region = f["news"].get("regions", {}).get(name, {})
            pct = region.get("percent")
            if region.get("direction") and numeric(pct) and abs(pct) >= 20 and region.get("matched", 0) >= 2:
                lines.append(f"Across {region['matched']} matched stations in {name.lower()} Zimbabwe, "
                             f"electron content averaged {abs(pct):.0f}% {'above' if pct > 0 else 'below'} usual.")
    kp = f["kp"]
    context = ""
    if kp is not None:
        if f["storm"]:
            context = "A geomagnetic storm is underway. A local response is possible, but the timing alone cannot establish a cause."
        elif f["news"].get("recent_storm"):
            context = "Global activity has fallen below storm level following a storm in the past 72 hours."
        elif kp <= 2:
            context = "Global geomagnetic activity is quiet."
        else:
            context = "Global activity is below storm level."
        if not f["storm"] and f["news"].get("recent_storm") and lead.get("persistent"):
            context += " The local departure has persisted across two hourly assessments during recovery."
        context += f" The global Kp index is {kp:g}."
    body = _five(" ".join(lines),
                 "Electron content affects satellite signal delay. High ROTI indicates rapid variation in that delay.",
                 context,
                 "These readings describe the named sites. They cannot establish positioning accuracy across a province. "
                 "For surveying or tractor guidance, check the receiver's fix quality before precision work.",
                 "ZINGSA will compare subsequent readings with each site's usual conditions.")
    signature = [(r["code"], r["kind"], round(r.get("percent", r["value"]) / 10)) for r in findings]
    return _story("provincial_conditions", "regional", 2, headline, body, f=f,
                  sources=[ZINGSA, NOAA] if context else [ZINGSA], also=("gnss",),
                  evidence=dict(findings=findings, kp=kp), fingerprint=str((signature, context, night)),
                  links=[dict(label="Open the live TEC map", url=MAP_URL)])



def _t_opposing(f, cfg):
    rows = dict(_flagged(f))
    north, south = rows.get("Northern"), rows.get("Southern")
    if not north or not south or north["percent"] * south["percent"] >= 0:
        return None
    high, low = ("Northern", "Southern") if north["percent"] > 0 else ("Southern", "Northern")
    a, b = rows[high]["percent"], rows[low]["percent"]
    if rows[high]["direction"] != 1 or rows[low]["direction"] != -1:
        return None
    body = _five(
        f"At {_cat(f['latest'])}, electron content was {a:.1f}% above typical in {high.lower()} Zimbabwe "
        f"and {-b:.1f}% below typical in {low.lower()} Zimbabwe.",
        "Each group of stations is compared with its own recent readings for this hour. "
        "Local winds and electric fields can move electrons differently across the country.",
        _international_text(f) + " The measurements do not establish the cause of this difference.",
        "A national average can hide these opposing changes. Surveyors and farmers should check local receiver quality.",
        "ZINGSA will track whether both regions move back towards their usual levels in subsequent assessments.")
    return _story("opposing_regions", "regional", 2,
                  f"Electron Content Above Normal in {high} Zimbabwe and Below Normal in {low} Zimbabwe",
                  body, f=f, sources=[ZINGSA, NOAA], visual=_tec_visual(f),
                  evidence=dict(north=north["percent"], south=south["percent"], kp=f["kp"]),
                  fingerprint=f"{high}:{round(a/5)}:{round(b/5)}:{f['storm']}")


def _t_fast_wind(f, cfg):
    wind, pct = f["wind"], _deviation(f)
    if (wind is None or wind < 500 or f["kp"] is None or f["storm"] or pct is None
            or abs(pct) >= 10 or f["national"].get("direction") or _flagged(f)
            or any(area.get("findings") for area in f["news"].get("provinces", {}).values())):
        return None
    body = _five(
        f"Solar wind reached {wind:.0f} km/s while Zimbabwe's average electron content stayed close to its usual level.",
        "The solar wind carries a magnetic field. Its direction and how long it persists help determine "
        "how much energy reaches the upper atmosphere, so speed alone cannot predict a local change.",
        f"At {_cat(f['latest'])}, the deviation was {pct:+.1f}% across {f['national']['matched']} stations. "
        f"Global geomagnetic activity was below storm level at Kp {f['kp']:g}.",
        "These measurements cannot confirm the accuracy of a tractor guidance system or a survey receiver.",
        "ZINGSA will continue checking for a delayed change in electron content across Zimbabwe.")
    return _story("fast_wind_typical_tec", "tec", 1, "Zimbabwe Records Typical Electron Content During Fast Solar Wind",
                  body, f=f, sources=[NOAA, ZINGSA], visual=_tec_visual(f),
                  evidence=dict(speed=wind, percent=pct, kp=f["kp"]), fingerprint=str(int(wind // 100)))


def _t_contrast(f, cfg):
    if f["kp"] is None or f["storm"] or not 6 <= f["cat"].hour < 18 or _flagged(f):
        return None
    north, south = f["regions"]["Northern"], f["regions"]["Southern"]
    if not (north["assessable"] and south["assessable"]) or f["national"].get("direction"):
        return None
    high, low = ("Northern", "Southern") if north["mean"] >= south["mean"] else ("Southern", "Northern")
    a, b = f["regions"][high]["mean"], f["regions"][low]["mean"]
    if b <= 0 or a - b < cfg["regional_contrast_tecu"] or (a - b) / b < cfg["regional_contrast_ratio"]:
        return None
    body = _five(
        f"{high} stations are recording more electrons in the atmosphere above them than {low.lower()} stations: "
        f"{a:.1f} TECU against {b:.1f} TECU, {a - b:.1f} TECU or {100 * (a - b) / b:.0f}% higher "
        f"(assessed {_cat(f['latest'])}).",
        "Electron content is not spread evenly. It depends on latitude, on how high the Sun is and on the winds and "
        "electric fields in the upper atmosphere, so some north-south difference is normal, particularly in "
        "daylight.",
        f"International geomagnetic activity is below storm level (Kp {f['kp']:g}) and no region stands out from its own "
        "recent typical range for this time of day, so the difference is consistent with natural variation. "
        "ZINGSA has not established a storm-related disturbance.",
        "Positioning corrections normally account for this natural pattern. The difference matters mainly to users "
        "comparing measurements made far apart, who may see slightly different signal delays. It does not by itself "
        "indicate a GNSS problem.",
        "ZINGSA will report if either region moves outside its typical range. The live TEC map shows every "
        "reporting station.",
    )
    return _story("regional_contrast", "regional", 1,
                  f"{high} Zimbabwe Records Higher Electron Content Than {low} Regions", body, f=f,
                  sources=[ZINGSA, NOAA], visual=_tec_visual(f), links=[dict(label="Open the live TEC map", url=MAP_URL)],
                  evidence=dict(high=high, low=low, high_mean=a, low_mean=b, kp=f["kp"]),
                  fingerprint=f"{high}:{round((a - b) / 2)}")


def _t_local_quiet(f, cfg):
    hour = f["cat"].hour
    raised = _flagged(f, 1)
    if f["kp"] is None or f["storm"] or not (hour >= 18 or hour < 5) or not raised:
        return None
    band, row = raised[0]
    body = _five(
        f"After sunset, ZINGSA stations in {_place(band)} recorded more electrons in the upper atmosphere than is "
        f"usual for this time of night, {_pct(row['percent'])} above their recent typical level "
        f"(assessed {_cat(f['latest'])}).",
        "Once the Sun sets, the ionosphere normally loses electrons because sunlight is no longer creating new ones. "
        "Atmospheric winds and electric fields can still move charged particles around after dark and keep electron "
        "content higher than expected. ZINGSA has not established which process applies here.",
        f"International geomagnetic activity is below storm level (Kp {f['kp']:g}), so the increase is not explained "
        "by a geomagnetic storm. The cause has not been established.",
        "High electron content alone does not show that signals are unreliable. Rapid, irregular signal changes after "
        "dark are the main concern for positioning and need their own measurements. High-precision GNSS users should "
        "monitor positioning quality. ZINGSA cannot confirm positioning errors from electron content alone.",
        "Night-time enhancements often fade later in the night. ZINGSA will update this story if the increase "
        "persists or grows, and close it once conditions return to their usual range.",
    )
    return _story("local_disturbance_quiet", "tec", 2, "Unusual Nighttime Atmospheric Activity Detected Over Zimbabwe",
                  body, f=f, sources=[ZINGSA, NOAA], visual=_tec_visual(f), also=("gnss",),
                  evidence=dict(region=band, percent=row["percent"], kp=f["kp"]),
                  fingerprint=f"{band}:{round(row['percent'] / 5)}")


def _t_regional_enhancement_quiet(f, cfg):
    raised = _flagged(f, 1)
    if f["kp"] is None or f["storm"] or not 5 <= f["cat"].hour < 18 or not raised:
        return None
    band, row = raised[0]
    percent = row["percent"]
    body = _five(
        f"ZINGSA's CORS stations in {_place(band)} are recording more electrons in the upper atmosphere than usual for "
        f"this time of day, {_pct(percent)} above their recent typical level (assessed {_cat(f['latest'])}).",
        "In daylight, sunlight creates electrons in the upper atmosphere, and winds and electric fields move them "
        "around, so electron content varies from day to day even when the Earth's magnetic field is quiet. "
        "The cause of this local departure has not been established.",
        f"Global geomagnetic activity is below storm level (Kp {f['kp']:g}), so a geomagnetic storm does not explain "
        "the increase.",
        "Satellite signals are delayed in proportion to electron content, so receivers in this region must correct "
        "for a larger delay than usual. High electron content alone does not establish rapid signal irregularities "
        "or GPS performance. ZINGSA cannot confirm positioning problems without local receiver measurements.",
        "ZINGSA will update this story if the difference grows or spreads, and close it once the region returns to its "
        "usual range. Surveyors and precision agriculture users should check positioning quality if accuracy matters.",
    )
    return _story("regional_enhancement_quiet", "tec", 2,
                  f"{band} Zimbabwe Records Higher Electron Content", body, f=f, sources=[ZINGSA, NOAA],
                  visual=_tec_visual(f), also=("regional", "gnss"),
                  evidence=dict(region=band, percent=percent, kp=f["kp"]),
                  fingerprint=f"{band}:{round(percent / 5)}")


def _t_stable(f, cfg):
    if any(r["kind"] in ("above", "below") for area in f["news"].get("provinces", {}).values()
           for r in area.get("findings", [])):
        return None
    if not (f["storm"] and f["assessable"]) or f["national"].get("direction") or _flagged(f):
        return None
    percent = _deviation(f)
    if percent is None:
        return None
    powerful = "Powerful Global Solar Storm" if f["storm"] >= 3 else "Global Geomagnetic Storm"
    body = _five(
        f"Global monitors report a {_storm_text(f)}, yet the upper atmosphere above Zimbabwe is behaving normally. "
        "No significant local TEC disturbance was detected in this assessment.",
        "A geomagnetic storm deposits most of its energy near the poles. How far its effects reach towards "
        "lower latitudes depends on the storm's strength and phase and on the local time, so a storm elsewhere does "
        "not always disturb the ionosphere above Zimbabwe.",
        f"ZINGSA's CORS stations measure electron content within its recent typical range for this time of day "
        f"({percent:+.1f}% from typical across {f['national']['matched']} stations, assessed {_cat(f['latest'])}).",
        "The measurements indicate no ionospheric driver of GNSS error at present, so positioning corrections should "
        "behave normally. This does not rule out effects at individual sites.",
        "The storm may still evolve, and ionospheric effects can lag the magnetic activity, so ZINGSA continues to "
        "monitor and will update this story if conditions change.",
    )
    return _story("stable_during_storm", "tec", 1,
                  f"Zimbabwe's Upper Atmosphere Remains Stable Despite {powerful}", body, f=f,
                  sources=[NOAA, ZINGSA], visual=_tec_visual(f),
                  evidence=dict(storm=f["storm"], kp=f["kp"], percent=percent),
                  fingerprint=f"{f['storm']}")


def _t_negative(f, cfg):
    lowered = _flagged(f, -1)
    if f["national"].get("direction") == -1 and _deviation(f) is not None and _deviation(f) < 0:
        band, row = "Zimbabwe", f["national"]
    elif lowered:
        band, row = lowered[0]
    else:
        return None
    after_storm = bool(f["recent_storm"]) and f["storm"] == 0 and f["kp"] is not None
    where = "Zimbabwe" if band == "Zimbabwe" else _place(band)
    if after_storm:
        why = ("Storm heating can change the make-up of the upper atmosphere, increasing the gases that remove "
               "electrons. This 'negative storm' effect can leave electron content depleted well after the magnetic "
               "disturbance has passed, so the ionosphere recovers more slowly than Earth's magnetic environment.")
        cause = (f"The decrease follows the geomagnetic storm recorded at {_cat(f['recent_storm'])} and coincides with "
                 "the global recovery phase, which fits that pattern, but ZINGSA has not proven the link.")
    else:
        why = ("Electron content falls when the upper atmosphere produces fewer electrons or loses them faster, which "
               "can follow changes in the atmosphere's composition, winds or electric fields.")
        cause = (("A geomagnetic storm is under way" + (f" (Kp {f['kp']:g})" if f["kp"] is not None else "")
                  + "; the cause of the decrease has not been established.") if f["storm"] else
                 "Global geomagnetic activity is unavailable, so the cause has not been established."
                 if f["kp"] is None else
                 "Global geomagnetic activity is below storm level; the cause has not been established.")
    body = _five(
        f"Electron content over {where} has dropped to {_pct(row['percent'])} below its recent typical level for this "
        f"time of day (assessed {_cat(f['latest'])}), a negative ionospheric disturbance.",
        why,
        cause,
        "Positioning corrections assume typical electron content, so departures in either direction, including "
        "decreases, can affect their accuracy. ZINGSA cannot confirm positioning errors from electron content alone.",
        "Depletions usually recover over hours to a day or so. ZINGSA will report when electron content returns to its "
        "usual range. Precision users should check positioning quality in the meantime.",
    )
    return _story("negative_disturbance", "tec", 2,
                  f"Electron Content Drops Across {_place(band).title() if where != 'Zimbabwe' else 'Zimbabwe'}"
                  + (" Following Solar Storm" if after_storm else ""), body, f=f,
                  sources=[ZINGSA, NOAA], visual=_tec_visual(f), also=("gnss",),
                  evidence=dict(region=band, percent=row["percent"], after_storm=after_storm),
                  fingerprint=f"{band}:{round(row['percent'] / 5)}:{int(after_storm)}")


def _t_infrastructure(f, cfg):
    if not f["storm"]:
        return None
    body = _five(
        f"Global monitors report a {_storm_text(f)}, so ZINGSA is paying closer attention to Zimbabwe's electricity "
        "infrastructure.",
        "During a geomagnetic storm, Earth's magnetic field changes quickly. A changing magnetic field induces "
        "voltages in the ground, and these drive geomagnetically induced currents (GICs) through long conductors "
        "such as power lines and pipelines.",
        "The storm is under way now. ZINGSA has not confirmed disruptions to Zimbabwe's electricity infrastructure "
        "from the information available to it, and storm level alone does not show whether currents are flowing "
        "in the national grid.",
        "Under severe conditions GICs can overheat transformers, and long transmission lines are the most exposed. "
        "The size of any effect depends on the storm's strength, the ground's conductivity and the network design, so "
        "the risk cannot be stated from the storm level alone.",
        "Operators follow their own procedures. ZINGSA's GIC monitor shows measurements where they are available, and "
        "this story will be updated if the storm strengthens or conditions change.",
    )
    return _story("infrastructure_gic", "infrastructure", 2 if f["storm"] >= 3 else 1,
                  "Solar Storm Prompts Increased Monitoring of Zimbabwe's Electricity Infrastructure", body, f=f,
                  sources=[NOAA, ZINGSA], links=[dict(label="View electricity network monitoring", url="/gic-monitor/")],
                  evidence=dict(storm=f["storm"], kp=f["kp"]), fingerprint=f"{f['storm']}")


def _t_forecast(f, cfg, outlook):
    days = [d for d in outlook["verified_international"]["days"] if d["max_kp"] >= cfg["forecast_watch_kp"]]
    if not days:
        return None
    lines = []
    for day in days:
        g1 = day["probabilities"].get("g1_percent")
        lines.append(f"{day['date']}: Kp up to {day['max_kp']:g}" + (f", G1 probability {g1:g}%" if g1 is not None else ""))
    present = (f"Geomagnetic activity is currently at Kp {f['kp']:g}, below storm level, so the forecast describes a "
               "change still to come." if f["kp"] is not None and not f["storm"] else
               f"A {_storm_text(f)} is already under way." if f["storm"] else
               "ZINGSA does not have a current Kp reading to compare with the forecast.")
    body = _five(
        "NOAA's Space Weather Prediction Center forecasts storm-level geomagnetic activity within 72 hours: "
        + "; ".join(lines) + f" (issued {_cat(days[0]['issued_utc'])}).",
        "NOAA's forecasters base these outlooks on solar observations, such as coronal mass ejections (clouds of "
        "solar plasma) and fast streams of solar wind, and on how these are expected to reach and couple with "
        "Earth's magnetic field. Storm levels are reached when that coupling is strong.",
        present,
        (outlook["conditional_local"]["statements"] or
         ["The effect on Zimbabwe cannot be forecast precisely from the international forecast alone."])[0],
        "NOAA expresses its confidence as probabilities, shown above where published, and revises the forecast as new "
        "observations arrive. This is an international forecast, not a prediction for Zimbabwe: ZINGSA does not "
        "publish a national TEC forecast because no validated Zimbabwe-specific model is available. Check ZINGSA's "
        "updates for what its stations measure.",
    )
    return _story("forecast_storm_watch", "forecast", 1, "NOAA Forecasts Storm-Level Geomagnetic Activity Within 72 Hours",
                  body, f=f, sources=[NOAA],
                  links=[dict(label="View NOAA's 3-day forecast", url="https://www.swpc.noaa.gov/products/3-day-forecast")],
                  evidence=dict(days=[(d["date"], d["max_kp"]) for d in days]),
                  fingerprint="|".join(f"{d['date']}:{d['max_kp']:g}" for d in days))


# Reviewed educational copy. These are general facts, never observations.
EDUCATION_TOPICS = {
    "cors_space_weather": (
        "Did You Know Zimbabwe's CORS Network Can Monitor Space Weather?",
        ["Zimbabwe's Continuously Operating Reference Stations (CORS) receive signals from navigation satellites "
         "around the clock. As those signals cross the ionosphere, the electrons they meet delay them slightly. "
         "Measuring that delay lets scientists estimate the total electron content (TEC) above each station.",
         "The same infrastructure that supports surveying, mapping and precision agriculture therefore also supports "
         "space weather science and public awareness."]),
    "what_is_tec": (
        "What Is Total Electron Content, and Why Does It Matter?",
        ["Total electron content (TEC) counts the free electrons in a column through the ionosphere. It is measured "
         "in TEC units (TECU), where 1 TECU is 10^16 electrons per square metre.",
         "Satellite navigation signals are delayed in proportion to TEC. Precision receivers correct for this delay, "
         "and a sudden change can make those corrections less accurate."]),
    "flare_arrival": (
        "How Fast Does a Solar Flare Reach Earth?",
        ["Light and X-rays from a solar flare travel at the speed of light and reach Earth in about eight minutes. "
         "They ionise the sunlit upper atmosphere and can disturb shortwave radio.",
         "Energetic particles and clouds of solar plasma take longer. Plasma clouds from the Sun usually take one to "
         "three days to arrive, which is why geomagnetic storms follow flares after a delay."]),
    "precision_users": (
        "Why Precision Users Care About the Ionosphere",
        ["A surveyor and a farmer using tractor guidance both rely on precise satellite timing.",
         "A phone and a survey receiver use satellite signals, but they need different levels of accuracy. A change "
         "in signal travel time matters more for precision mapping than for finding a street."]),
    "tec_and_irregularities": (
        "Does High Electron Content Mean GPS Signals Are Unreliable?",
        ["Electron content changes naturally with local time and season across Zimbabwe. A high TEC value alone "
         "does not establish that satellite navigation signals or positioning are unreliable.",
         "Rapid ionospheric variations and actual receiver performance need their own measurements. Surveyors "
         "and precision agriculture users should check their positioning solution when conditions change."]),
    "regional_differences": (
        "Why Northern Zimbabwe Can Record Higher Electron Content Than the South",
        ["Electron content varies naturally with the height of the Sun, the season, magnetic latitude and "
         "atmospheric processes, so different parts of Zimbabwe rarely show identical values.",
         "A higher reading in one region does not by itself indicate a geomagnetic storm. That is why ZINGSA compares "
         "each region with its own recent history instead of relying on a national average alone."]),
    "mining_magnetics": (
        "How Space Weather Affects Zimbabwe's Mining and Exploration Industry",
        ["Magnetic disturbances caused by solar activity can add unwanted variations to magnetic surveys used in "
         "mineral exploration.",
         "Quiet geomagnetic periods are generally better for sensitive surveys. Survey teams should rely on their "
         "own magnetic measurements alongside international geomagnetic indices."]),
    "global_vs_local": (
        "Why International Space Weather Forecasts Are Not Enough for Zimbabwe",
        ["Global forecasts describe solar and geomagnetic activity, but the ionosphere over Zimbabwe can respond "
         "differently from the global picture.",
         "Measurements from Zimbabwe's own CORS stations show what is actually happening overhead, which is why "
         "national observations complement international forecasts."]),
    "network_value": (
        "Zimbabwe's National Monitoring Network Delivers Value Beyond Navigation",
        ["CORS stations support precise positioning for surveying, mapping and agriculture. The same data also "
         "contributes to space weather monitoring, scientific research, infrastructure protection and public "
         "awareness."]),
}


def _t_education(f, cfg, recent):
    window = cfg["education_window_cat"]
    if not window[0] <= f["cat"].hour < window[1]:
        return None
    week = f["now"] - timedelta(days=7)
    done = [s for s in recent if s["template"] == "education" and (stamp(s["published_at"]) or week) > week]
    if len(done) >= cfg["education_per_week"]:
        return None
    latest = max((stamp(s["published_at"]) for s in recent if s["template"] == "education"), default=None)
    if latest and f["now"] - latest < timedelta(hours=cfg["education_min_gap_h"]):
        return None
    used = {s["evidence"].get("topic"): stamp(s["published_at"]) for s in recent if s["template"] == "education"}
    topic = min(EDUCATION_TOPICS, key=lambda name: used.get(name) or datetime.min.replace(tzinfo=timezone.utc))
    headline, body = EDUCATION_TOPICS[topic]
    return _story("education", "education", 0, headline, body, f=f, kind="scheduled",
                  key=f"education:{topic}:{f['cat'].date()}", sources=["ZINGSA Space Weather Education"],
                  visual=_network_visual(f["news"]), evidence=dict(topic=topic))


def _t_recovery(f, cfg, recent):
    if f["kp"] is None or f["storm"] or not f["assessable"] or f["national"].get("direction") or _flagged(f):
        return None
    cutoff = f["now"] - timedelta(hours=cfg["recovery_window_h"])
    hold = timedelta(minutes=cfg["recovery_hold_min"])
    # The disturbance must have been absent for the hold period, so one quiet reading is not a recovery.
    parents = [s for s in recent if s["template"] in ("storm_tec_enhancement", "negative_disturbance")
               and (stamp(s["published_at"]) or cutoff) >= cutoff
               and f["now"] - (stamp(s["last_seen"]) or f["now"]) >= hold
               and not any(r.get("key") == f"recovery:{s['id']}" for r in recent)]
    if not parents:
        return None
    parent = max(parents, key=lambda s: s["published_at"])
    storm = bool(parent["evidence"].get("storm") or parent["evidence"].get("after_storm"))
    percent = _deviation(f)
    body = _five(
        f"Electron content over Zimbabwe has returned to its usual range. This follows the story "
        f"\"{parent['headline']}\" published {_cat(parent['published_at'])}.",
        "After a disturbance, the upper atmosphere gradually restores its balance between producing and losing "
        "electrons as heating eases and winds and electric fields settle. That process can take hours, which is why "
        "ZINGSA waited for conditions to hold before calling the recovery.",
        f"ZINGSA's CORS stations now measure electron content within its recent typical range for this time of day "
        f"({percent:+.1f}% from typical across {f['national']['matched']} stations, assessed {_cat(f['latest'])}). "
        f"Global geomagnetic activity is now below storm level (Kp {f['kp']:g}).",
        "Positioning corrections should again behave as expected, and precision users can return to normal "
        "operations. Local effects at individual sites cannot be ruled out.",
        "Conditions can change again, particularly if further solar activity arrives, and ZINGSA continues to monitor.",
    )
    return _story("recovery", "tec", 1,
                  "Zimbabwe's Upper Atmosphere Returns to Normal After "
                  + ("Solar Storm" if storm else "Atmospheric Disturbance"), body, f=f, kind="once",
                  key=f"recovery:{parent['id']}", parent=parent["id"], sources=[ZINGSA, NOAA],
                  visual=_tec_visual(f), evidence=dict(percent=percent, parent=parent["id"], kp=f["kp"]))


def _t_daily(f, cfg, today):
    if f["cat"].hour < cfg["daily_hour_cat"]:
        return None
    answers = today["answers"]
    items = {item["key"]: item["status"] for item in today["items"]}
    body = _five(
        answers["international"],
        "Space weather starts at the Sun. Solar activity and the solar wind set how strongly Earth's magnetic field is "
        "disturbed, and Zimbabwe's ionosphere also varies naturally with the time of day, the season and latitude, so "
        "both are weighed together.",
        " ".join([answers["zimbabwe"]] + [i["detail"] for i in today["items"]
                                         if i["key"] in ("daytime", "nighttime") and i["status"] != PENDING]),
        answers["meaning"] + (f" Infrastructure: {items['infrastructure']}" if items.get("infrastructure") else ""),
        " ".join([items.get("outlook") or PENDING, items["agriculture"], items["surveying"].rstrip(".") + ".",
                  "Magnetic surveys require local magnetic checks. " + items["mining"] + "."]),
    )
    day = f["cat"].date()
    return _story("daily_summary", "today", 0, f"Zimbabwe Space Weather Today: {day.day} {day.strftime('%B %Y')}", body, f=f,
                  kind="scheduled", key=f"daily:{day}", sources=[NOAA, ZINGSA], visual=_tec_visual(f),
                  preview=answers["zimbabwe"], evidence=dict(items={i["key"]: i["status"] for i in today["items"]}))


def _t_weekly(f, cfg, recent):
    cat = f["cat"]
    # Due from the configured weekday and hour until the end of that ISO week; the week key prevents repeats.
    if (cat.weekday(), cat.hour) < (cfg["weekly_weekday"], cfg["weekly_hour_cat"]):
        return None
    lines, days = [], 0
    for band in BANDS:
        values = [d[band] for d in f["weekly"] if numeric(d.get(band))]
        days = max(days, len(values))
        if len(values) >= cfg["weekly_min_days"]:
            lines.append(f"{band} stations averaged {sum(values) / len(values):+.1f} TECU relative to the reference "
                         f"over {len(values)} reporting days.")
    if days < cfg["weekly_min_days"] or not lines:
        return None
    week = f["now"] - timedelta(days=7)
    events = [s for s in recent if s["kind"] == "event" and (stamp(s["published_at"]) or week) > week]
    names = sorted({s["headline"] for s in events})
    year, number, _ = cat.isocalendar()
    body = _five(
        (f"ZINGSA published {len(events)} event {'story' if len(events) == 1 else 'stories'} this week: "
         + "; ".join(names) + ".") if events else "ZINGSA published no event stories this week.",
        "Electron content over Zimbabwe changes with the Sun's position, the season and space weather. Each station "
        "is therefore compared with its own readings for the same hour on recent days, so a difference shows a change "
        "from its normal pattern rather than from other stations.",
        "Average difference of ZINGSA station TEC from its same-time reference over the past seven days. "
        + " ".join(lines),
        "Averages that stay close to zero would mean the ionosphere behaved as usual for the week, which is the "
        "condition precision positioning corrections assume. Station means carry equal weight and do not measure the share of "
        "Zimbabwe covered.",
        "ZINGSA will publish the next review next week, and reports significant changes as they are measured.",
    )
    return _story("weekly_review", "tec", 0, "Zimbabwe Space Weather Review: The Past Seven Days", body, f=f,
                  kind="scheduled", key=f"week:{year}-W{number:02d}", sources=[ZINGSA], visual=None,
                  evidence=dict(days=days))


TEMPLATES = (_t_solar, _t_opposing, _t_provincial, _t_fast_wind, _t_storm_enhancement, _t_contrast, _t_local_quiet, _t_regional_enhancement_quiet,
             _t_stable, _t_negative, _t_infrastructure)


def assess(bulletin: dict, now: datetime, recent: list | None = None, cfg: dict | None = None) -> dict:
    """Measured summary, outlook and the stories the current data supports."""
    cfg = cfg or policy()
    recent = recent or []
    news = bulletin.get("public_news")
    f = build_facts(bulletin, news, now, cfg)
    outlook = build_outlook(bulletin, f)
    today = build_today(bulletin, f, outlook)
    candidates = []
    if news:
        for template in TEMPLATES:
            if template in (_t_local_quiet, _t_regional_enhancement_quiet, _t_negative) and any(
                    c and c["template"] == "opposing_regions" for c in candidates):
                continue
            candidates.append(template(f, cfg))
        candidates.append(_t_forecast(f, cfg, outlook))
        candidates.append(_t_recovery(f, cfg, recent))
        candidates.append(_t_daily(f, cfg, today))
        candidates.append(_t_weekly(f, cfg, recent))
        candidates.append(_t_education(f, cfg, recent))
    return dict(today=today, outlook=outlook, candidates=[c for c in candidates if c])


# ------------------------------------------------------------------- stores

class NewsStore:
    """Story persistence. Subclasses implement ``list`` and ``save``."""

    def list(self, limit: int = 300) -> list[dict]:
        raise NotImplementedError

    def save(self, story: dict) -> bool:
        raise NotImplementedError

    def get_by_key(self, key: str):
        return next((s for s in self.list() if s["key"] == key), None)

    def latest_for_template(self, template: str):
        return next((s for s in self.list() if s["template"] == template), None)

    def open_for_template(self, template: str):
        return next((s for s in self.list() if s["template"] == template and s["status"] == "open"), None)


class MemoryNewsStore(NewsStore):
    def __init__(self):
        self.rows: dict[str, dict] = {}

    def list(self, limit: int = 300):
        rows = sorted(self.rows.values(), key=lambda s: s["published_at"], reverse=True)
        return [json.loads(json.dumps(row)) for row in rows[:limit]]

    def save(self, story):
        if story["id"] not in self.rows and any(s["key"] == story["key"] for s in self.rows.values()):
            return False
        self.rows[story["id"]] = json.loads(json.dumps(story))
        return True


# ------------------------------------------------------------------- policy

def _new_story(candidate: dict, now: datetime, key: str, parent_id: str | None = None) -> dict:
    stamp_now = now.isoformat()
    story = {k: v for k, v in candidate.items() if k != "parent_key"}
    story.update(id=uuid.uuid4().hex[:16], key=key, status="open", version=1, published_at=stamp_now,
                 updated_at=stamp_now, last_seen=stamp_now, resolved_at=None, parent_id=parent_id,
                 updates=[], kind=candidate["kind"])
    return story


def apply_policy(candidates: list, store: NewsStore, now: datetime, cfg: dict | None = None) -> dict:
    """Publish, update, supersede or suppress candidates according to the publication policy."""
    cfg = cfg or policy()
    result = dict(published=[], updated=[], suppressed=[], resolved=[])
    present = set()
    for cand in sorted(candidates, key=lambda c: -c["severity"]):
        template = cand["template"]
        if cand["kind"] in ("scheduled", "once"):
            if store.get_by_key(cand["key"]):
                result["suppressed"].append(dict(template=template, reason="already_published"))
                continue
            story = _new_story(cand, now, cand["key"], cand.get("parent_key"))
            story["status"] = "closed"
            if store.save(story):
                result["published"].append(story["id"])
                parent = cand.get("parent_key") and next((s for s in store.list() if s["id"] == cand["parent_key"]), None)
                if parent and parent["status"] == "open":
                    parent.update(status="resolved", resolved_at=now.isoformat())
                    parent["updates"].append(dict(at=now.isoformat(), note="Resolved; see recovery story."))
                    store.save(parent)
                    result["resolved"].append(parent["id"])
            else:
                result["suppressed"].append(dict(template=template, reason="already_published"))
            continue
        present.add(template)
        open_story = store.open_for_template(template)
        if open_story is None:
            interval = timedelta(hours=cfg["min_interval_h"].get(cand["category"], 3))
            recent_category = [s for s in store.list(60) if s["category"] == cand["category"] and s["kind"] == "event"]
            newest = max((stamp(s["published_at"]) for s in recent_category), default=None)
            if cand["severity"] < 3 and newest and now - newest < interval:
                result["suppressed"].append(dict(template=template, reason="minimum_interval"))
                continue
            key = f"{template}:{now.strftime('%Y%m%dT%H%M')}"
            story = _new_story(cand, now, key)
            if store.save(story):
                result["published"].append(story["id"])
            else:
                result["suppressed"].append(dict(template=template, reason="duplicate_key"))
            continue
        open_story["last_seen"] = now.isoformat()
        if cand["severity"] > open_story["severity"]:
            story = _new_story(cand, now, f"{template}:{now.strftime('%Y%m%dT%H%M')}", open_story["id"])
            if store.save(story):
                open_story.update(status="superseded", resolved_at=now.isoformat())
                open_story["updates"].append(dict(at=now.isoformat(), note="Escalated; see follow-up story."))
                store.save(open_story)
                result["published"].append(story["id"])
            continue
        age = now - (stamp(open_story["updated_at"]) or now)
        if cand["fingerprint"] != open_story["fingerprint"] and age >= timedelta(minutes=cfg["update_interval_min"]):
            for field in ("headline", "preview", "body", "sources", "visual", "evidence", "fingerprint",
                          "reading_minutes", "links", "categories", "sections"):
                open_story[field] = cand[field]
            open_story["severity"] = max(open_story["severity"], cand["severity"])
            open_story["version"] += 1
            open_story["updated_at"] = now.isoformat()
            open_story["updates"].append(dict(at=now.isoformat(), note="Updated with the latest measurements."))
            store.save(open_story)
            result["updated"].append(open_story["id"])
        else:
            store.save(open_story)
            result["suppressed"].append(dict(template=template, reason="unchanged"))
    for story in store.list():
        if story["status"] != "open" or story["kind"] != "event" or story["template"] in present:
            continue
        seen = stamp(story["last_seen"]) or now
        if now - seen >= timedelta(minutes=cfg["resolve_after_min"]):
            story.update(status="resolved", resolved_at=now.isoformat())
            story["updates"].append(dict(at=now.isoformat(), note="Condition no longer measured; story closed."))
            store.save(story)
            result["resolved"].append(story["id"])
    return result


def run_publication(bulletin: dict, store: NewsStore, now: datetime | None = None, cfg: dict | None = None) -> dict:
    """One scheduled cycle: assess measured conditions, then apply the publication policy."""
    now = now or datetime.now(timezone.utc)
    cfg = cfg or policy()
    if not bulletin.get("public_news"):
        return dict(ok=False, reason="assessment_unavailable")
    assessed = assess(bulletin, now, store.list(), cfg)
    result = apply_policy(assessed["candidates"], store, now, cfg)
    return dict(ok=True, evaluated=[c["template"] for c in assessed["candidates"]], **result)


def live_view(candidates: list, now: datetime) -> list[dict]:
    """Event stories the current data supports, shown before they are archived. They carry status 'live'."""
    views = []
    for cand in candidates:
        if cand["kind"] != "event":
            continue
        story = _new_story(cand, now, cand["key"] or f"live:{cand['template']}")
        story.update(id=f"live-{cand['template']}", status="live")
        views.append(public_view(story))
    return views


def public_view(story: dict) -> dict:
    """Fields the public page needs."""
    keys = ("id", "key", "template", "category", "categories", "severity", "status", "headline", "preview", "body",
            "sections", "sources", "visual", "reading_minutes", "analysis_url", "links", "published_at", "updated_at", "version",
            "parent_id", "updates")
    return {k: story.get(k) for k in keys}
