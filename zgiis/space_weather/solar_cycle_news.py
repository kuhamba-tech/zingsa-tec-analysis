"""Solar Cycle News editions for Slack #space-weather-news.

Two CAT editions share NOAA SWPC observed/predicted indices and the official
progression graphic (sunspot + F10.7 panels):

- ``solar_cycle_brief`` — 10:00 CAT technical / storm-threat update
- ``solar_cycle_public`` — 14:00 CAT public explainer (Earth & Zimbabwe)

Values are never invented — if observations or predictions are missing, those
figures are omitted.
"""
from __future__ import annotations

import logging
from calendar import month_name
from datetime import datetime, timezone
from typing import Any

try:
    import requests

    _REQUESTS_OK = True
except ImportError:
    _REQUESTS_OK = False

from zgiis.space_weather.hourly_bulletin import CAT, NEWS_URL

log = logging.getLogger(__name__)

PROGRESSION_BASE = (
    "https://www.ngdc.noaa.gov/stp/space-weather/swpc-products/solar_cycle_progression"
)
SWPC_PROGRESSION_PAGE = "https://www.spaceweather.gov/products/solar-cycle-progression"
DASHBOARD_URL = "https://zingsa-gnss-tec.vercel.app/space-weather/"
_HEADERS = {"User-Agent": "ZGIIS/1.0 (Zimbabwe space-weather solar-cycle news)"}

EDITION_BRIEF = "solar_cycle_brief"
EDITION_PUBLIC = "solar_cycle_public"
DEFAULT_SLOT_EDITIONS = {
    "10:00": EDITION_BRIEF,
    "14:00": EDITION_PUBLIC,
}


def edition_for_cat_slot(cat_slot: str | None) -> str:
    """Map a CAT ``HH:MM`` slot to a solar-cycle edition key."""
    slot = str(cat_slot or "").strip()
    return DEFAULT_SLOT_EDITIONS.get(slot, EDITION_BRIEF)


def _ssn_shortfall_percent(observed: float | None, predicted: float | None) -> int | None:
    if observed is None or predicted is None:
        return None
    try:
        obs = float(observed)
        pred = float(predicted)
    except (TypeError, ValueError):
        return None
    if pred <= 0 or obs > pred:
        return None
    return int(round((1.0 - obs / pred) * 100))


def _fmt_num(value: float | None, digits: int = 1) -> str | None:
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    text = f"{number:.{digits}f}".rstrip("0").rstrip(".")
    return text or "0"


def _month_label(tag: str) -> str:
    """Convert YYYY-MM to 'October 2026'."""
    try:
        year = int(tag[:4])
        month = int(tag[5:7])
        return f"{month_name[month]} {year}"
    except (TypeError, ValueError, IndexError, KeyError):
        return tag


def _candidate_month_tags(now: datetime | None = None) -> list[str]:
    instant = now or datetime.now(timezone.utc)
    year, month = instant.year, instant.month
    tags: list[str] = []
    for _ in range(14):
        tags.append(f"{year:04d}-{month:02d}")
        month -= 1
        if month < 1:
            month = 12
            year -= 1
    return tags


def resolve_progression_assets(
    *, now: datetime | None = None, session: Any | None = None
) -> dict[str, Any]:
    """Find the latest NOAA cycle_update PNG and matching predicted JSON month."""
    if not _REQUESTS_OK:
        return {"ok": False, "detail": "requests unavailable"}
    client = session or requests
    for tag in _candidate_month_tags(now):
        year, month = tag[:4], tag[5:7]
        png_url = f"{PROGRESSION_BASE}/{year}/cycle_update_{year}_{month}.png"
        pred_url = f"{PROGRESSION_BASE}/{year}/predicted-solar-cycle_{year}_{month}.json"
        try:
            head = client.head(png_url, timeout=12, headers=_HEADERS, allow_redirects=True)
            if getattr(head, "status_code", 0) != 200:
                # Some hosts reject HEAD; fall back to a tiny GET range.
                get = client.get(png_url, timeout=20, headers=_HEADERS, stream=True)
                status = getattr(get, "status_code", 0)
                try:
                    get.close()
                except Exception:
                    pass
                if status != 200:
                    continue
        except Exception:
            continue
        predicted_row: dict[str, Any] | None = None
        try:
            response = client.get(pred_url, timeout=20, headers=_HEADERS)
            if getattr(response, "status_code", 0) == 200:
                rows = response.json()
                if isinstance(rows, list):
                    for row in rows:
                        if isinstance(row, dict) and str(row.get("time-tag") or "") == tag:
                            predicted_row = row
                            break
        except Exception:
            log.debug("Solar-cycle predicted JSON unavailable for %s", tag, exc_info=True)
        return {
            "ok": True,
            "time_tag": tag,
            "png_url": png_url,
            "predicted_url": pred_url,
            "predicted": predicted_row,
            "source_page": SWPC_PROGRESSION_PAGE,
        }
    return {"ok": False, "detail": "no NOAA cycle_update PNG found"}


