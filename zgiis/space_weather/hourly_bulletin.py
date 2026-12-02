"""Deterministic interpretation of timestamped scientific feeds for the News page."""
from __future__ import annotations

import math
import statistics
from datetime import datetime, timedelta, timezone
from typing import Any

RULES_VERSION = "hourly-science-v2"
NEWS_URL = "https://zingsa-gnss-tec.vercel.app/space-weather/?tab=news"
CAT = timezone(timedelta(hours=2))
GPS_L1_HZ = 1_575_420_000.0
DID_YOU_KNOW = (
    {
        "id": "flare-light",
        "title": "Why solar-flare radiation reaches Earth in about eight minutes",
        "body": "Light and X-rays travel at the speed of light. When a powerful flare erupts on the Sun, its radiation can reach Earth in roughly eight minutes and may disturb high-frequency radio on the sunlit side of the planet.",
    },
    {
        "id": "magnetic-shield",
        "title": "Why Earth has a magnetic field",
        "body": "Molten iron moving in Earth’s outer core generates a magnetic field. That field forms a protective bubble — the magnetosphere — that deflects much of the electrically charged solar wind.",
    },
    {
        "id": "solar-wind-speed",
        "title": "Why the solar wind travels at hundreds of kilometres per second",
        "body": "The Sun’s outer atmosphere is so hot that charged particles escape into space as a continuous wind. Typical speeds near Earth are a few hundred kilometres per second — extremely fast by everyday standards, yet ordinary for space weather.",
    },
    {
        "id": "day-night-iono",
        "title": "Why the ionosphere changes between day and night",
        "body": "Sunlight knocks electrons free in the upper atmosphere during the day, raising electron content. After sunset, many of those electrons recombine, so night-time ionospheric conditions are usually quieter for navigation signals.",
    },
    {
        "id": "gps-nav",
        "title": "How GPS satellites help people navigate",
        "body": "Navigation satellites broadcast precise timing signals. Receivers on phones, vehicles and survey equipment compare those signals to calculate position. The signals must pass through the ionosphere before they reach the ground.",
    },
    {
        "id": "gic-power",
        "title": "Why geomagnetic storms can affect electricity networks",
        "body": "Rapid changes in Earth’s magnetic field can induce unwanted electric currents in long power lines. Strong events may place additional stress on transformers. Local measurements are needed to confirm any effect in Zimbabwe.",
    },
    {
        "id": "auroras",
        "title": "Why auroras occur",
        "body": "When solar-wind energy enters Earth’s magnetic environment, charged particles can spiral into the upper atmosphere near the poles and excite gases that glow. The same energy transfer can also disturb satellites and communications.",
    },
    {
        "id": "cors",
        "title": "How Zimbabwe’s CORS stations monitor space weather",
        "body": "ZINGSA’s continuously operating GNSS reference stations measure how satellite signals travel through the ionosphere. Differences in travel time reveal changes in electron content above Zimbabwe.",
    },
    {
        "id": "high-tec-gps",
        "title": "Why high TEC does not necessarily mean poor GPS performance",
        "body": "A higher electron content increases the theoretical delay of navigation signals, but modern receivers and correction services compensate for much of that delay. Rapid changes and scintillation matter more than a high, steady value alone.",
    },
    {
        "id": "eia",
        "title": "What the Equatorial Ionization Anomaly is",
        "body": "Near the magnetic equator, daytime fountain-like plasma motions can create bands of higher electron content north and south of the equator. Zimbabwe can sit under changing parts of this pattern as seasons and local time shift.",
    },
)
HOUR = timedelta(hours=1)
MINUTE = timedelta(minutes=1)
SOURCES = {
    "solar": "https://services.swpc.noaa.gov/json/goes/primary/xray-flares-7-day.json",
    "wind": "https://www.swpc.noaa.gov/products/solar-wind",
    "kp": "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json",
    "dst": "https://wdc.kugi.kyoto-u.ac.jp/dstdir/",
    "local": "https://zingsa-gnss-tec.vercel.app/tec-heatmap/",
    "forecast": "https://www.swpc.noaa.gov/products/3-day-forecast",
}
METRICS = (
    ("speed", "Solar wind speed", "km/s", 15, True, "wind", "Faster wind can increase geomagnetic driving when Bz is southward."),
    ("density", "Proton density", "cm⁻³", .5, True, "wind", "Density contributes to pressure on the dayside magnetosphere."),
    ("temperature", "Proton temperature", "K", 10_000, True, "wind", "Heating can accompany compressed plasma. Compare with pressure and field strength."),
    ("pressure", "Proton dynamic pressure (calculated)", "nPa", .25, True, "wind", "Computed from co-timed proton density and speed. Other ion species are excluded."),
    ("bt", "IMF magnitude Bt", "nT", 1, True, "wind", "A stronger total field can support stronger coupling when its orientation is favorable."),
    ("bx", "IMF Bx (GSM)", "nT", 1, False, "wind", "The Sun–Earth component adds context about the field direction."),
    ("by", "IMF By (GSM)", "nT", 1, False, "wind", "The east–west component adds context about the field direction."),
    ("bz", "IMF Bz (GSM)", "nT", 1, False, "wind", "A sustained southward field can transfer energy into Earth’s magnetosphere more efficiently."),
    ("xray", "GOES X-ray flux (0.1–0.8 nm)", "W/m²", 1e-7, True, "solar", "Strong X-rays can impair dayside HF radio. An instantaneous flux level and a cataloged flare peak are separate readings."),
    ("kp", "Observed planetary Kp", "", 1, False, "kp", "Kp covers three hours. A reading of 5 or higher is at the NOAA geomagnetic storm threshold."),
    ("dst", "Kyoto Dst", "nT", 10, False, "dst", "More negative Dst reflects a stronger global disturbance. Identifying storm phases requires a sequence of readings."),
    ("symh", "Kyoto SYM-H", "nT", 10, False, "dst", "Minute-scale SYM-H adds timing detail to the hourly Dst picture."),
    ("vtec", "Zimbabwe mean VTEC", "TECU", 3, True, "local", "TEC changes with daylight and season. A local baseline is needed to identify an anomaly."),
    ("s4", "Zimbabwe scintillation S4", "", .1, False, "local", "Scintillation can affect signal tracking. Confirm impacts with local receiver performance."),
    ("stations", "Reporting stations", "", 1, False, "local", "Station coverage affects confidence in national averages."),
)


