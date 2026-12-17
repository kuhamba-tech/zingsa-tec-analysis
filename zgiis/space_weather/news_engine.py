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
        local_fresh=local_fresh, assessable=assessable, national=national, regions=regions,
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
            if r["assessable"] and r["direction"] and (sign is None or r["direction"] == sign)]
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
             detail="Compared with the same time on recent days" if deviation is not None else None,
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
    international = (f"Solar X-ray activity: {solar_status}. Global magnetic activity: {geo_status}."
                     if f["flux_level"] or f["kp"] is not None else f"International conditions: {UNAVAILABLE}.")
    zimbabwe = (f"Zimbabwe's ionosphere is {iono.lower()}" +
                (f" ({deviation:+.1f}% from typical for this time of day)." if deviation is not None else ".")
                if iono != PENDING else f"Zimbabwe's ionospheric status: {PENDING}.")
    return dict(assessed=f["assessed"], updated=f["now"].isoformat(), items=items,
                answers=dict(international=international, zimbabwe=zimbabwe, meaning=_gnss_text(f)))


# ----------------------------------------------------------------- stories

def _story(template, category, severity, headline, body, *, f, sources, visual=None, evidence=None,
           fingerprint="", kind="event", also=(), key=None, preview=None, links=None, parent=None):
    body = [paragraph for paragraph in body if paragraph]
    return dict(
        template=template, category=category, categories=[category, *also], severity=severity, kind=kind,
        key=key, headline=headline, preview=preview or body[0], body=body, sources=list(sources),
        visual=visual, evidence=evidence or {}, fingerprint=fingerprint, reading_minutes=_minutes(body),
        analysis_url=ANALYSIS_URL, links=links or [], parent_key=parent,
    )


NOAA, ZINGSA, SDO = "NOAA SWPC", "ZINGSA National CORS Network", "NASA SDO / GSFC"


def _t_solar(f, cfg):
    m, x = f["m_percent"], f["x_percent"]
    if m is None or x is None or not (m >= cfg["flare_m_percent"] or x >= cfg["flare_x_percent"]):
        return None
    body = [
        f"NOAA's Space Weather Prediction Center gives a {m:g}% chance of M-class flares and a {x:g}% chance of "
        f"X-class flares in its latest forecast (issued {_cat(f['flare_issue'])})."
        + (f" {f['active_regions']:g} sunspot regions currently face Earth." if f["active_regions"] is not None else "")
        + (f" The latest GOES X-ray reading is at {f['flux_level']}." if f["flux_level"] else ""),
        "Radiation from a solar flare reaches Earth in about eight minutes and can disturb shortwave (HF) radio "
        "on the sunlit side of the planet. Whether a flare also affects the ionosphere above Zimbabwe depends on its "
        "strength and on the time of day.",
        _zim_line(f),
    ]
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
    body = [
        f"Global monitors report a {_storm_text(f)}.",
        f"ZINGSA's CORS stations measure electron content about {_pct(percent)} above its recent typical level for "
        f"this time of day, averaged over {f['national']['matched']} of {f['total']} stations{where} "
        f"(assessed {_cat(f['latest'])}). The two observations coincide; this analysis does not prove one caused the other.",
        "Higher electron content changes the delay of satellite navigation signals. High-precision users such as "
        "surveyors, precision farmers and construction teams should check the quality of their positioning "
        "solutions. ZINGSA cannot confirm positioning errors from these measurements alone.",
        "ZINGSA continues to monitor conditions and will update this story.",
    ]
    powerful = "Powerful " if f["storm"] >= 3 else ""
    return _story("storm_tec_enhancement", "tec", 3 if f["storm"] >= 3 else 2,
                  f"{powerful}Geomagnetic Storm Coincides With Atmospheric Changes Over Zimbabwe", body, f=f,
                  sources=[NOAA, ZINGSA], visual=_tec_visual(f), also=("gnss",),
                  evidence=dict(storm=f["storm"], kp=f["kp"], percent=percent, matched=f["national"]["matched"]),
                  fingerprint=f"{f['storm']}:{round(percent / 5)}:" + ",".join(b for b, _ in raised))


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
    body = [
        f"{high} stations averaged {a:.1f} TECU against {b:.1f} TECU for {low.lower()} stations, "
        f"{a - b:.1f} TECU or {100 * (a - b) / b:.0f}% higher (assessed {_cat(f['latest'])}).",
        f"International geomagnetic activity is below storm level (Kp {f['kp']:g}), so the difference may reflect natural "
        "variation, including the time of day and the latitude of each station. ZINGSA has not established a "
        "storm-related disturbance.",
        "The live TEC map shows every reporting station.",
    ]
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
    body = [
        f"After sunset, ZINGSA stations in {_place(band)} measured electron content {_pct(row['percent'])} above their "
        f"recent typical level for this time of day (assessed {_cat(f['latest'])}).",
        f"International geomagnetic activity is quiet (Kp {f['kp']:g}), so the cause has not been established.",
        "High-precision GNSS users should monitor positioning quality. ZINGSA cannot confirm positioning errors "
        "from electron content alone.",
    ]
    return _story("local_disturbance_quiet", "tec", 2, "Unusual Nighttime Atmospheric Activity Detected Over Zimbabwe",
                  body, f=f, sources=[ZINGSA, NOAA], visual=_tec_visual(f), also=("gnss",),
                  evidence=dict(region=band, percent=row["percent"], kp=f["kp"]),
                  fingerprint=f"{band}:{round(row['percent'] / 5)}")