def latest_observed_indices(indices: dict[str, Any] | None = None) -> dict[str, Any]:
    """Latest monthly SSN / F10.7 from the verified indices series."""
    if indices is None:
        from zgiis.space_weather.solar_cycle_indices import build_solar_cycle_indices

        indices = build_solar_cycle_indices(start_year=2019)
    points = list(indices.get("points") or [])
    latest_ssn = next((p for p in reversed(points) if p.get("ssn") is not None), None)
    latest_f107 = next((p for p in reversed(points) if p.get("f107") is not None), None)
    # Prefer a shared month when both exist for that tag.
    shared = None
    if latest_ssn and latest_f107 and latest_ssn.get("time_tag") == latest_f107.get("time_tag"):
        shared = latest_ssn
    elif latest_ssn:
        tag = latest_ssn.get("time_tag")
        match = next((p for p in reversed(points) if p.get("time_tag") == tag), latest_ssn)
        shared = match
    elif latest_f107:
        shared = latest_f107
    return {
        "mode": indices.get("mode"),
        "updated_utc": indices.get("updated_utc"),
        "time_tag": (shared or {}).get("time_tag"),
        "ssn": (shared or {}).get("ssn") if shared else None,
        "f107": (shared or {}).get("f107") if shared else None,
        "ssn_point": latest_ssn,
        "f107_point": latest_f107,
        "source": indices.get("source"),
    }


def _predicted_for_month(tag: str, *, release_tag: str | None = None) -> dict[str, Any] | None:
    """Load predicted SSN / F10.7 for ``YYYY-MM`` from the NOAA release JSON."""
    if not _REQUESTS_OK or len(tag) < 7:
        return None
    year = tag[:4]
    months = [tag[5:7]]
    if release_tag and len(release_tag) >= 7 and release_tag[5:7] not in months:
        months.append(release_tag[5:7])
    for month in months:
        url = f"{PROGRESSION_BASE}/{year}/predicted-solar-cycle_{year}_{month}.json"
        try:
            response = requests.get(url, timeout=20, headers=_HEADERS)
            if response.status_code != 200:
                continue
            rows = response.json()
            if not isinstance(rows, list):
                continue
            for row in rows:
                if isinstance(row, dict) and str(row.get("time-tag") or "") == tag:
                    return row
        except Exception:
            log.debug("Predicted solar-cycle JSON miss for %s", url, exc_info=True)
    return None


def build_solar_cycle_update_payload(
    *, now: datetime | None = None, indices: dict[str, Any] | None = None
) -> dict[str, Any]:
    """Assemble observed + predicted figures and the progression graphic URL."""
    observed = latest_observed_indices(indices)
    assets = resolve_progression_assets(now=now)
    obs_tag = observed.get("time_tag")
    release_tag = assets.get("time_tag") if assets.get("ok") else None
    predicted = None
    if obs_tag:
        predicted = _predicted_for_month(str(obs_tag), release_tag=str(release_tag) if release_tag else None)
    if predicted is None and assets.get("ok") and isinstance(assets.get("predicted"), dict):
        predicted = assets["predicted"]

    pred_tag = str((predicted or {}).get("time-tag") or "") or None
    return {
        "ok": bool(observed.get("ssn") is not None or observed.get("f107") is not None),
        "observed": observed,
        "predicted_ssn": (predicted or {}).get("predicted_ssn"),
        "predicted_f107": (predicted or {}).get("predicted_f10.7"),
        "predicted_time_tag": pred_tag,
        "progression_png_url": assets.get("png_url") if assets.get("ok") else None,
        "progression_time_tag": assets.get("time_tag") if assets.get("ok") else None,
        "source_page": SWPC_PROGRESSION_PAGE,
        "assets": assets,
    }


