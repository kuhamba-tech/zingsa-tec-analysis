"""Evidence-led, deterministic prose for archived space-weather assessments."""
from __future__ import annotations

from typing import Any

import pandas as pd


REPORT_REFERENCES = [
    {"title": "NOAA: planetary K-index", "url": "https://www.spaceweather.gov/products/planetary-k-index"},
    {"title": "NOAA: total electron content", "url": "https://www.spaceweather.gov/phenomena/total-electron-content"},
    {"title": "NOAA: ionospheric scintillation", "url": "https://www.spaceweather.gov/phenomena/ionospheric-scintillation"},
]

# Quiet-day Zimbabwe network-mean VTEC envelopes (CAT). Climatological bands for
# interpretation — not hard operational alarm thresholds.
_DIURNAL_WINDOWS = (
    {
        "id": "morning",
        "title": "Morning",
        "hours_cat": (6, 7, 8, 9, 10),
        "expected_low": 8.0,
        "expected_high": 30.0,
        "note": "After sunrise TEC normally rises under solar EUV ionisation.",
    },
    {
        "id": "noon",
        "title": "Noon / afternoon",
        "hours_cat": (11, 12, 13, 14, 15),
        "expected_low": 12.0,
        "expected_high": 45.0,
        "note": "Peak daytime TEC is expected near local noon–afternoon on quiet days.",
    },
    {
        "id": "night",
        "title": "Night",
        "hours_cat": (20, 21, 22, 23, 0, 1, 2, 3),
        "expected_low": 1.0,
        "expected_high": 12.0,
        "note": "Nighttime TEC normally falls as recombination dominates without EUV production.",
    },
)


def _mean_or_none(series: pd.Series) -> float | None:
    clean = pd.to_numeric(series, errors="coerce").dropna()
    if clean.empty:
        return None
    return float(clean.mean())


