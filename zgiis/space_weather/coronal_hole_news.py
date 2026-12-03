"""16:00 CAT public coronal-hole Space Weather News edition.

Posts the public explainer about Earth-facing coronal holes and possible
geomagnetic effects for Zimbabwe, with NASA SDO imagery attached. Missing
images are omitted rather than replaced with illustrative stock frames.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from zgiis.space_weather.hourly_bulletin import CAT, NEWS_URL

log = logging.getLogger(__name__)

EDITION_CORONAL_PUBLIC = "coronal_hole_public"
DASHBOARD_URL = "https://zingsa-gnss-tec.vercel.app/space-weather/"
# Official SDO latest products (public HTTPS). Prefer 211 Å for coronal-hole contrast.
SDO_AIA211_URL = "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0211.jpg"
SDO_AIA193_URL = "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg"


def _public_https(url: str | None) -> str | None:
    clean = str(url or "").strip()
    if clean.startswith("https://") and " " not in clean:
        return clean
    return None


def coronal_hole_image_attachments(
    frames: list[dict[str, Any]] | None = None,
) -> list[tuple[str, str]]:
    """Labeled SDO frames for the coronal-hole edition (max useful for Slack)."""
    pictures: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(label: str, url: str | None) -> None:
        clean = _public_https(url)
        if not clean or clean in seen or len(pictures) >= 3:
            return
        seen.add(clean)
        pictures.append((label, clean))

    monitor = frames
    if monitor is None:
        try:
            from zgiis.space_weather.solar_disk import stable_monitor_frames

            monitor = stable_monitor_frames()
        except Exception:
            log.debug("Coronal-hole monitor frames unavailable", exc_info=True)
            monitor = []

    for image in monitor or []:
        key = str((image or {}).get("key") or "").lower()
        title = str((image or {}).get("title") or key or "Solar image")
        time = str((image or {}).get("image_time") or "").strip()
        url = (image or {}).get("url") or (image or {}).get("fallback_url")
        if key in {"aia211", "0211"} or "211" in title:
            label = "NASA SDO · AIA 211 Å — Earth-facing coronal holes"
        elif key == "aia193" or "193" in title:
            label = "NASA SDO · AIA 193 Å — candidate coronal holes"
        else:
            continue
        if time:
            label = f"{label} · {time}"
        add(label, url)

    # Always try the official latest 211 / 193 products if not already attached.
    add("NASA SDO · AIA 211 Å — Earth-facing coronal holes", SDO_AIA211_URL)
    add("NASA SDO · AIA 193 Å — candidate coronal holes", SDO_AIA193_URL)
    return pictures


def build_coronal_hole_public_script(*, issued_at: datetime | None = None) -> str:
    """Render the 16:00 CAT public coronal-hole broadcast script."""
    instant = issued_at or datetime.now(tz=CAT)
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=timezone.utc)
    local = instant.astimezone(CAT)
    date_line = f"{local.day} {local.strftime('%B %Y')}"
    image_credit_day = f"{local.day} {local.strftime('%B %Y')}"

    lines = [
        "☀️ ZINGSA SPACE WEATHER NEWS",
        "",
        "LARGE CORONAL HOLES OBSERVED ON THE SUN — COULD EARTH EXPERIENCE SOLAR STORMS IN THE COMING DAYS?",
        "",
        f"📅 {date_line}",
        "",
        "Monitoring the Sun. Understanding Earth. Protecting Zimbabwe.",
        "",
        "Good day, Zimbabwe!",
        "",
        "Although the Sun is gradually becoming less active as it moves towards solar minimum, "
        "interesting developments continue to take place on its surface and in its outer atmosphere.",
        "",
        "Images captured today by NASA's Solar Dynamics Observatory (SDO) show several large, dark "
        "regions known as coronal holes on the Earth-facing side of the Sun, forming an unusual "
        "pattern across its southern hemisphere.",
        "",
        "☀️ WHAT ARE CORONAL HOLES?",
        "",
        "Unlike ordinary holes, coronal holes are regions in the Sun's outer atmosphere where "
        "magnetic field lines open into space, allowing electrically charged particles to escape "
        "at extremely high speeds.",
        "",
        "Think of them as natural gateways through which powerful solar winds escape from the Sun.",
        "",
        "These winds can travel at speeds of between 500 and 800 kilometres per second, equivalent "
        "to 1.8 to 2.88 million kilometres per hour.",
        "",
        "Despite travelling at these incredible speeds, the particles can take several days to cover "
        "the approximately 150 million kilometres separating the Sun and Earth.",
        "",
        "🌍 WHAT COULD HAPPEN WHEN THESE SOLAR WINDS REACH EARTH?",
        "",
        "As the Sun continues rotating, fast-moving solar winds originating from these coronal holes "
        "could reach Earth over the coming days.",
        "",
        "When these electrically charged particles interact with Earth's magnetic field, they may "
        "produce disturbances known as geomagnetic storms.",
        "",
        "The severity of these disturbances will depend on the speed, density and magnetic properties "
        "of the arriving solar wind.",
        "",
        "In countries closer to the North and South Poles, these disturbances can produce spectacular "
        "displays of colourful lights known as auroras.",
        "",
        "Here in Zimbabwe, scientists are more concerned about potential disturbances in the upper "
        "atmosphere and their effects on the technologies we use every day.",
        "",
        "🇿🇼 WHAT COULD THIS MEAN FOR ZIMBABWE?",
        "",
        "📱 Mobile phones and navigation: Significant disturbances could reduce the accuracy of "
        "Google Maps, vehicle tracking and other GPS-based services.",
        "",
        "📐 Surveyors and engineers: Changes in the electrically charged upper atmosphere could "
        "affect high-precision surveying equipment, positioning accuracy and the time required to "
        "obtain reliable measurements.",
        "",
        "🌱 Farmers: GPS-guided tractors and agricultural machinery could experience positioning "
        "difficulties during significant ionospheric disturbances.",
        "",
        "📡 Telecommunications and internet: Strong space weather disturbances could interfere with "
        "satellite communications, certain radio frequencies and satellite-dependent internet services.",
        "",
        "⚡ Electricity supply: Severe geomagnetic storms can generate unwanted electrical currents "
        "in transmission lines, potentially placing additional stress on power transformers and other "
        "electrical infrastructure.",
        "",
        "✈️ Aviation: Significant disturbances could affect satellite navigation and certain radio "
        "communication systems used by aircraft.",
        "",
        "These are potential impacts, not confirmed disruptions currently occurring in Zimbabwe.",
        "",
        "🔭 HOW IS ZIMBABWE PREPARING?",
        "",
        "Through its national network of Continuously Operating Reference Stations (CORS), ZINGSA "
        "continues monitoring the electrically charged upper atmosphere, known as the ionosphere, "
        "across Zimbabwe.",
        "",
        "Scientists are monitoring changes in solar wind speed, Earth's magnetic field and the "
        "electron content above Zimbabwe to determine whether the approaching solar wind streams "
        "could affect our national infrastructure and satellite navigation services.",
        "",
        "📢 SPACE WEATHER OUTLOOK",
        "",
        "An increase in geomagnetic activity is possible over the coming days as the solar wind "
        "streams from these coronal holes travel through space.",
        "",
        "However, it is still too early to determine whether a significant geomagnetic storm will "
        "occur or whether Zimbabwe will experience noticeable technological disruptions.",
        "",
        "Although the Sun is moving towards a quieter phase of its 11-year solar cycle, coronal "
        "holes are becoming increasingly important sources of space weather disturbances.",
        "",
        "A quieter Sun does not mean the end of solar storms.",
        "",
        "ZINGSA will continue monitoring these developments and keep the nation informed.",
        "",
        "Have a wonderful day, Zimbabwe!",
        "",
        f"📷 Solar image credit: NASA Solar Dynamics Observatory (SDO/AIA 211 Å), {image_credit_day}.",
        "",
        "🌐 Follow live space weather conditions:",
        DASHBOARD_URL,
        "",
        f"News desk: {NEWS_URL}",
        "",
        "Zimbabwe National Geospatial and Space Agency (ZINGSA)",
        "",
        "Monitoring the Sun. Understanding Earth. Protecting Zimbabwe.",
        "",
        "#ZINGSA #SpaceWeather #Zimbabwe #SolarWind #CoronalHoles #SpaceScience #GNSS",
    ]
    return "\n".join(lines)