def _script_common_figures(data: dict[str, Any]) -> dict[str, Any]:
    observed = data.get("observed") or {}
    obs_tag = observed.get("time_tag")
    ssn_val = observed.get("ssn")
    pred_ssn_val = data.get("predicted_ssn")
    return {
        "observed": observed,
        "obs_tag": obs_tag,
        "month_text": _month_label(obs_tag) if obs_tag else None,
        "ssn": _fmt_num(ssn_val, 1),
        "f107": _fmt_num(observed.get("f107"), 2),
        "pred_ssn": _fmt_num(pred_ssn_val, 1),
        "pred_f107": _fmt_num(data.get("predicted_f107"), 1),
        "ssn_shortfall_pct": _ssn_shortfall_percent(ssn_val, pred_ssn_val),
    }


def build_solar_cycle_update_script(
    payload: dict[str, Any] | None = None,
    *,
    issued_at: datetime | None = None,
) -> str:
    """Render the 10:00 CAT solar-cycle brief (storm-threat) broadcast script."""
    data = payload or build_solar_cycle_update_payload()
    instant = issued_at or datetime.now(tz=CAT)
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=timezone.utc)
    local = instant.astimezone(CAT)
    date_line = f"{local.day} {local.strftime('%B %Y')}"
    figs = _script_common_figures(data)
    ssn, month_text, pred_ssn = figs["ssn"], figs["month_text"], figs["pred_ssn"]
    f107, pred_f107 = figs["f107"], figs["pred_f107"]

    ssn_sentence = (
        f"The latest solar cycle progression charts indicate that the monthly average sunspot number "
        f"declined to {ssn} in {month_text}, compared with a predicted value of {pred_ssn}."
        if ssn and month_text and pred_ssn
        else (
            f"The latest solar cycle progression charts indicate that the monthly average sunspot number "
            f"was {ssn} in {month_text}."
            if ssn and month_text
            else "The latest solar cycle progression charts continue to show declining sunspot activity "
            "as Solar Cycle 25 moves past its peak."
        )
    )
    if ssn and month_text and pred_ssn:
        ssn_sentence += (
            " This represents one of the lowest levels of solar activity since the Sun began becoming "
            "more active in late 2021."
        )

    flux_sentence = (
        f"Solar radio flux, another important indicator of solar activity, also declined to {f107} "
        f"solar flux units, compared with a predicted value of {pred_f107}."
        if f107 and pred_f107
        else (
            f"Solar radio flux, another important indicator of solar activity, was measured at {f107} "
            f"solar flux units."
            if f107
            else "Solar radio flux continues to be monitored as an indicator of overall solar activity."
        )
    )

    lines = [
        "☀️ ZINGSA SPACE WEATHER NEWS",
        "",
        "THE SUN IS SLOWING DOWN — BUT THE STORM THREAT IS NOT OVER",
        "",
        f"📅 {date_line}",
        "",
        "Monitoring the Sun. Understanding Earth. Protecting Zimbabwe.",
        "",
        "The Sun is gradually entering a quieter phase of its approximately 11-year solar cycle, "
        "following a period of heightened solar activity.",
        "",
        ssn_sentence,
        "",
        flux_sentence,
        "",
        "These observations are consistent with Solar Cycle 25 progressing towards solar minimum.",
        "",
        "☀️ DOES THIS MEAN SOLAR STORMS ARE OVER?",
        "",
        "Not necessarily.",
        "",
        "Although the number of sunspots is decreasing, the Sun remains capable of producing powerful "
        "solar flares and enormous eruptions of solar material known as coronal mass ejections (CMEs).",
        "",
        "Some of the most powerful solar storms in history have occurred during the declining phase of "
        "a solar cycle.",
        "",
        "While frequent solar eruptions may become less common, individual events could still produce "
        "significant disturbances on Earth.",
        "",
        "🌬️ CORONAL HOLES ARE BECOMING INCREASINGLY IMPORTANT",
        "",
        "As sunspot activity declines, scientists expect coronal holes to become an increasingly "
        "important source of geomagnetic disturbances.",
        "",
        "Coronal holes appear as dark regions in the Sun's outer atmosphere. They allow fast-moving "
        "streams of electrically charged particles to escape into space.",
        "",
        "When these particles reach Earth, they can interact with our planet's magnetic field, "
        "producing geomagnetic disturbances and changes in the upper atmosphere.",
        "",
        "Some coronal holes can survive for several solar rotations, potentially exposing Earth to "
        "recurring high-speed solar wind streams approximately every 27 days.",
        "",
        "In other words, space weather activity is not coming to an end. It is changing in nature.",
        "",
        "🇿🇼 WHAT DOES THIS MEAN FOR ZIMBABWE?",
        "",
        "Although declining solar activity may generally result in lower background electron content "
        "in the upper atmosphere, occasional solar storms and high-speed solar wind streams can still "
        "disturb the ionosphere above Zimbabwe.",
        "",
        "Through its national network of Continuously Operating Reference Stations (CORS), ZINGSA "
        "continues monitoring these changes and their potential effects on:",
        "",
        "📱 Mobile phones and navigation: Significant ionospheric disturbances can affect location "
        "accuracy, vehicle tracking and satellite navigation services.",
        "",
        "📐 Surveyors and engineers: Rapid changes in electron content can affect high-precision "
        "positioning, RTK convergence and the stability of surveying measurements.",
        "",
        "🌱 Farmers: Satellite-guided tractors and agricultural machinery may experience reduced "
        "positioning accuracy during disturbed ionospheric conditions.",
        "",
        "📡 Telecommunications: Powerful solar eruptions can interfere with radio communications, "
        "satellite signals and satellite-dependent internet connectivity.",
        "",
        "⚡ Electricity transmission: Strong geomagnetic storms can induce unwanted electrical "
        "currents in transmission lines, placing additional stress on power transformers.",
        "",
        "✈️ Aviation: Space weather disturbances can affect satellite navigation and high-frequency "
        "radio communications.",
        "",
        "🔭 WHAT CAN WE EXPECT OVER THE COMING YEARS?",
        "",
        "Current solar cycle predictions suggest a gradual decline in sunspot activity towards solar "
        "minimum around 2030.",
        "",
        "During this transition, scientists will continue monitoring both powerful solar eruptions "
        "and recurring high-speed solar wind streams originating from coronal holes.",
        "",
        "Although the Sun is becoming quieter, continued space weather monitoring remains essential "
        "for protecting Zimbabwe's technological and critical national infrastructure.",
        "",
        "ZINGSA will continue monitoring activities on the Sun, Earth's magnetic environment and the "
        "ionosphere above Zimbabwe to keep the nation informed.",
        "",
        "🌐 Follow live space weather conditions:",
        DASHBOARD_URL,
        "",
        f"NOAA / SWPC solar cycle progression: {SWPC_PROGRESSION_PAGE}",
        f"News desk: {NEWS_URL}",
        "",
        "Zimbabwe National Geospatial and Space Agency (ZINGSA)",
        "",
        "Monitoring the Sun. Understanding Earth. Protecting Zimbabwe.",
    ]
    return "\n".join(lines)