def _diurnal_tec_assessment(df: pd.DataFrame) -> tuple[list[str], list[dict[str, Any]]]:
    """Compare morning / noon / night TEC with quiet-day expected bands (CAT)."""
    if df.empty or "mean_vtec" not in df.columns:
        return (
            [
                "Network-mean TEC could not be partitioned into morning, noon and night "
                "because no valid TEC samples are present in this archive window."
            ],
            [],
        )

    work = df.copy()
    work["time"] = pd.to_datetime(work.get("time"), utc=True, errors="coerce")
    work["mean_vtec"] = pd.to_numeric(work.get("mean_vtec"), errors="coerce")
    work = work.dropna(subset=["time", "mean_vtec"])
    if work.empty:
        return (
            [
                "TEC timestamps are unavailable, so morning / noon / night trends cannot be assessed."
            ],
            [],
        )

    # Zimbabwe Central Africa Time = UTC+2
    work["hour_cat"] = (work["time"].dt.hour + 2) % 24
    paragraphs: list[str] = [
        "Local-time structure is assessed in CAT (UTC+2). Quiet-day Zimbabwe network means "
        "are expected to rise after sunrise, peak near noon–afternoon, and fall at night. "
        "Departures from those envelopes are anomalies relative to a quiet climatological band, "
        "not automatic proof of a geomagnetic storm."
    ]
    cards: list[dict[str, Any]] = []
    anomaly_bits: list[str] = []

    for window in _DIURNAL_WINDOWS:
        subset = work[work["hour_cat"].isin(window["hours_cat"])]["mean_vtec"]
        observed = _mean_or_none(subset)
        samples = int(subset.dropna().shape[0])
        low = float(window["expected_low"])
        high = float(window["expected_high"])
        if observed is None:
            status = "unavailable"
            color = "#94a3b8"
            status_label = "No samples"
            explanation = (
                f"{window['title']}: no network-mean TEC samples in hours "
                f"{window['hours_cat'][0]:02d}–{window['hours_cat'][-1]:02d} CAT."
            )
        elif observed < low:
            status = "below_expected"
            color = "#a855f7"
            status_label = "Below expected"
            explanation = (
                f"{window['title']}: observed mean {observed:.1f} TECU is below the quiet-day "
                f"expectation band of {low:.0f}–{high:.0f} TECU. A negative departure can reflect "
                f"a TEC depletion, incomplete station coverage, or an unusual recombination regime. "
                f"{window['note']}"
            )
            anomaly_bits.append(
                f"{window['title'].lower()} TEC {observed:.1f} TECU lay below the quiet band "
                f"({low:.0f}–{high:.0f} TECU)"
            )
        elif observed > high:
            status = "above_expected"
            color = "#f97316"
            status_label = "Above expected"
            explanation = (
                f"{window['title']}: observed mean {observed:.1f} TECU exceeds the quiet-day "
                f"expectation band of {low:.0f}–{high:.0f} TECU. A positive departure can arise from "
                f"elevated solar EUV, storm-time electron-density enhancement, or EIA intensification. "
                f"{window['note']}"
            )
            anomaly_bits.append(
                f"{window['title'].lower()} TEC {observed:.1f} TECU lay above the quiet band "
                f"({low:.0f}–{high:.0f} TECU)"
            )
        else:
            status = "within_expected"
            color = "#22c55e"
            status_label = "Within expected"
            explanation = (
                f"{window['title']}: observed mean {observed:.1f} TECU lies inside the quiet-day "
                f"expectation band of {low:.0f}–{high:.0f} TECU. {window['note']}"
            )

        paragraphs.append(explanation)
        cards.append(
            {
                "id": window["id"],
                "label": window["title"],
                "value": None if observed is None else round(observed, 1),
                "unit": "TECU",
                "status": status,
                "status_label": status_label,
                "value_color": color,
                "expected_low": low,
                "expected_high": high,
                "sample_count": samples,
                "hours_cat": list(window["hours_cat"]),
                "note": explanation,
            }
        )

    if anomaly_bits:
        paragraphs.append(
            "Scientific anomaly note: "
            + "; ".join(anomaly_bits)
            + ". Confirm with Kp, Dst/SYM-H, IMF Bz, solar-wind timing and station-level CORS "
            "TEC/S4 before attributing a local GNSS impact. Same-day geomagnetic elevation is a "
            "coincidence requiring further assessment, not automatic causation."
        )
    else:
        paragraphs.append(
            "No morning, noon or night network-mean TEC means departed from the quiet-day "
            "expectation bands in this archive window. That does not exclude short-lived or "
            "station-specific disturbances unresolved by the network mean."
        )

    return paragraphs, cards


def _bulletin_snapshot(df: pd.DataFrame) -> str:
    """Operational bulletin snapshot for daily reports — measured archive values only."""
    def latest(key: str) -> float | None:
        series = pd.to_numeric(df.get(key, pd.Series(dtype=float)), errors="coerce").dropna()
        if series.empty:
            return None
        return float(series.iloc[-1])

    speed = latest("plasma_speed")
    kp = latest("kp")
    dst = latest("dst")
    tec = latest("mean_vtec")
    s4 = latest("s4")

    wind_limit = 550.0
    kp_storm = 5.0
    dst_storm = -50.0

    fast = speed is not None and speed >= wind_limit
    storm_kp = kp is not None and kp >= kp_storm
    storm_dst = dst is not None and dst <= dst_storm
    quiet_geo = (kp is None or kp < 3) and (dst is None or dst > -30)

    if storm_kp or storm_dst:
        headline = "Geomagnetic Storm Conditions Observed — Confirm Zimbabwe CORS Impact"
    elif fast and quiet_geo:
        headline = "Elevated Solar Wind — Geomagnetic Conditions Currently Quiet"
    elif fast:
        headline = "Elevated Solar Wind — Assess Kp and Dst Together"
    elif quiet_geo:
        headline = "Quiet Geomagnetic Conditions — Routine Zimbabwe Monitoring"
    else:
        headline = "ZINGSA Space Weather Bulletin — Archived Daily Conditions"

    bits = [f"Bulletin snapshot: {headline}."]
    if speed is None:
        bits.append("Latest solar-wind speed is unavailable in this archive window.")
    else:
        bits.append(
            f"Latest solar-wind speed is {speed:.0f} km/s"
            + (
                f" (at or above the ZINGSA {wind_limit:.0f} km/s fast-stream watch line)."
                if fast
                else "."
            )
        )
        if fast and not storm_kp and not storm_dst:
            bits.append(
                "Elevated solar-wind speed alone is not a geomagnetic storm; "
                "storm classification still requires Kp, Dst or measured local TEC/S4."
            )
    if kp is None:
        bits.append("Latest Kp is unavailable.")
    else:
        bits.append(f"Latest Kp is {kp:.1f}.")
    if dst is None:
        bits.append("Latest Dst is unavailable.")
    else:
        bits.append(f"Latest Dst is {dst:.0f} nT.")
    if tec is None:
        bits.append("Network-mean TEC is unavailable — regional North/Central/South means are not invented.")
    else:
        bits.append(
            f"Latest network-mean TEC is {tec:.1f} TECU. "
            "North/Central/South band means require station-level CORS samples and are omitted here when unavailable."
        )
    if s4 is None:
        bits.append("S4 is unavailable and is not treated as quiet by default.")
    else:
        bits.append(f"Latest S4 is {s4:.3f}.")
    bits.append(
        "Local Zimbabwe GNSS impact is confirmed only when measured CORS TEC or S4 changes with the disturbance."
    )
    return " ".join(bits)


