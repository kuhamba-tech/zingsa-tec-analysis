"""Short-form ZINGSA Space Weather News script (sample News2 format) for Slack.

Structure follows ``sample ZINGSA Space Weather News2.docx``:
coronal-hole / solar-wind outlook → recent eruptions → Zimbabwe impacts → outlook.

Values come only from the verified hourly bulletin. Missing observations are
stated carefully — never invented.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from zgiis.space_weather.hourly_bulletin import (
    CAT,
    NEWS_URL,
    format_value,
    greeting_for_cat,
    numeric,
    stamp,
)

ELEVATED_SOLAR_WIND_KMS = 500.0


def _metric(bulletin: dict[str, Any], key: str) -> dict[str, Any]:
    return (bulletin.get("metrics") or {}).get(key) or {}


def _cat_stamp(instant: datetime | None) -> str:
    if instant is None:
        return "Unavailable"
    local = instant.astimezone(CAT)
    return f"{local.day} {local.strftime('%B %Y')}, {local.strftime('%H:%M')} CAT"


def build_space_weather_news_script(bulletin: dict[str, Any]) -> str:
    """Render the News2-style public broadcast script from a live hourly bulletin."""
    public = bulletin.get("public_article") or {}
    solar = bulletin.get("solar") or {}
    period_end = stamp(bulletin.get("period_end"))
    if period_end is None:
        period_end = datetime.now(tz=ZoneInfo("Africa/Harare")).astimezone(CAT)

    speed = _metric(bulletin, "speed")
    density = _metric(bulletin, "density")
    bz = _metric(bulletin, "bz")
    dst = _metric(bulletin, "dst")
    kp = _metric(bulletin, "kp")
    vtec = _metric(bulletin, "vtec")

    speed_latest = speed.get("latest")
    dens_latest = density.get("latest")
    stream = solar.get("coronal_stream")
    cme = solar.get("earth_directed_cme")

    if stream is True:
        hole_open = (
            "Scientists continue monitoring a coronal-hole high-speed stream signature "
            "identified in the available solar discussion for the Earth-facing Sun."
        )
        hole_prior = (
            "Coronal holes are regions in the Sun's outer atmosphere where magnetic field lines "
            "extend into space, allowing fast-moving streams of electrically charged particles to escape. "
            "When these streams reach Earth, they can interact with our planet's magnetic field and cause "
            "geomagnetic disturbances."
        )
        hole_rotate = (
            "As the Sun continues rotating, this feature may move into a more favourable geometry for its "
            "high-speed solar wind stream to influence Earth, potentially increasing geomagnetic activity."
        )
        driver = (
            "At present, the high-speed solar wind stream originating from the coronal hole remains the "
            "most likely candidate source of any increase in geomagnetic activity over the coming days."
        )
        outlook_open = (
            "An increase in geomagnetic activity is possible over the coming days if the coronal-hole "
            "solar wind stream reaches Earth under favourable magnetic conditions."
        )
    elif stream is False:
        hole_open = (
            "Scientists continue monitoring Earth-facing solar features, including dark regions on AIA 193 Å "
            "imagery that may be associated with coronal holes."
        )
        hole_prior = (
            "Coronal holes are regions in the Sun's outer atmosphere where magnetic field lines extend into "
            "space, allowing fast-moving streams of electrically charged particles to escape. When these "
            "streams reach Earth, they can interact with our planet's magnetic field and cause geomagnetic disturbances."
        )
        hole_rotate = (
            "The available solar discussion does not currently identify a coronal-hole high-speed stream as "
            "the dominant driver. ZINGSA continues watching solar wind speed, density and magnetic-field trends."
        )
        driver = (
            "At present, no single coronal-hole stream is confirmed as the dominant driver from the available "
            "discussion products alone. Continued monitoring of solar wind and magnetic field conditions is required."
        )
        outlook_open = (
            "Geomagnetic activity will continue to be assessed from verified solar wind and magnetic-field observations."
        )
    else:
        hole_open = (
            "Scientists continue monitoring dark Earth-facing regions on the Sun that may be coronal holes, "
            "together with the solar wind conditions measured near Earth."
        )
        hole_prior = (
            "Coronal holes are regions in the Sun's outer atmosphere where magnetic field lines extend into "
            "space, allowing fast-moving streams of electrically charged particles to escape. When these "
            "streams reach Earth, they can interact with our planet's magnetic field and cause geomagnetic disturbances."
        )
        hole_rotate = (
            "A confirmed high-speed stream association is not established from the available discussion products alone. "
            "As the Sun rotates, Earth-facing features and near-Earth solar wind conditions will continue to be watched."
        )
        driver = (
            "At present, any increase in geomagnetic activity over the coming days must be judged from measured "
            "solar wind speed, density and magnetic field — not from imagery alone."
        )
        outlook_open = (
            "An increase in geomagnetic activity remains possible if faster solar wind and southward magnetic "
            "fields arrive together, but that outcome is not established from this bulletin alone."
        )

    if cme is True:
        eruption_body = (
            "The available NOAA discussion identifies an Earth-directed coronal mass ejection. "
            "ZINGSA is watching for further updates on timing and intensity.\n\n"
            "Unlike solar flares, which release powerful bursts of radiation, coronal mass ejections involve "
            "enormous clouds of electrically charged solar material and magnetic fields released into space. "
            "When directed towards Earth, these clouds can trigger geomagnetic storms."
        )
    elif cme is False:
        eruption_body = (
            "Several solar eruptions, known as coronal mass ejections (CMEs), may be discussed in the latest "
            "available briefing.\n\n"
            "Most of these eruptions appear unlikely to produce a significant direct Earth impact based on the "
            "available assessment. However, there remains a possibility that some ejected solar material could "
            "interact with a high-speed solar wind stream, potentially enhancing disturbances in the magnetic "
            "field carried towards Earth."
        )
    else:
        eruption_body = (
            "An Earth-directed coronal mass ejection assessment is unavailable in the supplied observations.\n\n"
            "Coronal mass ejections involve enormous clouds of electrically charged solar material and magnetic "
            "fields released into space. When directed towards Earth, they can trigger geomagnetic storms. "
            "ZINGSA continues monitoring coronagraph and NOAA discussion products."
        )

    wind_bits: list[str] = []
    if speed_latest is not None and numeric(speed_latest):
        wind_bits.append(f"latest solar wind speed {float(speed_latest):.0f} km/s")
        if float(speed_latest) < ELEVATED_SOLAR_WIND_KMS:
            wind_bits.append("currently below ZINGSA's elevated monitoring threshold of 500 km/s")
        else:
            wind_bits.append("at or above ZINGSA's elevated monitoring threshold of 500 km/s")
    if dens_latest is not None and numeric(dens_latest):
        wind_bits.append(f"proton density {format_value(dens_latest, 'cm⁻³')}")
    if bz.get("latest") is not None:
        direction = "southward" if float(bz["latest"]) < 0 else "northward" if float(bz["latest"]) > 0 else "near zero"
        wind_bits.append(f"IMF Bz {format_value(bz.get('latest'), 'nT')} ({direction})")
    if dst.get("latest") is not None:
        wind_bits.append(f"Kyoto Dst {format_value(dst.get('latest'), 'nT')}")
    if kp.get("latest") is not None:
        wind_bits.append(f"observed Kp {format_value(kp.get('latest'))}")

    wind_sentence = (
        "Current near-Earth observations: " + "; ".join(wind_bits) + "."
        if wind_bits
        else "Current near-Earth solar wind readings are limited in this bulletin window."
    )

    from zgiis.space_weather.news_sector_analysis import analyse_news_sectors

    analysis = bulletin.get("sector_analysis") or analyse_news_sectors(bulletin)
    sectors = analysis.get("sectors") or {}
    summary = analysis.get("summary") or {}

    zim_lines = [
        "Should an approaching solar wind stream interact strongly with Earth's magnetic field, it could cause "
        "changes in the electrically charged upper atmosphere above Zimbabwe.",
        "",
        "Public guidance is driven by sector-specific indicators — not absolute TEC alone:",
        "mobile navigation (VTEC anomalies and spatial gradients); surveying (ROTI, TEC gradients, RTK/cycle slips when supplied); "
        "precision agriculture and mining (ROTI, RTK stability, GNSS risk); electricity (IMF Bz, solar wind, Kp, Dst, local dB/dt/GIC when supplied); "
        "telecommunications and aviation (flare class, radio blackout, scintillation, GNSS integrity).",
        "",
        summary.get("iono_context") or (
            f"The latest Zimbabwe mean vertical TEC is {format_value(vtec.get('latest'), 'TECU')}."
            if vtec.get("latest") is not None and numeric(vtec.get("latest"))
            else "Ionospheric indicators are limited in this bulletin window."
        ),
        "",
        "Sector readings:",
    ]
    for key in (
        "mobile_navigation",
        "surveying",
        "precision_agriculture",
        "mining_construction",
        "electricity",
        "telecommunications",
        "aviation",
    ):
        sector = sectors.get(key) or {}
        title = sector.get("title") or key
        sector_public = sector.get("public") or ""
        zim_lines.extend([
            f"• *{title}*",
            sector_public,
            "",
        ])
    zim_lines.extend([
        "ZINGSA will continue monitoring these developments using international solar observations and Zimbabwe's "
        "national CORS network to assess potential impacts on satellite navigation and critical national infrastructure.",
    ])

    greeting = greeting_for_cat(period_end)
    headline = str(public.get("headline") or bulletin.get("headline") or "Coronal holes and solar wind outlook")

    lines = [
        "*ZINGSA Space Weather News*",
        f"📅 {_cat_stamp(period_end)}",
        f"{greeting}, Zimbabwe.",
        "",
        f"☀️ *CORONAL HOLES AND SOLAR WIND OUTLOOK*",
        "",
        f"_{headline}_",
        "",
        hole_open,
        "",
        hole_prior,
        "",
        hole_rotate,
        "",
        wind_sentence,
        "",
        "💥 *RECENT SOLAR ERUPTIONS*",
        "",
        eruption_body,
        "",
        driver,
        "",
        "🇿🇼 *WHAT COULD THIS MEAN FOR ZIMBABWE?*",
        "",
        *zim_lines,
        "",
        "_See the Current TEC map of Zimbabwe and Earth-facing solar images attached below._",
        "",
        "🔭 *SPACE WEATHER OUTLOOK*",
        "",
        outlook_open,
        "",
        "However, the arrival time and intensity of any disturbance remain uncertain. There is currently "
        "insufficient evidence in this bulletin alone to conclude that a significant geomagnetic storm will occur.",
        "",
        "ZINGSA will continue monitoring activities on the Sun and conditions in the skies above Zimbabwe to keep the nation informed.",
        "",
        f"🌐 {NEWS_URL}",
        "",
        "_Monitoring the Sun. Understanding Earth. Protecting Zimbabwe._",
    ]
    return "\n".join(line for line in lines if line is not None).strip()
