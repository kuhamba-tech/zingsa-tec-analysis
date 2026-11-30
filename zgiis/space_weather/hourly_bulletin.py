"""Deterministic interpretation of timestamped scientific feeds for the News page."""
from __future__ import annotations

import math
import statistics
from datetime import datetime, timedelta, timezone
from typing import Any

RULES_VERSION = "hourly-science-v1"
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


def build_hourly_bulletin(*, monitor: dict, brief: dict, timelines: dict, outlook: list, now: datetime, stations=(), local=None, asysym=()) -> dict:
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
    return {
        "headline": headline, "summary": summary, "metrics": metrics, "sections": sections, "bz": activity,
        "solar": {"active_regions": brief.get("earth_facing_region_count"), "regions": brief.get("monitor_regions") or [],
                  "region_issue": brief.get("monitor_issued"), "flare_issue": brief.get("issued"),
                  "aia193": next((image for image in brief.get("monitor_images") or [] if image.get("key") == "aia193"), None),
                  "hour_flares": flare_counts(brief, now, 1), "daily_flares": flare_counts(brief, now, 24),
                  "flux_level": flux_level, "r_level": r_level, "m_percent": brief.get("m_percent"), "x_percent": brief.get("x_percent"),
                  "earth_directed_cme": brief.get("earth_directed_cme"), "coronal_stream": brief.get("coronal_hole_stream"),
                  "stream_polarity": brief.get("stream_polarity")},
        "forecast": forecast, "kp_next": kp_next, "regional_tec": regional_tec(stations, now), "local": local or {},
        "sources": SOURCES, "rules_version": RULES_VERSION,
        "period_start": (now - HOUR).isoformat(), "period_end": now.isoformat(),
        "next_review": (now.replace(minute=0, second=0, microsecond=0) + HOUR).isoformat(),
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