_CROSS_SERIES = (
    ("kp", "Kp", "", 1),
    ("dst", "Dst", " nT", 0),
    ("plasma_speed", "solar-wind speed", " km/s", 0),
    ("f107", "F10.7", " sfu", 1),
    ("mean_vtec", "network-mean TEC", " TECU", 1),
    ("s4", "S4", "", 3),
    ("gnss_risk_score", "GNSS risk score", "", 1),
    ("stations_online", "CORS stations online", "", 0),
)


def _numeric_at(df: pd.DataFrame, index: int, key: str) -> float | None:
    if key not in df.columns or index < 0 or index >= len(df):
        return None
    value = pd.to_numeric(pd.Series([df.iloc[index].get(key)]), errors="coerce").iloc[0]
    if pd.isna(value):
        return None
    return float(value)


def _time_at(df: pd.DataFrame, index: int) -> str:
    if "time" not in df.columns or index < 0 or index >= len(df):
        return "time unavailable"
    stamp = pd.to_datetime(df.iloc[index].get("time"), utc=True, errors="coerce")
    if pd.isna(stamp):
        return "time unavailable"
    return stamp.strftime("%Y-%m-%d %H:%M UTC")


def _stamp_at(df: pd.DataFrame, index: int):
    if "time" not in df.columns or index < 0 or index >= len(df):
        return None
    stamp = pd.to_datetime(df.iloc[index].get("time"), utc=True, errors="coerce")
    return None if pd.isna(stamp) else stamp


def _extreme_index(df: pd.DataFrame, key: str, *, lowest: bool = False) -> int | None:
    if key not in df.columns or df.empty:
        return None
    values = pd.to_numeric(df[key], errors="coerce")
    if values.dropna().empty:
        return None
    label = values.idxmin() if lowest else values.idxmax()
    try:
        return int(df.index.get_loc(label))
    except (KeyError, TypeError, ValueError):
        return None


def _companion_reading(df: pd.DataFrame, index: int, skip: str) -> str:
    bits: list[str] = []
    for key, label, unit, digits in _CROSS_SERIES:
        if key == skip:
            continue
        value = _numeric_at(df, index, key)
        if value is None:
            bits.append(f"{label} unavailable")
        else:
            bits.append(f"{label} {value:.{digits}f}{unit}")
    return "; ".join(bits)


def _hours_between(df: pd.DataFrame, left: int | None, right: int | None) -> float | None:
    if left is None or right is None:
        return None
    start = _stamp_at(df, left)
    end = _stamp_at(df, right)
    if start is None or end is None:
        return None
    return abs((end - start).total_seconds()) / 3600.0