def stamp(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.replace(tzinfo=parsed.tzinfo or timezone.utc).astimezone(timezone.utc)
    except ValueError:
        return None


def numeric(value: Any) -> bool:
    return type(value) in (int, float) and math.isfinite(value)


def samples(series: dict, values: list | None) -> list[tuple[datetime, float]]:
    by_time = {}
    for time, value in zip(series.get("times") or [], values or []):
        instant = stamp(time)
        if instant and numeric(value):
            by_time[instant] = float(value)
    return sorted(by_time.items())


def window(rows, start, end):
    return [(time, value) for time, value in rows if start < time <= end]


def assess_metric(rows, now, threshold, percent, max_age):
    hour = window(rows, now - HOUR, now)
    previous = window(rows, now - 2 * HOUR, now - HOUR)
    latest = next(((time, value) for time, value in reversed(rows) if now - max_age <= time <= now), None)
    values = [value for _, value in hour]
    span = (hour[-1][0] - hour[0][0]) / MINUTE if len(hour) >= 2 else 0
    covered = len(hour) >= 3 and span >= 30 and latest is not None
    change = values[-1] - values[0] if len(hour) >= 2 else None
    cutoff = max(threshold, abs(values[0]) * .05) if values and percent else threshold
    elapsed = (now - latest[0]) / MINUTE if latest else None
    trend = "Insufficient coverage"
    if covered:
        if abs(change) < cutoff:
            trend = "Variable" if max(values) - min(values) >= 2 * cutoff else "Relatively stable"
        else:
            trend = "Increasing" if change > 0 else "Decreasing"
    return {
        "latest": latest[1] if latest else None, "time": latest[0].isoformat() if latest else None,
        "first": values[0] if values else None, "min": min(values, default=None), "max": max(values, default=None),
        "mean": statistics.mean(values) if values else None, "median": statistics.median(values) if values else None,
        "stddev": statistics.stdev(values) if len(values) >= 2 else None,
        "previous": statistics.mean([value for _, value in previous]) if previous else None,
        "six_hour_mean": comparison_mean(rows, now, 6),
        "daily_mean": comparison_mean(rows, now, 24),
        "change": change,
        "percent": 100 * change / values[0] if percent and change is not None and values[0] > 0 else None,
        "count": len(values), "span_minutes": span, "age_minutes": elapsed, "trend": trend,
        "quality": "No fresh sample" if latest is None else "Usable hourly span" if covered else "Limited hourly coverage",
        "threshold": cutoff,
    }


def comparison_mean(rows, now, hours):
    subset = window(rows, now - timedelta(hours=hours), now - HOUR)
    if len(subset) < 3 or subset[-1][0] - subset[0][0] < HOUR * ((hours - 1) / 2):
        return None
    return statistics.mean(value for _, value in subset)


def bz_activity(rows, now):
    data = window(rows, now - HOUR, now)
    longest = run = below5 = below10 = strong_run = longest_strong = 0.0
    transitions = {"north_to_south": 0, "south_to_north": 0}
    last_turn = None
    for (time, before), (end, after) in zip(data, data[1:]):
        gap = (end - time) / MINUTE
        if gap > 10:
            run = strong_run = 0
            continue
        run = run + gap if before < 0 and after < 0 else 0
        longest = max(longest, run)
        below5 += gap if before <= -5 and after <= -5 else 0
        strong_run = strong_run + gap if before <= -5 and after <= -5 else 0
        longest_strong = max(longest_strong, strong_run)
        below10 += gap if before <= -10 and after <= -10 else 0
        direction = "north_to_south" if before > 0 > after else "south_to_north" if before < 0 < after else None
        if direction:
            transitions[direction] += 1
            last_turn = end.isoformat()
    return {
        "southward_percent": 100 * sum(value < 0 for _, value in data) / len(data) if data else None,
        "longest_southward_minutes": longest if len(data) >= 2 else None,
        "below_5_minutes": below5 if len(data) >= 2 else None,
        "below_10_minutes": below10 if len(data) >= 2 else None,
        "longest_strong_southward_minutes": longest_strong if len(data) >= 2 else None,
        "last_transition": last_turn,
        **transitions,
    }


def flare_flux(flux):
    if not numeric(flux) or flux <= 0:
        return None, None
    if flux >= 1e-4:
        label = f"X{flux / 1e-4:.1f}"
    else:
        for letter, threshold in (("M", 1e-5), ("C", 1e-6), ("B", 1e-7), ("A", 1e-8)):
            if flux >= threshold:
                label = f"{letter}{min(9.9, flux / threshold):.1f}"
                break
        else:
            label = "Below A1"
    level = next((index for index, threshold in reversed(list(enumerate((1e-5, 5e-5, 1e-4, 1e-3, 2e-3), 1))) if flux >= threshold), 0)
    return label, f"R{level}" if level else "Below R1 threshold"


def flare_counts(brief, now, hours):
    events = brief.get("sun_events")
    if events is None:
        return None
    counts = dict.fromkeys("ABCMX", 0)
    largest = None
    best = (-1, 0.0)
    for event in events:
        time = stamp(f"{str(event.get('date')).replace('/', '-')}T{event.get('maximum')}")
        label = str(event.get("flare_class") or "").upper()
        if not time or not now - HOUR * hours < time <= now or label[:1] not in counts:
            continue
        counts[label[0]] += 1
        try:
            multiplier = float(label[1:])
        except ValueError:
            multiplier = 0.0
        rank = ("ABCMX".index(label[0]), multiplier)
        if rank > best:
            largest = {"class": label, "time": time.isoformat(), "region": event.get("region")}
            best = rank
    return {"counts": counts, "largest": largest}


def describe(metric):
    latest = metric["latest"]
    if latest is None:
        return "No fresh observation is available."
    lead = f"Latest: {latest:.3g} {metric['unit']}."
    if metric["trend"] == "Insufficient coverage":
        return f"{lead} There are too few observations across the hour to assess a trend."
    return f"{lead} {metric['trend']} across the hour, with a net change of {metric['change']:+.3g} {metric['unit']}."


def regional_tec(stations, now):
    from zgiis.cors.stations import is_surveyor_general, zingsa_cors_stations

    lats = {station.code.lower().rstrip("_"): station.lat for station in zingsa_cors_stations()}
    output = {name: {"samples": [], "previous_day": [], "stations": set()} for name in ("Northern", "Central", "Southern")}
    for row in stations:
        code = row.get("station", "").lower().rstrip("_")
        lat = lats.get(code)
        if lat is None or is_surveyor_general(code):
            continue
        region = "Northern" if lat > -18.2 else "Central" if lat > -20.2 else "Southern"
        points = row.get("points") or []
        readings = samples({"times": [point["time"] for point in points]}, [point["vtec_tecu"] for point in points])
        readings = [(time, value) for time, value in readings if 0 < value <= 100]
        current = window(readings, now - HOUR, now)
        prior = window(readings, now - 25 * HOUR, now - 24 * HOUR)
        if current:
            output[region]["stations"].add(code)
            output[region]["samples"].extend(value for _, value in current)
            if prior:
                output[region]["previous_day"].extend(value for _, value in prior)
    return [{"region": region, "mean": statistics.mean(values) if values else None,
             "min": min(values, default=None), "max": max(values, default=None),
             "stations": len(row["stations"]),
             "previous_day_mean": statistics.mean(row["previous_day"]) if row["previous_day"] else None}
            for region, row in output.items() for values in [row["samples"]]]


def format_cat(instant: datetime | None) -> str:
    if instant is None:
        return "Unavailable"
    local = instant.astimezone(CAT)
    return local.strftime("%d %b %Y, %H:%M") + " CAT"


def greeting_for_cat(instant: datetime) -> str:
    hour = instant.astimezone(CAT).hour
    if hour < 12:
        return "Good morning"
    if hour < 18:
        return "Good afternoon"
    return "Good evening"


def format_value(value: float | None, unit: str = "", digits: int = 2) -> str:
    if value is None or not numeric(value):
        return "unavailable"
    text = f"{value:.{digits}g}" if abs(value) >= 100 or (value != 0 and abs(value) < 0.01) else f"{value:.{digits}f}".rstrip("0").rstrip(".")
    return f"{text} {unit}".strip()


def gps_l1_delay_metres(vtec: float | None) -> float | None:
    if vtec is None or not numeric(vtec):
        return None
    return 40.3e16 * float(vtec) / (GPS_L1_HZ ** 2)


def series_payload(streams: dict, now: datetime, keys: tuple[str, ...], hours: float = 6) -> dict:
    start = now - timedelta(hours=hours)
    payload = {}
    for key in keys:
        rows = window(streams.get(key) or [], start, now)
        if not rows:
            continue
        payload[key] = [{"t": time.isoformat(), "v": value} for time, value in rows]
    return payload


def solar_gallery(brief: dict) -> list[dict]:
    images = []
    for image in brief.get("monitor_images") or []:
        if not image.get("url"):
            continue
        images.append({
            "key": image.get("key"),
            "title": image.get("title") or image.get("key"),
            "url": image["url"],
            "fallback_url": image.get("fallback_url"),
            "credit": image.get("credit") or "NASA SDO / GSFC",
            "image_time": image.get("image_time"),
            "caption_public": f"Earth-facing view of the Sun · {image.get('title') or image.get('key')}. "
                              "Dark or bright features show magnetic activity on the side of the Sun facing Earth.",
            "caption_engineer": f"{image.get('title') or image.get('key')} · source frame for Earth-facing solar monitoring.",
        })
    return images


def pick_did_you_know(now: datetime) -> dict:
    index = int(now.timestamp() // 3600) % len(DID_YOU_KNOW)
    return dict(DID_YOU_KNOW[index])


def build_figure_plan(gallery: list[dict], series: dict, metrics: dict) -> list[dict]:
    plan = []
    for image in gallery:
        plan.append({
            "section_id": "sun",
            "audience": "both",
            "claim_key": f"solar_{image['key']}",
            "figure_type": "solar_image",
            "image_key": image["key"],
            "series_keys": [],
            "caption_public": image["caption_public"],
            "caption_engineer": image["caption_engineer"],
            "source": image.get("credit") or "NASA SDO / GSFC",
            "observed_at": image.get("image_time"),
        })
    chart_map = (
        ("solar_wind", "speed", "Solar wind speed over recent hours"),
        ("solar_wind", "density", "Solar wind proton density"),
        ("magnetic_shield", "bz", "North–south magnetic field (Bz)"),
        ("magnetic_shield", "bt", "Total interplanetary magnetic field (Bt)"),
        ("geomagnetic", "kp", "Observed planetary Kp"),
        ("geomagnetic", "dst", "Kyoto Dst index"),
        ("zimbabwe", "vtec", "Zimbabwe mean VTEC"),
    )
    for section_id, key, public_caption in chart_map:
        if key not in series or metrics.get(key, {}).get("latest") is None:
            continue
        plan.append({
            "section_id": section_id,
            "audience": "both",
            "claim_key": f"series_{key}",
            "figure_type": "line_chart",
            "image_key": None,
            "series_keys": [key] + (["bt"] if key == "bz" and "bt" in series else []),
            "caption_public": public_caption,
            "caption_engineer": f"{metrics[key]['label']} time series for the bulletin window.",
            "source": metrics[key]["source"],
            "observed_at": metrics[key].get("time"),
        })
    if metrics.get("vtec", {}).get("latest") is not None:
        plan.append({
            "section_id": "zimbabwe",
            "audience": "both",
            "claim_key": "tec_map",
            "figure_type": "tec_map",
            "image_key": None,
            "series_keys": [],
            "caption_public": "National TEC map over Zimbabwe from ZINGSA GNSS reference stations.",
            "caption_engineer": "ZINGSA ionospheric VTEC map embed · live CORS-derived field.",
            "source": SOURCES["local"],
            "observed_at": metrics["vtec"].get("time"),
        })
    return plan


def public_headline(headline: str, metrics: dict, activity: dict) -> str:
    speed = metrics["speed"]["latest"]
    bz = metrics["bz"]["latest"]
    if "storm" in headline.lower() or (metrics["kp"]["latest"] is not None and metrics["kp"]["latest"] >= 5):
        return "ZINGSA is monitoring heightened geomagnetic activity as solar wind interacts with Earth’s magnetic shield"
    if activity.get("longest_strong_southward_minutes") and activity["longest_strong_southward_minutes"] >= 15 and bz is not None and bz < 0:
        return "Solar winds continue to reach Earth as Zimbabwe monitors changes in the upper atmosphere"
    if metrics["speed"]["trend"] == "Increasing" and speed is not None:
        return "Faster solar wind is arriving at Earth while ZINGSA watches effects above Zimbabwe"
    if speed is not None:
        return "Solar winds continue to reach Earth as Zimbabwe monitors changes in the upper atmosphere"
    return "ZINGSA Space Weather News: monitoring the Sun, Earth and skies above Zimbabwe"


def build_public_article(*, headline: str, metrics: dict, activity: dict, solar: dict, regional: list,
                         forecast: list, now: datetime, period_start: datetime, period_end: datetime,
                         next_review: datetime, local: dict) -> dict:
    speed = metrics["speed"]
    density = metrics["density"]
    bt = metrics["bt"]
    bz = metrics["bz"]
    dst = metrics["dst"]
    kp = metrics["kp"]
    vtec = metrics["vtec"]
    delay = gps_l1_delay_metres(vtec["latest"])
    bz_dir = "southward" if bz["latest"] is not None and bz["latest"] < 0 else "northward" if bz["latest"] is not None and bz["latest"] > 0 else "near zero"
    public_title = public_headline(headline, metrics, activity)
    welcome = (
        f"{greeting_for_cat(period_end)} and welcome to ZINGSA Space Weather News. Although the Sun is about 150 million kilometres away, "
        "activity on its surface can influence navigation on mobile phones, satellites, agricultural machinery, "
        "aircraft and electricity networks here on Earth."
    )
    sun_body = [
        "We begin by looking at the side of the Sun currently facing Earth.",
        (
            f"Scientists at ZINGSA continue monitoring dark magnetic regions known as sunspots, where eruptions can occur. "
            f"Earth-facing active regions in the latest available summary: "
            f"{'unavailable' if solar.get('active_regions') is None else solar['active_regions']}."
        ),
        (
            "Solar flare radiation can reach Earth in about eight minutes; energetic particles may arrive in minutes to hours; "
            "and Earth-directed eruptions of solar material typically take one to three days. Arrival times are educational "
            "context, not a declaration that an eruption is en route."
        ),
    ]
    if solar.get("hour_flares") and solar["hour_flares"].get("largest"):
        largest = solar["hour_flares"]["largest"]
        sun_body.append(
            f"The available flare catalogue lists a largest peak of class {largest.get('class')} during the past hour."
        )
    else:
        sun_body.append("No solar-flare peaks were recorded in the available catalogue during the reporting hour.")
    if solar.get("earth_directed_cme") is True:
        sun_body.append("The NOAA discussion identifies an Earth-directed coronal mass ejection. ZINGSA is watching for further updates.")
    elif solar.get("earth_directed_cme") is False:
        sun_body.append("The NOAA discussion reports no Earth-directed coronal mass ejection in the available briefing.")
    else:
        sun_body.append("An Earth-directed coronal mass ejection assessment is unavailable in the supplied observations.")

    wind_body = [
        "Just as winds blow across Earth, the Sun continuously releases a stream of electrically charged particles into space — the solar wind.",
        f"Latest observed solar wind speed: {format_value(speed['latest'], 'km/s')}"
        + (f" (about {format_value(speed['latest'] * 3600, 'km/h', 0)})." if speed["latest"] is not None else "."),
        f"Over the past hour the speed trend is described as {speed['trend'].lower()}"
        + (f", with a net change of {format_value(speed['change'], 'km/s')}." if speed["change"] is not None else "."),
        f"Proton density is {format_value(density['latest'], 'particles per cubic centimetre')}.",
        "Speed alone does not decide whether a geomagnetic storm will occur. Scientists also examine the magnetic field carried by these particles.",
    ]
    magnetic_body = [
        "Earth has a natural magnetic shield that helps protect our planet from the continuous flow of particles from the Sun.",
        "How effectively energy enters that shield depends partly on the direction of the magnetic field carried by the solar wind.",
        f"The total magnetic field strength (Bt) is {format_value(bt['latest'], 'nT')}.",
        f"Its north–south component is currently {bz_dir}"
        + (f" at {format_value(bz['latest'], 'nT')}." if bz["latest"] is not None else "."),
        "When this field points southward for an extended period, energy from the solar wind can enter Earth’s magnetic environment more efficiently.",
        (
            f"In the past hour, southward samples made up {format_value(activity.get('southward_percent'), '%')} of available readings"
            f" and the longest continuous southward run lasted {format_value(activity.get('longest_southward_minutes'), 'minutes')}."
            if activity.get("southward_percent") is not None else
            "Southward-duration statistics are unavailable for this hour."
        ),
    ]
    scale = None if kp["latest"] is None else f"G{min(5, int(kp['latest']) - 4)}" if kp["latest"] >= 5 else "below the G1 threshold"
    geomag_body = [
        "One familiar effect of space weather is the aurora — colourful lights in the night sky near the poles. "
        "The same energy transfer can also affect satellites, radio communications and electricity infrastructure.",
        f"The latest Kyoto Dst measurement is {format_value(dst['latest'], 'nT')}. More negative values indicate a stronger global disturbance.",
        f"Observed planetary Kp is {format_value(kp['latest'])}"
        + (f", which places conditions {scale}." if scale else ". A complete NOAA G-scale classification needs a current Kp reading."),
        "These indices describe Earth’s magnetic environment. They do not by themselves prove disruption in Zimbabwe.",
    ]
    zim_lines = [
        "High above Zimbabwe lies the ionosphere — an electrically charged region that navigation satellite signals must cross "
        "before reaching phones, surveying equipment and agricultural machinery.",
        f"The latest Zimbabwe mean vertical TEC is {format_value(vtec['latest'], 'TECU')}.",
    ]
    if delay is not None:
        zim_lines.append(
            f"At this level, an uncorrected GPS signal travelling vertically could experience an equivalent propagation delay of about "
            f"{format_value(delay, 'metres')}. Modern receivers and correction services compensate for much of this delay, so this is not a statement that every device is inaccurate by that amount."
        )
    if vtec["daily_mean"] is not None and vtec["latest"] is not None:
        zim_lines.append(
            f"Compared with the recent 24-hour reference mean of {format_value(vtec['daily_mean'], 'TECU')}, "
            "further local-time context is still required before describing the reading as unusual for this hour of day."
        )
    else:
        zim_lines.append("Further measurements are required to establish whether the current electron content is unusual for this time of day.")
    for region in regional:
        if region.get("mean") is None:
            continue
        zim_lines.append(
            f"{region['region']} Zimbabwe averaged {format_value(region['mean'], 'TECU')} "
            f"across {region['stations']} reporting station{'s' if region['stations'] != 1 else ''}."
        )
    if local.get("roti_max") is not None:
        zim_lines.append(
            f"Peak station ROTI reached {format_value(local.get('roti_max'), 'TECU/min')} across "
            f"{local.get('roti_station_count') or 0} stations."
        )

    impacts = [
        {
            "title": "Surveying and satellite navigation",
            "body": "Changes in the ionosphere can affect the accuracy and stability of satellite navigation signals. "
                    "During significant disturbances, high-precision equipment may take longer to establish reliable positions. "
                    "The available measurements alone do not establish significant positioning degradation.",
        },
        {
            "title": "Agriculture",
            "body": "Modern tractors and agricultural machinery increasingly depend on satellite navigation for planting, spraying and harvesting. "
                    "Rapid ionospheric changes can influence the stability of automated guidance. ZINGSA does not recommend work hours from TEC alone.",
        },
        {
            "title": "Electricity supply",
            "body": "During strong geomagnetic storms, changing magnetic fields can generate unwanted currents in long transmission lines. "
                    "Local geomagnetic and electrical measurements are necessary to establish whether Zimbabwe’s network is experiencing such effects.",
        },
        {
            "title": "Aviation and radio communications",
            "body": "Powerful solar flares can interfere with high-frequency radio. Ionospheric disturbances can also affect satellite-based navigation. "
                    f"Current GOES X-ray flux level: {solar.get('flux_level') or 'unavailable'}; "
                    f"flux-equivalent radio scale: {solar.get('r_level') or 'unavailable'}.",
        },
        {
            "title": "Satellites, telecommunications and everyday mobile navigation",
            "body": "Strong space weather can affect satellite electronics, communications and orbital drag. "
                    "It can also influence the satellite signals used by phones, vehicle navigation and location-based apps. "
                    "Monitoring helps operators understand the environment; the available observations do not establish widespread technological disruption.",
        },
    ]
    monitoring = [
        "Any increase in solar wind speed.",
        "Changes in the strength and direction of the solar magnetic field.",
        "Solar eruptions that could travel towards Earth.",
        "The response of Earth’s magnetic field.",
        "Changes in electron content across Zimbabwe.",
        "Evidence of impacts on navigation, communications and national infrastructure.",
    ]
    outlook_lines = [
        "Solar wind and magnetic conditions are summarised from verified observations in this bulletin window.",
        "Over Zimbabwe, ZINGSA continues monitoring the ionosphere and potential effects on satellite navigation and other systems.",
        "The available observations do not establish widespread technological disruption.",
        "Further updates will be issued as new observations become available.",
    ]
    if forecast:
        day = forecast[0]
        outlook_lines.insert(1,
            f"The latest dated NOAA outlook for {day.get('date')} lists forecast peak Kp "
            f"{format_value(day.get('max_kp'))}, R1–R2 probability {format_value(day.get('r1_r2_percent'), '%')} "
            f"and S1+ probability {format_value(day.get('s1_percent'), '%')}.")

    sections = [
        {"id": "welcome", "title": "Welcome", "paragraphs": [welcome]},
        {"id": "sun", "title": "What is happening on the Sun?", "paragraphs": sun_body},
        {"id": "solar_wind", "title": "Solar winds reaching Earth", "paragraphs": wind_body},
        {"id": "magnetic_shield", "title": "How Earth’s magnetic shield is responding", "paragraphs": magnetic_body},
        {"id": "geomagnetic", "title": "Is Earth experiencing a geomagnetic storm?", "paragraphs": geomag_body},
        {"id": "zimbabwe", "title": "What is happening in the skies above Zimbabwe?", "paragraphs": zim_lines},
        {"id": "impacts", "title": "How can space weather affect our daily lives?", "paragraphs": [item["body"] for item in impacts], "cards": impacts},
        {"id": "monitoring", "title": "What are we monitoring next?", "paragraphs": ["Over the coming hours, particular attention will be given to:"] + monitoring},
        {"id": "outlook", "title": "Overall space weather outlook", "paragraphs": outlook_lines},
    ]
    word_count = sum(len(paragraph.split()) for section in sections for paragraph in section["paragraphs"])
    reading_minutes = max(5, min(7, round(word_count / 160)))
    return {
        "brand": "ZINGSA SPACE WEATHER NEWS",
        "tagline": "Monitoring the Sun. Understanding Earth. Protecting Zimbabwe.",
        "headline": public_title,
        "kicker": "ZINGSA Space Weather News",
        "welcome": welcome,
        "sections": sections,
        "did_you_know": pick_did_you_know(now),
        "arrival_times": [
            {"title": "Solar flare radiation", "duration": "About 8 minutes",
             "note": "Can affect radio communications on the sunlit side of Earth."},
            {"title": "Energetic solar particles", "duration": "Minutes to hours",
             "note": "Can affect satellites and increase radiation exposure in space."},
            {"title": "Coronal mass ejections", "duration": "Typically 1–3 days",
             "note": "Earth-directed eruptions can trigger geomagnetic storms."},
        ],
        "highlights": {
            "solar_wind_speed_km_s": speed["latest"],
            "solar_wind_speed_km_h": None if speed["latest"] is None else speed["latest"] * 3600,
            "density_cm3": density["latest"],
            "bt_nT": bt["latest"],
            "bz_nT": bz["latest"],
            "bz_direction": bz_dir,
            "dst_nT": dst["latest"],
            "kp": kp["latest"],
            "vtec_tecu": vtec["latest"],
            "gps_l1_delay_m": delay,
        },
        "published_cat": format_cat(period_end),
        "window_cat": f"{format_cat(period_start)} – {format_cat(period_end)}",
        "next_update_cat": format_cat(next_review),
        "reading_minutes": reading_minutes,
        "word_count": word_count,
        "footer": "Zimbabwe National Geospatial and Space Agency (ZINGSA)",
        "live_url": NEWS_URL,
    }


def build_engineer_article(*, headline: str, summary: list, sections: list, metrics: dict, activity: dict,
                           solar: dict, regional: list, forecast: list, kp_next: list, local: dict,
                           period_start: datetime, period_end: datetime) -> dict:
    delay = gps_l1_delay_metres(metrics["vtec"]["latest"])
    notes = [
        f"Rules {RULES_VERSION}. Null observations are omitted; zeros are never substituted for missing values.",
        f"Southward Bz share {format_value(activity.get('southward_percent'), '%')}; "
        f"longest run {format_value(activity.get('longest_southward_minutes'), 'min')}; "
        f"≤ −5 nT for {format_value(activity.get('below_5_minutes'), 'min')}.",
        f"Theoretical vertical GPS L1 group delay {format_value(delay, 'm')} from mean VTEC (propagation estimate before corrections).",
    ]
    return {
        "headline": headline,
        "summary": summary,
        "sections": sections,
        "metrics": metrics,
        "bz": activity,
        "solar": solar,
        "regional_tec": regional,
        "forecast": forecast,
        "kp_next": kp_next,
        "local": local,
        "notes": notes,
        "window_cat": f"{format_cat(period_start)} – {format_cat(period_end)}",
        "gps_l1_delay_m": delay,
    }


def build_whatsapp_packages(public: dict, engineer: dict, metrics: dict) -> dict:
    highlights = public["highlights"]
    detailed = [
        f"*{public['brand']}*",
        public["tagline"],
        public["published_cat"],
        "",
        f"*{public['headline']}*",
        "",
        public["welcome"],
        "",
        f"Solar wind: {format_value(highlights.get('solar_wind_speed_km_s'), 'km/s')}",
        f"Bz: {format_value(highlights.get('bz_nT'), 'nT')} ({highlights.get('bz_direction')})",
        f"Dst: {format_value(highlights.get('dst_nT'), 'nT')}",
        f"Zimbabwe VTEC: {format_value(highlights.get('vtec_tecu'), 'TECU')}",
        "",
        public["did_you_know"]["title"] + " — " + public["did_you_know"]["body"],
        "",
        public["sections"][-1]["paragraphs"][0],
        "",
        public["live_url"],
    ]
    short = [
        f"ZINGSA Space Weather News · {public['published_cat']}",
        public["headline"],
        f"Wind {format_value(highlights.get('solar_wind_speed_km_s'), 'km/s')} · "
        f"Bz {format_value(highlights.get('bz_nT'), 'nT')} · "
        f"VTEC {format_value(highlights.get('vtec_tecu'), 'TECU')}",
        "No widespread technological disruption established from available observations.",
        public["live_url"],
    ]
    flash = (
        f"ZINGSA flash: {public['headline']} "
        f"Wind {format_value(highlights.get('solar_wind_speed_km_s'), 'km/s')}, "
        f"Bz {format_value(highlights.get('bz_nT'), 'nT')}. Details: {public['live_url']}"
    )
    engineer_text = [
        f"ZINGSA hourly science · {engineer['window_cat']}",
        engineer["headline"],
        *engineer["summary"][:3],
        f"Speed {format_value(metrics['speed']['latest'], 'km/s')} ({metrics['speed']['trend']})",
        f"Bz {format_value(metrics['bz']['latest'], 'nT')} · Dst {format_value(metrics['dst']['latest'], 'nT')} · "
        f"Kp {format_value(metrics['kp']['latest'])} · VTEC {format_value(metrics['vtec']['latest'], 'TECU')}",
        *engineer["notes"][:2],
        NEWS_URL,
    ]
    narration = [
        f"Welcome to ZINGSA Space Weather News for {public['published_cat']}.",
        public["headline"] + ".",
        public["welcome"],
    ]
    for section in public["sections"][1:]:
        narration.append(section["title"] + ".")
        narration.extend(section["paragraphs"][:3])
    narration.append(public["did_you_know"]["title"] + ". " + public["did_you_know"]["body"])
    narration.append("This has been ZINGSA Space Weather News. Monitoring the Sun. Understanding Earth. Protecting Zimbabwe.")
    return {
        "whatsapp_public_detailed": "\n".join(detailed),
        "whatsapp_public_short": "\n".join(short),
        "whatsapp_flash": flash,
        "whatsapp_engineer": "\n\n".join(engineer_text),
        "video_narration": "\n\n".join(narration),
        "video_minutes": public["reading_minutes"],
    }


def build_hourly_bulletin(*, monitor: dict, brief: dict, timelines: dict, outlook: list, now: datetime, stations=(), local=None, asysym=()) -> dict:
    from zgiis.space_weather.remote_media import publish_slots_cat, remote_media_status

    wind, imf, xray, kp, dst, protons = (monitor.get(key) or {} for key in ("solar_wind", "imf", "xray", "kp", "dst", "protons"))
    streams = {key: samples(wind, wind.get(key)) for key in ("speed", "density", "temperature", "pressure")}
    if not window(streams["pressure"], now - HOUR, now):
        density = dict(streams["density"])
        streams["pressure"] = [(t, 1.6726e-6 * density[t] * speed ** 2)
                               for t, speed in streams["speed"] if t in density and density[t] >= 0 and speed >= 0]
    streams.update({key: samples(imf, imf.get(key)) for key in ("bt", "bx", "by", "bz")})
    streams.update(xray=samples(xray, xray.get("flux")), kp=samples(kp, kp.get("observed")), dst=samples(dst, dst.get("dst")))
    streams["symh"] = samples({"times": [row["time"] for row in asysym]}, [row.get("SYM-H") for row in asysym])
    for key, source in (("vtec", "mean_vtec"), ("s4", "s4"), ("stations", "stations_online"), ("f107", "f107"),
                        ("speed", "solar_wind")):
        points = timelines.get(source) or []
        if not streams.get(key):
            streams[key] = samples({"times": [point["t"] for point in points]}, [point["v"] for point in points])
    metrics = {}
    records = list(METRICS)
    records.append(("f107", "F10.7 solar radio flux", "sfu", 5, True, "solar", "F10.7 provides context on solar activity and daytime ionization."))
    for channel in (">=10 MeV", ">=50 MeV", ">=100 MeV", ">=500 MeV"):
        key = "proton_" + channel.split()[0][2:]
        streams[key] = samples(protons, (protons.get("series") or {}).get(channel))
        records.append((key, "GOES protons " + channel.replace(">=", "≥"), "pfu", 1, True, "solar",
                        "Use the ≥10 MeV channel for NOAA's S scale. Higher-energy channels provide separate context."))
    for key, label, unit, threshold, percent, source, impact in records:
        max_age = HOUR * 6 if key == "kp" else HOUR * 2 if key == "dst" else HOUR * 36 if key == "f107" else HOUR
        metrics[key] = {**assess_metric(streams[key], now, threshold, percent, max_age),
                        "label": label, "unit": unit, "source": SOURCES[source], "impact": impact}

    activity = bz_activity(streams["bz"], now)
    bz = metrics["bz"]["latest"]
    speed = metrics["speed"]["latest"]
    kp_value = metrics["kp"]["latest"]
    flux_level, r_level = flare_flux(metrics["xray"]["latest"])
    proton = metrics["proton_10"]["latest"]
    s_level = None if proton is None else "Below S1 threshold" if proton < 10 else f"S{min(5, int(math.log10(proton)))}"
    scale = None if kp_value is None else f"G{min(5, int(kp_value) - 4)}" if kp_value >= 5 else "Below G1 threshold"
    sustained = bz is not None and bz < 0 and (activity["longest_strong_southward_minutes"] or 0) >= 15
    headline = "Space weather assessment limited by feed coverage"
    if scale and scale.startswith("G"):
        headline = f"Observed Kp reaches the NOAA {scale} storm level"
    elif sustained:
        headline = "Sustained southward magnetic field increases the potential for geomagnetic coupling"
    elif metrics["speed"]["trend"] == "Increasing":
        headline = "Solar wind speed increased during the past hour"
    elif flux_level and (flux_level.startswith("M") or flux_level.startswith("X")):
        headline = f"GOES measures an elevated {flux_level} X-ray flux level"
    elif metrics["speed"]["trend"] == "Relatively stable":
        headline = "Solar wind speed remains relatively stable"
    elif speed is not None:
        headline = "Latest solar wind measurements provide a partial picture"

    forecast = [row for row in outlook if row.get("date", "") >= now.date().isoformat()
                and (issued := stamp(row.get("issued_utc"))) and now - 36 * HOUR <= issued <= now][:3]
    issued_days = {row["date"] for row in forecast}
    kp_next = [{"time": time.isoformat(), "value": value} for time, value in samples(kp, kp.get("predicted"))
               if now < time <= now + 24 * HOUR and time.date().isoformat() in issued_days]
    dst_recent = window(streams["dst"], now - 4 * HOUR, now)
    dst_change = ""
    if len(dst_recent) >= 3 and metrics["dst"]["latest"] is not None:
        a, b, c = [value for _, value in dst_recent[-3:]]
        if a <= b <= c and c - a >= 10:
            dst_change = " Dst became less negative across the latest three readings."
        elif a >= b >= c and a - c >= 10:
            dst_change = " Dst became more negative across the latest three readings."
    sections = [
        {"title": "Activity on the Earth-facing Sun", "keys": ["f107", "xray"],
         "interpretation": "NOAA solar-region and flare catalogs provide context for the GOES flux level. CME arrival information requires an independent, dated forecast."},
        {"title": "Solar wind reaching Earth", "keys": ["speed", "density", "temperature", "pressure"],
         "interpretation": "Compare density, speed, temperature and pressure together. A feature measured upstream needs time to reach Earth."},
        {"title": "Interaction with Earth’s magnetic field", "keys": ["bt", "bx", "by", "bz"],
         "interpretation": ("The latest Bz is " + ("southward" if bz < 0 else "northward" if bz > 0 else "near zero") + ". " if bz is not None else "Current Bz is unavailable. ")
         + ("Fast wind and sustained southward readings in this window support enhanced coupling potential. " if sustained and speed is not None and speed >= 500 else "")
         + "When the upstream field points south, it can reconnect with Earth’s field and let in more solar-wind energy. Coincident changes alone do not establish causation."},
        {"title": "Earth’s geomagnetic response", "keys": ["kp", "dst", "symh"],
         "interpretation": f"Observed Kp: {scale or 'unavailable'}.{dst_change} Compare the Kp and Dst observation times. Determining a storm phase also requires the longer context."},
        {"title": "Solar radiation", "keys": ["proton_10", "proton_50", "proton_100", "proton_500"],
         "interpretation": f"Latest ≥10 MeV flux: {s_level or 'unavailable'}. Elevated particles can affect satellites and polar aviation. Route-specific dose requires a validated model."},
        {"title": "Zimbabwe’s ionosphere", "keys": ["vtec", "s4", "stations"],
         "interpretation": "Compare local-time and seasonal baselines, gradients, ROTI and receiver performance before attributing a TEC change to space weather or declaring positioning disruption."},
    ]
    for section in sections:
        section["observations"] = [f"{metrics[key]['label']} — {describe(metrics[key])}" for key in section["keys"]]
        available = sum(metrics[key]["latest"] is not None for key in section["keys"])
        section["coverage"] = f"{available} of {len(section['keys'])} parameters have recent observations"
    summary = [describe(metrics["speed"]), sections[2]["interpretation"],
               sections[3]["interpretation"], describe(metrics["vtec"])]
    period_start = now - HOUR
    period_end = now
    next_review = now.replace(minute=0, second=0, microsecond=0) + HOUR
    solar = {
        "active_regions": brief.get("earth_facing_region_count"), "regions": brief.get("monitor_regions") or [],
        "region_issue": brief.get("monitor_issued"), "flare_issue": brief.get("issued"),
        "aia193": next((image for image in brief.get("monitor_images") or [] if image.get("key") == "aia193"), None),
        "hour_flares": flare_counts(brief, now, 1), "daily_flares": flare_counts(brief, now, 24),
        "flux_level": flux_level, "r_level": r_level, "m_percent": brief.get("m_percent"), "x_percent": brief.get("x_percent"),
        "earth_directed_cme": brief.get("earth_directed_cme"), "coronal_stream": brief.get("coronal_hole_stream"),
        "stream_polarity": brief.get("stream_polarity"),
    }
    regional = regional_tec(stations, now)
    local_payload = local or {}
    gallery = solar_gallery(brief)
    series = series_payload(
        streams, now,
        ("speed", "density", "temperature", "pressure", "bt", "bx", "by", "bz", "xray", "kp", "dst", "symh", "vtec", "s4"),
    )
    figures = build_figure_plan(gallery, series, metrics)
    public = build_public_article(
        headline=headline, metrics=metrics, activity=activity, solar=solar, regional=regional,
        forecast=forecast, now=now, period_start=period_start, period_end=period_end,
        next_review=next_review, local=local_payload,
    )
    engineer = build_engineer_article(
        headline=headline, summary=summary, sections=sections, metrics=metrics, activity=activity,
        solar=solar, regional=regional, forecast=forecast, kp_next=kp_next, local=local_payload,
        period_start=period_start, period_end=period_end,
    )
    packages = build_whatsapp_packages(public, engineer, metrics)
    return {
        "headline": headline, "summary": summary, "metrics": metrics, "sections": sections, "bz": activity,
        "solar": solar,
        "forecast": forecast, "kp_next": kp_next, "regional_tec": regional, "local": local_payload,
        "sources": SOURCES, "rules_version": RULES_VERSION,
        "period_start": period_start.isoformat(), "period_end": period_end.isoformat(),
        "next_review": next_review.isoformat(),
        "solar_gallery": gallery,
        "series": series,
        "figure_plan": figures,
        "public_article": public,
        "engineer_article": engineer,
        "did_you_know": public["did_you_know"],
        "whatsapp_public_detailed": packages["whatsapp_public_detailed"],
        "whatsapp_public_short": packages["whatsapp_public_short"],
        "whatsapp_flash": packages["whatsapp_flash"],
        "whatsapp_engineer": packages["whatsapp_engineer"],
        "video_narration": packages["video_narration"],
        "video_minutes": packages["video_minutes"],
        "publish_slots_cat": publish_slots_cat(),
        "remote_media": remote_media_status(),
    }


def publish_hourly_bulletin(bulletin: dict) -> dict:
    """Atomically publish one immutable record for each completed UTC hour."""
    from zgiis.db.advisory_centre_db import AdvisoryCentreDB

    if not any(item["latest"] is not None for item in bulletin["metrics"].values()):
        return {"created": False, "reason": "observations_unavailable"}
    period = stamp(bulletin["period_end"])
    reference = period.strftime("ZSW-HOURLY-%Y%m%d-%H")
    db = AdvisoryCentreDB()
    if not db.ready:
        return {"created": False, "reason": "archive_unavailable"}
    kp = bulletin["metrics"]["kp"]["latest"]
    level = "YELLOW" if kp is None else "RED" if kp >= 7 else "ORANGE" if kp >= 5 else "GREEN"
    created = db.save_draft({
        "advisory_id": reference,
        "issued_utc": datetime.now(timezone.utc).isoformat(),
        "advisory_level": level,
        "statement": {"title": bulletin["headline"], "body": " ".join(bulletin["summary"]), "reference": reference},
        "forecast_snapshot": {"days": bulletin["forecast"], "sources": [SOURCES["forecast"]]},
        "hourly_bulletin": bulletin,
    }, publish_hourly=True)
    return {"created": created, "reason": "published" if created else "unchanged", "id": reference}