def _t_stable(f, cfg):
    if not (f["storm"] and f["assessable"]) or f["national"].get("direction") or _flagged(f):
        return None
    percent = _deviation(f)
    powerful = "Powerful Global Solar Storm" if f["storm"] >= 3 else "Global Geomagnetic Storm"
    body = [
        f"Global monitors report a {_storm_text(f)}.",
        f"ZINGSA's CORS stations measure electron content within its recent typical range for this time of day "
        f"({percent:+.1f}% from typical across {f['national']['matched']} stations, assessed {_cat(f['latest'])}). "
        "No significant local TEC disturbance was detected in this assessment.",
        "A global storm does not always disturb the ionosphere above Zimbabwe, and conditions can change, so ZINGSA "
        "continues to monitor.",
    ]
    return _story("stable_during_storm", "tec", 1,
                  f"Zimbabwe's Upper Atmosphere Remains Stable Despite {powerful}", body, f=f,
                  sources=[NOAA, ZINGSA], visual=_tec_visual(f),
                  evidence=dict(storm=f["storm"], kp=f["kp"], percent=percent),
                  fingerprint=f"{f['storm']}")


def _t_negative(f, cfg):
    lowered = _flagged(f, -1)
    if not lowered:
        return None
    band, row = lowered[0]
    after_storm = bool(f["recent_storm"]) and f["storm"] == 0 and f["kp"] is not None
    where = "Zimbabwe" if f["national"].get("direction", 0) < 0 else _place(band)
    body = [
        f"Electron content over {where} is {_pct(row['percent'])} below its recent typical level for this time of day "
        f"(assessed {_cat(f['latest'])}), a negative ionospheric disturbance.",
        (f"The decrease follows the geomagnetic storm recorded at {_cat(f['recent_storm'])} and coincides with the "
         "global recovery phase. Ionospheric depletions can take longer to recover than Earth's magnetic environment."
         if after_storm else
         ("A geomagnetic storm is under way" + (f" (Kp {f['kp']:g})" if f["kp"] is not None else "") + "; the cause of "
          "the decrease has not been established." if f["storm"] else
          "No concurrent global geomagnetic storm is reported, so the cause has not been established.")),
        "Departures from typical electron content in either direction can affect positioning corrections. ZINGSA "
        "cannot confirm positioning errors from electron content alone.",
    ]
    return _story("negative_disturbance", "tec", 2,
                  f"Electron Content Drops Across {_place(band).title() if where != 'Zimbabwe' else 'Zimbabwe'}"
                  + (" Following Solar Storm" if after_storm else ""), body, f=f,
                  sources=[ZINGSA, NOAA], visual=_tec_visual(f), also=("gnss",),
                  evidence=dict(region=band, percent=row["percent"], after_storm=after_storm),
                  fingerprint=f"{band}:{round(row['percent'] / 5)}:{int(after_storm)}")