def _cross_reference_paragraphs(df: pd.DataFrame, period: str | None) -> list[str]:
    """Detailed graph-to-graph reading for every archived series in this report window."""
    period_name = {
        "hourly": "last 1 hour",
        "daily": "last 24 hours",
        "weekly": "last 7 days",
        "monthly": "last 30 days",
        "yearly": "last 365 days",
    }.get(period or "", period or "selected period")

    if df.empty:
        return [
            f"Cross-reference reporting for the {period_name} cannot be completed because this archive window has no records. "
            "Kp, Dst, solar-wind speed, F10.7, network-mean TEC, S4, GNSS risk and CORS stations online are therefore not compared.",
            "IMF Bz is not stored in this archive, so magnetic coupling cannot be confirmed from the report graphs.",
        ]

    paragraphs = [
        f"This cross-reference reads every archived graph in the {period_name} together, in the same order used by Analysis and Space Weather News: "
        "solar-wind speed and F10.7 as upstream context, Kp and Dst as the planetary geomagnetic response, then Zimbabwe network-mean TEC, "
        "S4, GNSS risk and CORS station availability. Each comparison uses the archived record at the same timestamp. "
        "A shared time is a coincidence check, not proof that one graph caused another. "
        "IMF Bz history is not stored with these report graphs, so southward coupling is not inferred from speed, Kp or Dst alone.",
    ]

    events = (
        ("plasma_speed", "Solar-wind speed", "fastest", False, " km/s", 0),
        ("f107", "F10.7", "highest", False, " sfu", 1),
        ("kp", "Kp", "highest", False, "", 1),
        ("dst", "Dst", "most negative", True, " nT", 0),
        ("mean_vtec", "Network-mean TEC", "highest", False, " TECU", 1),
        ("mean_vtec", "Network-mean TEC", "lowest", True, " TECU", 1),
        ("s4", "S4", "highest", False, "", 3),
        ("gnss_risk_score", "GNSS risk score", "highest", False, "", 1),
        ("stations_online", "CORS stations online", "lowest", True, "", 0),
    )

    found = 0
    for key, label, extreme_name, lowest, unit, digits in events:
        index = _extreme_index(df, key, lowest=lowest)
        if index is None:
            paragraphs.append(
                f"{label} has no valid samples in this {period_name} window, so its graph cannot be cross-referenced against the other series."
            )
            continue
        value = _numeric_at(df, index, key)
        if value is None:
            continue
        found += 1
        paragraphs.append(
            f"{label} {extreme_name} value in this {period_name} is {value:.{digits}f}{unit} at {_time_at(df, index)}. "
            f"At that same archived record the other graphs read: {_companion_reading(df, index, key)}. "
            "Those companion values describe the same timestamp; they do not by themselves establish a local GNSS or power effect."
        )

    kp_index = _extreme_index(df, "kp", lowest=False)
    dst_index = _extreme_index(df, "dst", lowest=True)
    wind_index = _extreme_index(df, "plasma_speed", lowest=False)
    tec_index = _extreme_index(df, "mean_vtec", lowest=False)
    s4_index = _extreme_index(df, "s4", lowest=False)

    kp_dst_gap = _hours_between(df, kp_index, dst_index)
    if kp_index is not None and dst_index is not None and kp_dst_gap is not None:
        kp_value = _numeric_at(df, kp_index, "kp")
        dst_value = _numeric_at(df, dst_index, "dst")
        paragraphs.append(
            f"Kp peak and Dst minimum are {kp_dst_gap:.1f} hours apart "
            f"(Kp {kp_value:.1f} at {_time_at(df, kp_index)}; Dst {dst_value:.0f} nT at {_time_at(df, dst_index)}). "
            + (
                "They fall in the same part of the window, which is the expected pairing when the planetary field and the ring current respond together. "
                if kp_dst_gap <= 6
                else "They are separated in time, so the Kp peak and the Dst minimum should not be written as one simultaneous storm crest without checking the intervening samples. "
            )
            + (
                "Kp reached the G1 threshold of 5 or the Dst minimum reached −50 nT, so the geomagnetic graphs support a disturbed interval. Confirm Zimbabwe TEC and S4 before a local impact statement."
                if (kp_value is not None and kp_value >= 5) or (dst_value is not None and dst_value <= -50)
                else "Neither the Kp peak nor the Dst minimum meets the usual storm markers of Kp 5 or Dst −50 nT, so the planetary graphs remain below classic storm level in this comparison."
            )
        )

    wind_kp_gap = _hours_between(df, wind_index, kp_index)
    if wind_index is not None and kp_index is not None and wind_kp_gap is not None:
        wind_value = _numeric_at(df, wind_index, "plasma_speed")
        kp_at_wind = _numeric_at(df, wind_index, "kp")
        paragraphs.append(
            f"The fastest solar wind, {wind_value:.0f} km/s at {_time_at(df, wind_index)}, is {wind_kp_gap:.1f} hours from the Kp peak. "
            f"Kp at the wind peak was {kp_at_wind:.1f}." if kp_at_wind is not None else
            f"The fastest solar wind, {wind_value:.0f} km/s at {_time_at(df, wind_index)}, is {wind_kp_gap:.1f} hours from the Kp peak. Kp at that wind sample is unavailable."
        )
        paragraphs[-1] += (
            " Fast wind is an arrival-energy indicator. Without archived Bz, the report cannot say whether that stream coupled into the magnetosphere. "
            "Read the later or coincident Kp and Dst graphs before treating the speed peak as a storm driver."
        )

    tec_kp_gap = _hours_between(df, tec_index, kp_index)
    if tec_index is not None and kp_index is not None and tec_kp_gap is not None:
        tec_value = _numeric_at(df, tec_index, "mean_vtec")
        kp_at_tec = _numeric_at(df, tec_index, "kp")
        dst_at_tec = _numeric_at(df, tec_index, "dst")
        s4_at_tec = _numeric_at(df, tec_index, "s4")
        paragraphs.append(
            f"Network-mean TEC peaked at {tec_value:.1f} TECU at {_time_at(df, tec_index)}, {tec_kp_gap:.1f} hours from the Kp peak. "
            f"At the TEC peak, Kp was {kp_at_tec:.1f}" if kp_at_tec is not None else
            f"Network-mean TEC peaked at {tec_value:.1f} TECU at {_time_at(df, tec_index)}, {tec_kp_gap:.1f} hours from the Kp peak. At the TEC peak, Kp was unavailable"
        )
        paragraphs[-1] += (
            f", Dst was {dst_at_tec:.0f} nT" if dst_at_tec is not None else ", Dst was unavailable"
        )
        paragraphs[-1] += (
            f", and S4 was {s4_at_tec:.3f}." if s4_at_tec is not None else ", and S4 was unavailable."
        )
        paragraphs[-1] += (
            " A TEC peak during quiet Kp and Dst is more consistent with the ordinary daytime ionosphere than with a storm-driven departure, "
            "unless station-level CORS TEC or S4 shows a separate disturbance. A TEC peak close to elevated Kp or depressed Dst is a cue to inspect local gradients, not an automatic outage."
        )

    s4_tec_gap = _hours_between(df, s4_index, tec_index)
    if s4_index is not None and s4_tec_gap is not None:
        s4_value = _numeric_at(df, s4_index, "s4")
        paragraphs.append(
            f"S4 peaked at {s4_value:.3f} at {_time_at(df, s4_index)}, {s4_tec_gap:.1f} hours from the TEC peak. "
            + (
                "S4 at or above 0.5 is strong scintillation and should be read with the TEC graph and station tracking quality. "
                if s4_value is not None and s4_value >= 0.5
                else "S4 at or above 0.3 can indicate moderate scintillation and should still be read with TEC and receiver quality. "
                if s4_value is not None and s4_value >= 0.3
                else "This S4 peak stays below the moderate scintillation line of 0.3, so the scintillation graph does not by itself indicate strong fading. "
            )
            + "Scintillation without a matching TEC or geomagnetic change can still be quiet-time irregularity over Zimbabwe and is not declared a positioning outage from S4 alone."
        )

    if found:
        paragraphs.append(
            "Chain for this report window: F10.7 sets the slower solar-flux background; solar-wind speed sets arrival energy; "
            "Kp and Dst record the planetary response; network-mean TEC and S4 are the Zimbabwe ionospheric graphs; "
            "GNSS risk and CORS stations online describe operational context. "
            "Issue a Zimbabwe GNSS statement only when the local TEC or S4 graphs change with the geomagnetic graphs. "
            "Missing samples stay unavailable and are not filled with quiet values."
        )
    return paragraphs