def build_solar_cycle_public_script(
    payload: dict[str, Any] | None = None,
    *,
    issued_at: datetime | None = None,
) -> str:
    """Render the 14:00 CAT public explainer (Earth & Zimbabwe) broadcast script."""
    data = payload or build_solar_cycle_update_payload()
    instant = issued_at or datetime.now(tz=CAT)
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=timezone.utc)
    local = instant.astimezone(CAT)
    date_line = f"{local.day} {local.strftime('%B %Y')}"
    figs = _script_common_figures(data)
    ssn, month_text, pred_ssn = figs["ssn"], figs["month_text"], figs["pred_ssn"]
    shortfall = figs["ssn_shortfall_pct"]

    if ssn and month_text and pred_ssn:
        decline_block = [
            f"In {month_text}, the average sunspot number declined to {ssn}, significantly below the "
            f"predicted value of {pred_ssn}.",
            "",
        ]
        if shortfall is not None:
            decline_block.extend(
                [
                    f"This represents approximately {shortfall}% fewer sunspots than predicted for the month.",
                    "",
                ]
            )
    elif ssn and month_text:
        decline_block = [
            f"In {month_text}, the average sunspot number was {ssn}, consistent with Solar Cycle 25 "
            "moving past its peak.",
            "",
        ]
    else:
        decline_block = [
            "The latest solar cycle progression charts show Solar Cycle 25 continuing to decline "
            "towards solar minimum.",
            "",
        ]

    lines = [
        "☀️ ZINGSA SPACE WEATHER NEWS",
        "",
        "THE SUN IS BECOMING LESS ACTIVE — WHAT DOES THIS MEAN FOR EARTH AND ZIMBABWE?",
        "",
        f"📅 {date_line}",
        "",
        "Monitoring the Sun. Understanding Earth. Protecting Zimbabwe.",
        "",
        "Good day, Zimbabwe!",
        "",
        "Many of us have experienced extremely hot days during 2026. Have you ever wondered what is "
        "happening on the Sun and whether its changing activity influences the temperatures we "
        "experience here on Earth?",
        "",
        "Although the Sun is approximately 150 million kilometres away, it is the primary source of "
        "energy for our planet. However, the Sun does not remain equally active throughout its lifetime.",
        "",
        "It goes through a natural cycle of increasing and decreasing activity approximately every 11 years.",
        "",
        "☀️ THE SUN HAS BEEN HIGHLY ACTIVE",
        "",
        "Over the past few years, the Sun has experienced a period of heightened magnetic activity known "
        "as Solar Maximum, during which scientists observed numerous sunspots, powerful solar flares and "
        "large eruptions of solar material.",
        "",
        "During periods of high solar activity, the Sun releases slightly more energy towards Earth. "
        "However, this variation is relatively small, at approximately 0.1% across the solar cycle.",
        "",
        "While Zimbabwe has experienced hot weather during 2026, these temperatures cannot be attributed "
        "to heightened solar activity alone. Seasonal weather patterns, rainfall, cloud cover and "
        "long-term climate change have a much greater influence on the temperatures we experience.",
        "",
        "📉 THE SOLAR CYCLE IS NOW DECLINING",
        "",
        "The latest solar observations indicate that the Sun is gradually moving towards a quieter "
        "period known as Solar Minimum.",
        "",
        *decline_block,
        "Scientists expect solar activity to continue declining over the coming years, with Solar "
        "Minimum anticipated around 2030.",
        "",
        "However, this does not necessarily mean that Zimbabwe will immediately experience cooler temperatures.",
        "",
        "💥 ARE SOLAR STORMS COMING TO AN END?",
        "",
        "Not yet.",
        "",
        "Although the Sun is becoming less active, it remains capable of producing powerful solar eruptions.",
        "",
        "Some of the strongest solar storms in history have occurred during the declining phase of the "
        "solar cycle.",
        "",
        "While frequent solar flares may become less common, individual eruptions could still have "
        "significant effects on Earth.",
        "",
        "🌬️ CORONAL HOLES ARE BECOMING MORE IMPORTANT",
        "",
        "As sunspot activity decreases, scientists are paying increasing attention to dark regions on "
        "the Sun known as coronal holes.",
        "",
        "These regions act like open gateways through which fast-moving streams of electrically charged "
        "particles escape into space.",
        "",
        "These particles can travel towards Earth at speeds exceeding 500 kilometres per second — "
        "equivalent to more than 1.8 million kilometres per hour.",
        "",
        "When they reach Earth, they can interact with our planet's magnetic field, causing geomagnetic "
        "disturbances and changes in the upper atmosphere.",
        "",
        "Some coronal holes can remain present for several months, potentially producing recurring "
        "geomagnetic disturbances approximately every 27 days as the Sun rotates.",
        "",
        "Space weather activity is therefore not stopping. It is changing in nature.",
        "",
        "🇿🇼 WHAT DOES THIS MEAN FOR ZIMBABWEANS?",
        "",
        "Activities taking place on the Sun can influence many of the technologies we depend on in our "
        "daily lives.",
        "",
        "📱 Mobile phones and navigation",
        "",
        "Significant disturbances in the upper atmosphere can affect the accuracy of Google Maps, "
        "vehicle tracking and other satellite navigation services.",
        "",
        "📐 Surveyors and engineers",
        "",
        "Changes in the electron content above Zimbabwe can affect high-precision satellite positioning, "
        "potentially increasing the time required to obtain accurate surveying measurements.",
        "",
        "🌱 Farmers",
        "",
        "Farmers using GPS-guided tractors for planting, spraying and harvesting may experience reduced "
        "positioning accuracy during significant ionospheric disturbances.",
        "",
        "📡 Telecommunications and internet connectivity",
        "",
        "Powerful solar eruptions can interfere with satellite communications, radio signals and "
        "satellite-dependent internet services.",
        "",
        "⚡ Electricity supply",
        "",
        "During severe geomagnetic storms, unwanted electrical currents can develop in electricity "
        "transmission lines. These currents can place additional stress on power transformers and "
        "potentially contribute to electricity supply disruptions.",
        "",
        "✈️ Aviation",
        "",
        "Solar activity can affect satellite navigation and certain radio communication systems used "
        "by aircraft.",
        "",
        "🔭 HOW IS ZIMBABWE MONITORING THESE CHANGES?",
        "",
        "Zimbabwe, through ZINGSA, has established its own national scientific infrastructure to monitor "
        "space weather.",
        "",
        "Using its network of Continuously Operating Reference Stations (CORS), ZINGSA monitors changes "
        "in the electron content of the upper atmosphere across the country.",
        "",
        "These measurements help scientists understand how activities on the Sun influence satellite "
        "navigation and assess potential impacts on Zimbabwe's technological infrastructure.",
        "",
        "📢 LOOKING AHEAD",
        "",
        "Although the Sun is gradually becoming quieter, Zimbabwe must remain prepared for potential "
        "space weather disturbances.",
        "",
        "The coming years may bring fewer sunspots and solar flares, but recurring high-speed solar "
        "winds and occasional powerful solar eruptions will remain important sources of space weather "
        "activity.",
        "",
        "ZINGSA will continue monitoring activities on the Sun, Earth's magnetic environment and "
        "conditions in the skies above Zimbabwe to keep the nation informed.",
        "",
        "Stay informed. Stay prepared.",
        "",
        "Have a wonderful day, Zimbabwe!",
        "",
        "🌐 Follow live space weather conditions:",
        DASHBOARD_URL,
        "",
        f"NOAA / SWPC solar cycle progression: {SWPC_PROGRESSION_PAGE}",
        f"News desk: {NEWS_URL}",
        "",
        "Zimbabwe National Geospatial and Space Agency (ZINGSA)",
        "",
        "Monitoring the Sun. Understanding Earth. Protecting Zimbabwe.",
    ]
    return "\n".join(lines)