def _t_infrastructure(f, cfg):
    if not f["storm"]:
        return None
    body = [
        "Geomagnetic storms can induce electric currents in long conductors such as power lines and pipelines. "
        "These geomagnetically induced currents (GICs) can heat transformers under severe conditions.",
        f"Global monitors currently report a {_storm_text(f)}. ZINGSA has not confirmed disruptions to Zimbabwe's "
        "electricity infrastructure from the information available to it.",
        "Operators follow their own procedures. ZINGSA's GIC monitor shows measurements where they are available.",
    ]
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
    body = [
        "NOAA's Space Weather Prediction Center forecasts storm-level geomagnetic activity within 72 hours: "
        + "; ".join(lines) + f" (issued {_cat(days[0]['issued_utc'])}).",
        "Forecast confidence is expressed by NOAA as probabilities, shown above where published. This is an "
        "international forecast, not a prediction for Zimbabwe.",
        outlook["conditional_local"]["statements"][0] if outlook["conditional_local"]["statements"] else "",
        "ZINGSA does not publish a national TEC forecast because no validated Zimbabwe-specific model is available.",
    ]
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
    body = [
        f"ZINGSA's CORS stations now measure electron content within its recent typical range for this time of day "
        f"({percent:+.1f}% from typical across {f['national']['matched']} stations, assessed {_cat(f['latest'])}).",
        f"This follows the story \"{parent['headline']}\" published {_cat(parent['published_at'])}. "
        f"Global geomagnetic activity is now below storm level (Kp {f['kp']:g}).",
        "Conditions can change again, and ZINGSA continues to monitor.",
    ]
    return _story("recovery", "tec", 1,
                  "Zimbabwe's Upper Atmosphere Returns to Normal After "
                  + ("Solar Storm" if storm else "Atmospheric Disturbance"), body, f=f, kind="once",
                  key=f"recovery:{parent['id']}", parent=parent["id"], sources=[ZINGSA, NOAA],
                  visual=_tec_visual(f), evidence=dict(percent=percent, parent=parent["id"], kp=f["kp"]))


def _t_daily(f, cfg, today):
    if f["cat"].hour < cfg["daily_hour_cat"]:
        return None
    answers = today["answers"]
    body = [
        f"What is happening internationally? {answers['international']}",
        f"How is Zimbabwe responding? {answers['zimbabwe']}",
        f"What does it mean for you? {answers['meaning']}",
    ] + [f"{item['label']}: {item['status']}" for item in today["items"] if item["key"] in ("outlook", "infrastructure")]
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
    body = ["Average difference of ZINGSA station TEC from its same-time reference over the past seven days. "
            + " ".join(lines),
            (f"ZINGSA published {len(events)} event {'story' if len(events) == 1 else 'stories'} this week: "
             + "; ".join(names) + ".") if events else "ZINGSA published no event stories this week.",
            "Station means carry equal weight and do not measure the share of Zimbabwe covered."]
    return _story("weekly_review", "tec", 0, "Zimbabwe Space Weather Review: The Past Seven Days", body, f=f,
                  kind="scheduled", key=f"week:{year}-W{number:02d}", sources=[ZINGSA], visual=None,
                  evidence=dict(days=days))


TEMPLATES = (_t_solar, _t_storm_enhancement, _t_contrast, _t_local_quiet, _t_stable, _t_negative, _t_infrastructure)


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
                          "reading_minutes", "links", "categories"):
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
            "sources", "visual", "reading_minutes", "analysis_url", "links", "published_at", "updated_at", "version",
            "parent_id", "updates")
    return {k: story.get(k) for k in keys}