def scientific_assessment(df: pd.DataFrame, *, period: str | None = None) -> dict:
    def values(key: str) -> pd.Series:
        return pd.to_numeric(df.get(key, pd.Series(dtype=float)), errors="coerce").dropna()

    kp, dst, wind, flux, tec, s4 = [
        values(key) for key in ("kp", "dst", "plasma_speed", "f107", "mean_vtec", "s4")
    ]
    times = pd.to_datetime(df.get("time", pd.Series(dtype=str)), utc=True, errors="coerce").dropna()
    diurnal_paragraphs, diurnal_cards = _diurnal_tec_assessment(df)

    if kp.empty:
        overview = "Geomagnetic activity cannot be classified because no valid Kp measurements are available for this interval."
    else:
        peak = float(kp.max())
        state = "storm-level" if peak >= 5 else "active" if peak >= 4 else "unsettled" if peak >= 3 else "quiet"
        overview = (
            f"The available archive indicates {state} planetary geomagnetic conditions at the interval maximum, "
            f"with Kp reaching {peak:.1f}."
        )
        overview += (
            " The archived Kp reached the NOAA minor-storm threshold (Kp 5) or above."
            if peak >= 5
            else " The archived Kp values remained below the NOAA geomagnetic-storm threshold of 5."
        )
    overview += " This describes the sampled interval, not a forecast or confirmation of disruption in Zimbabwe."

    geomagnetic = []
    if not kp.empty:
        geomagnetic.append(
            f"Kp ranged from {kp.min():.1f} to {kp.max():.1f}; the latest archived value was {kp.iloc[-1]:.1f}. "
            "Kp describes planetary magnetic disturbance rather than a local impact measurement."
        )
    if not dst.empty:
        geomagnetic.append(
            f"Dst ranged from {dst.min():.0f} to {dst.max():.0f} nT, ending at {dst.iloc[-1]:.0f} nT. "
            "Negative Dst is consistent with a depression of the equatorial magnetic field associated with "
            "enhanced ring-current activity; it does not quantify local power-grid currents."
        )
    if not geomagnetic:
        geomagnetic.append(
            "Neither Kp nor Dst has valid archived values in this interval; the geomagnetic response remains unassessed."
        )

    drivers = []
    if not wind.empty:
        drivers.append(
            f"Solar-wind speed ranged from {wind.min():.0f} to {wind.max():.0f} km/s, with a latest value of "
            f"{wind.iloc[-1]:.0f} km/s. Speed alone does not establish geoeffectiveness; IMF orientation, density "
            "and the duration of coupling are also required."
        )
    else:
        drivers.append(
            "Solar-wind speed is unavailable in this archive window, so upstream driving cannot be characterised from this report."
        )
    if not flux.empty:
        drivers.append(
            f"The latest archived F10.7 radio flux was {flux.iloc[-1]:.1f} sfu. F10.7 is a proxy for background "
            "solar activity and ionospheric forcing, not a direct measurement of flare intensity."
        )
    drivers.append(
        "This archive does not provide the IMF Bz history or verified flare/CME event chronology needed to "
        "attribute a disturbance to a specific solar driver."
    )

    ionosphere = []
    if not tec.empty:
        ionosphere.append(
            f"Network-mean vertical TEC ranged from {tec.min():.1f} to {tec.max():.1f} TECU; the latest value was "
            f"{tec.iloc[-1]:.1f} TECU. TEC describes the ionospheric electron column."
        )
    else:
        ionosphere.append(
            "No network-mean TEC observations are available in this window; a local ionospheric response cannot be established from TEC."
        )
    if not s4.empty:
        ionosphere.append(
            f"Archived amplitude-scintillation index S4 peaked at {s4.max():.3f}, with a latest value of "
            f"{s4.iloc[-1]:.3f}. Interpretation requires receiver quality control and station/satellite context; "
            "these aggregate values do not demonstrate a network-wide loss of lock."
        )
    else:
        ionosphere.append(
            "S4 observations are unavailable. Missing scintillation measurements must not be interpreted as an absence of scintillation."
        )
    ionosphere.extend(diurnal_paragraphs)

    operations = [
        "For Zimbabwe GNSS operations, interpret these environmental indicators alongside station-level TEC "
        "gradients, receiver tracking, cycle slips and positioning residuals. The archive alone does not "
        "establish RTK accuracy or an observed positioning outage.",
        "CORS availability describes service continuity. A station outage may arise from power, communications "
        "or equipment faults and cannot be attributed to space weather from availability alone.",
        "Power-grid effects are not assessed: local magnetic-field variation, ground conductivity and network "
        "or GIC measurements are not supplied in this report.",
    ]
    monitoring = (
        "Maintain heightened monitoring of local GNSS quality and geomagnetic updates while elevated indicators persist."
        if (not kp.empty and kp.max() >= 5) or (not s4.empty and s4.max() >= 0.3)
        else "Continue routine monitoring and review station-level quality before precision GNSS operations."
    )
    outlook = [
        monitoring
        + " No arrival-time forecast, storm probability or persistence forecast can be derived from this retrospective archive alone."
    ]

    missing = [
        label
        for label, series in [
            ("Kp", kp),
            ("Dst", dst),
            ("solar-wind speed", wind),
            ("F10.7", flux),
            ("TEC", tec),
            ("S4", s4),
        ]
        if series.empty
    ]
    methods = [
        f"This automated assessment uses {len(df)} archived records within the requested UTC interval. "
        "Repeated upstream values may occur in successive records; record count is not a count of independent measurements."
    ]
    if not times.empty:
        methods.append(
            f"Available record timestamps extend from {times.min().strftime('%Y-%m-%d %H:%M UTC')} to "
            f"{times.max().strftime('%Y-%m-%d %H:%M UTC')}. This span does not demonstrate continuous coverage or feed freshness."
        )
    if missing:
        methods.append("Unavailable parameters: " + ", ".join(missing) + ". Their absence limits the assessment.")
    methods.append(
        "Morning / noon / night TEC cards use CAT hours and quiet-day climatological bands "
        "(night ~1–12 TECU, morning ~8–30 TECU, noon ~12–45 TECU). Statistics use valid archived values "
        "without interpolation. Charts show a reduced selection of records and may omit short-lived extrema. "
        "Parameter trends compare the first and second halves of available values; they do not establish a "
        "physical cause. This is an automated scientific assessment; no individual scientist review is recorded."
    )

    section_rows: list[tuple[str, str, list[str]]] = [
        ("geomagnetic", "Geomagnetic response", geomagnetic),
        ("drivers", "Solar and solar-wind context", drivers),
        ("ionosphere", "Ionospheric conditions and diurnal TEC trends", ionosphere),
        ("cross_reference", "Cross-reference of graphs in this period", _cross_reference_paragraphs(df, period)),
        ("operations", "Implications for Zimbabwe", operations),
        ("outlook", "Monitoring priorities and outlook", outlook),
        ("methods", "Data basis and assessment limits", methods),
    ]
    if period == "daily":
        section_rows.insert(
            0,
            ("bulletin", "Bulletin snapshot", [_bulletin_snapshot(df)]),
        )

    return {
        "executive_summary": overview,
        "sections": [
            {"id": key, "title": title, "paragraphs": paragraphs}
            for key, title, paragraphs in section_rows
        ],
        "diurnal_cards": diurnal_cards,
        "references": REPORT_REFERENCES,
    }