def build_solar_cycle_script(
    payload: dict[str, Any] | None = None,
    *,
    edition: str = EDITION_BRIEF,
    issued_at: datetime | None = None,
) -> str:
    """Dispatch to the brief (10:00) or public (14:00) solar-cycle script."""
    if edition == EDITION_PUBLIC:
        return build_solar_cycle_public_script(payload, issued_at=issued_at)
    return build_solar_cycle_update_script(payload, issued_at=issued_at)


def edition_title(edition: str) -> str:
    if edition == EDITION_PUBLIC:
        return "THE SUN IS BECOMING LESS ACTIVE — WHAT DOES THIS MEAN FOR EARTH AND ZIMBABWE?"
    return "THE SUN IS SLOWING DOWN — BUT THE STORM THREAT IS NOT OVER"


def solar_cycle_image_attachments(payload: dict[str, Any] | None = None) -> list[tuple[str, str]]:
    """Attach the NOAA solar-cycle progression graphic (SSN + F10.7 panels)."""
    data = payload or build_solar_cycle_update_payload()
    url = str(data.get("progression_png_url") or "").strip()
    if not url.startswith("https://"):
        return []
    tag = data.get("progression_time_tag") or data.get("observed", {}).get("time_tag") or ""
    label = "Solar Cycle 25 progression · sunspot number & F10.7 radio flux (NOAA/SWPC)"
    if tag:
        label = f"{label} · {_month_label(str(tag))}"
    pictures: list[tuple[str, str]] = [(label, url)]

    # Prefer a Supabase-hosted copy so Slack always receives a stable public URL.
    if _REQUESTS_OK:
        try:
            response = requests.get(url, timeout=45, headers=_HEADERS)
            if response.status_code == 200 and response.content.startswith(b"\x89PNG"):
                from zgiis.space_weather.dashboard_snapshot import publish_png_bytes

                hosted = publish_png_bytes(response.content)
                if hosted and hosted.startswith("https://"):
                    pictures = [(label, hosted)]
        except Exception:
            log.debug("Solar-cycle PNG mirror skipped; using NOAA URL", exc_info=True)
    return pictures
