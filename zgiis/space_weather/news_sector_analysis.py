"""Sector-driven drivers for public Space Weather News.

Public messaging must not rely on absolute TEC alone. Each sector is assessed
from the parameter set below when observations are present; missing inputs are
omitted rather than invented.

Sector → parameters
  Mobile navigation:     VTEC, TEC anomalies, spatial gradients
  Surveying:             ROTI, TEC gradients, RTK fix rate, cycle slips
  Precision agriculture: ROTI, RTK stability, positioning quality
  Mining/construction:   GNSS accuracy / risk, RTK fix availability
  Electricity:           IMF Bz, solar wind, Kp, Dst, local dB/dt, GIC
  Telecommunications:    Solar flare class, radio blackout, scintillation
  Aviation:              GNSS integrity/risk, scintillation, solar radiation, radio blackouts
"""
from __future__ import annotations

import math
from typing import Any

from zgiis.space_weather.hourly_bulletin import format_value, numeric

# Conservative watch/elevated hints — used only with supporting context, never alone.
_S4_WATCH = 0.3
_S4_ELEVATED = 0.5
_ROTI_WATCH = 0.5  # TECU/min — platform descriptive watch
_ROTI_ELEVATED = 1.0
_GRAD_WATCH = 2.0  # TECU/deg
_GRAD_ELEVATED = 5.0
_KP_STORM = 5.0
_DST_STORM = -50.0
_SW_ELEVATED = 500.0
_BZ_SOUTH_WATCH = -5.0


def _latest(metrics: dict[str, Any], key: str) -> float | None:
    value = (metrics.get(key) or {}).get("latest")
    return float(value) if numeric(value) else None


def _measurement(source: dict[str, Any], key: str) -> float | None:
    value = source.get(key)
    return float(value) if numeric(value) else None


def _pct_anomaly(latest: float | None, daily: float | None) -> float | None:
    if latest is None or daily is None or daily == 0:
        return None
    return 100.0 * (latest - daily) / abs(daily)


def _status(*flags: str) -> str:
    if "elevated" in flags:
        return "elevated"
    if "watch" in flags:
        return "watch"
    if "quiet" in flags:
        return "quiet"
    return "unavailable"


def _flag_level(value: float | None, watch: float, elevated: float, *, low_is_worse: bool = False) -> str:
    if value is None:
        return "unavailable"
    if low_is_worse:
        if value <= elevated:
            return "elevated"
        if value <= watch:
            return "watch"
        return "quiet"
    if value >= elevated:
        return "elevated"
    if value >= watch:
        return "watch"
    return "quiet"


def _surveying_public(
    roti: float | None,
    gradient: float | None,
    rtk_fix: float | None,
    cycle_slips: float | None,
) -> str:
    roti_bit = f" ({format_value(roti, 'TECU/min')})" if roti is not None else ""
    grad_bit = f" (up to {format_value(gradient, 'TECU/deg')})" if gradient is not None else ""
    rtk_bit = (
        f"RTK fix rate {format_value(rtk_fix, '%')}."
        if rtk_fix is not None
        else "RTK fix rate is not supplied in this bulletin."
    )
    slip_bit = (
        f"Cycle slips recorded: {int(cycle_slips)}."
        if cycle_slips is not None
        else "Cycle-slip counts are not supplied in this bulletin."
    )
    return (
        f"Surveying risk is assessed from ROTI{roti_bit}, TEC gradients{grad_bit}, and receiver performance. "
        f"{rtk_bit} {slip_bit} "
        "No significant positioning degradation has been confirmed from the available observations."
    )


def analyse_news_sectors(bulletin: dict[str, Any]) -> dict[str, Any]:
    """Return sector assessments + public lines from the live hourly bulletin."""
    metrics = bulletin.get("metrics") or {}
    local = bulletin.get("local") or {}
    solar = bulletin.get("solar") or {}
    activity = bulletin.get("bz") or {}

    station_tec = bulletin.get("station_tec") or {}
    vtec = _measurement(station_tec, "mean")
    previous = _measurement(station_tec, "previous_day_mean")
    matched = _measurement(station_tec, "matched_current_mean")
    same_hour_change = _pct_anomaly(matched, previous) if station_tec.get("reference_stations") else None
    # A validated same-time baseline is a separate input from yesterday's comparison.
    anomaly_pct = _measurement(local, "validated_tec_anomaly_percent")
    gradient = local.get("gradient_max")
    gradient = float(gradient) if numeric(gradient) else None
    roti = local.get("roti_max")
    roti = float(roti) if numeric(roti) else None
    s4 = _latest(metrics, "s4")
    speed = _latest(metrics, "speed")
    bz = _latest(metrics, "bz")
    kp = _latest(metrics, "kp")
    dst = _latest(metrics, "dst")
    flux = solar.get("flux_level")
    r_level = solar.get("r_level")
    flare_class = ((solar.get("hour_flares") or {}).get("largest") or {}).get("class")
    proton = _latest(metrics, "proton_10")
    radiation = None if proton is None or proton < 0 else (
        "Below S1 threshold" if proton < 10 else f"S{min(5, int(math.log10(proton)))}"
    )
    dbdt = local.get("max_dbdt")
    dbdt = float(dbdt) if numeric(dbdt) else None
    gic = local.get("gic_est_a")
    gic = float(gic) if numeric(gic) else None
    rtk_fix = local.get("rtk_fix_rate")
    rtk_fix = float(rtk_fix) if numeric(rtk_fix) else None
    cycle_slips = local.get("cycle_slip_count")
    cycle_slips = float(cycle_slips) if numeric(cycle_slips) else None
    rtk_stability = _measurement(local, "rtk_stability_percent")
    positioning_quality = local.get("positioning_quality")
    accuracy = _measurement(local, "gnss_accuracy_m")
    rtk_availability = _measurement(local, "rtk_fix_availability_percent")
    integrity = local.get("gnss_integrity")
    observed_gic = _measurement(local, "gic_observed_a")
    grad_flag = _flag_level(gradient, _GRAD_WATCH, _GRAD_ELEVATED)
    roti_flag = _flag_level(roti, _ROTI_WATCH, _ROTI_ELEVATED)
    s4_flag = _flag_level(s4, _S4_WATCH, _S4_ELEVATED)
    kp_flag = _flag_level(kp, _KP_STORM, 7.0)
    dst_flag = _flag_level(dst, _DST_STORM, -100.0, low_is_worse=True)
    sw_flag = _flag_level(speed, _SW_ELEVATED, 700.0)
    bz_flag = (
        "elevated" if bz is not None and bz <= -10
        else "watch" if bz is not None and bz <= _BZ_SOUTH_WATCH
        else "quiet" if bz is not None else "unavailable"
    )
    flare_flag = (
        "elevated" if isinstance(flux, str) and flux[:1] in {"M", "X"}
        else "watch" if isinstance(r_level, str) and r_level not in {"R0", "Below R1 threshold", "unavailable", None} and str(r_level).startswith("R") and r_level != "R0"
        else "quiet" if flux else "unavailable"
    )
    if isinstance(r_level, str) and r_level.startswith("R") and r_level not in {"R0"}:
        if r_level in {"R3", "R4", "R5"}:
            flare_flag = "elevated"
        elif flare_flag == "quiet":
            flare_flag = "watch"

    def iono_nav_sentence() -> str:
        parts = []
        if vtec is not None:
            parts.append(f"mean VTEC {format_value(vtec, 'TECU')}")
        if same_hour_change is not None:
            parts.append(f"same-station change versus this CAT hour yesterday {same_hour_change:+.1f}%")
        if anomaly_pct is not None:
            parts.append(f"departure from the validated TEC baseline {anomaly_pct:+.1f}%")
        if gradient is not None:
            parts.append(f"spatial TEC gradient up to {format_value(gradient, 'TECU/deg')}")
        if roti is not None:
            parts.append(f"peak ROTI {format_value(roti, 'TECU/min')}")
        if s4 is not None:
            parts.append(f"scintillation S4 {format_value(s4)}")
        if not parts:
            return "Ionospheric navigation indicators (VTEC anomaly, gradients, ROTI, S4) are limited in this bulletin window."
        core = "Local ionosphere indicators: " + "; ".join(parts) + "."
        caution = (
            " Absolute TEC alone does not establish navigation disruption; anomalies, gradients and scintillation "
            "are weighed together, and modern receivers compensate for much of the steady delay."
        )
        return core + caution + (" A validated TEC anomaly is unavailable." if anomaly_pct is None else "")

    sectors = {
        "mobile_navigation": {
            "title": "Mobile phones and vehicle navigation",
            "parameters": ["vtec", "tec_anomaly", "spatial_gradient"],
            "status": _status("watch" if grad_flag in {"watch", "elevated"} and anomaly_pct is not None else ""),
            "observed": {
                "vtec_tecu": vtec,
                "tec_anomaly_percent": None if anomaly_pct is None else round(anomaly_pct, 1),
                "same_cat_hour_change_percent": None if same_hour_change is None else round(same_hour_change, 1),
                "spatial_gradient_tecu_per_deg": gradient,
            },
            "public": (
                iono_nav_sentence()
                + " The available observations do not establish widespread space-weather disruption to everyday mobile navigation."
            ),
        },
        "surveying": {
            "title": "Surveyors and engineers",
            "parameters": ["roti", "tec_gradient", "rtk_fix_rate", "cycle_slips"],
            "status": _status(
                roti_flag if roti_flag != "unavailable" else "",
                grad_flag if grad_flag != "unavailable" else "",
                "unavailable" if roti is None and gradient is None and rtk_fix is None and cycle_slips is None else "quiet",
            ),
            "observed": {
                "roti_max": roti,
                "spatial_gradient_tecu_per_deg": gradient,
                "rtk_fix_rate": rtk_fix,
                "cycle_slip_count": cycle_slips,
            },
            "public": _surveying_public(roti, gradient, rtk_fix, cycle_slips),
        },
        "precision_agriculture": {
            "title": "Farmers and precision agriculture",
            "parameters": ["roti", "rtk_stability", "positioning_quality"],
            "status": _status(roti_flag if roti_flag != "unavailable" else "", "quiet" if roti is not None else "unavailable"),
            "observed": {"roti_max": roti, "rtk_stability_percent": rtk_stability, "positioning_quality": positioning_quality},
            "public": (
                "Precision agriculture guidance depends on ROTI, RTK stability and positioning quality — not absolute TEC alone. "
                + (
                    f"Peak ROTI {format_value(roti, 'TECU/min')}. "
                    if roti is not None
                    else "ROTI is unavailable in this bulletin window. "
                )
                + (
                    f"RTK stability {format_value(rtk_stability, '%')}. "
                    if rtk_stability is not None else "RTK stability is unavailable. "
                )
                + (f"Receiver positioning quality: {positioning_quality}. " if positioning_quality else "Receiver positioning quality is unavailable. ")
                + "The available observations do not establish widespread disruption to precision agriculture."
            ),
        },
        "mining_construction": {
            "title": "Mining and construction",
            "parameters": ["gnss_accuracy", "rtk_fix_availability"],
            "status": "available" if accuracy is not None and rtk_availability is not None else "unavailable",
            "observed": {"gnss_accuracy_m": accuracy, "rtk_fix_availability_percent": rtk_availability},
            "public": (
                "Mining and construction machine guidance are assessed from GNSS accuracy indicators and RTK fix availability. "
                + (f"Measured positioning error {format_value(accuracy, 'metres')}. " if accuracy is not None else "Positioning accuracy measurements are unavailable. ")
                + (f"RTK fix availability {format_value(rtk_availability, '%')}." if rtk_availability is not None else "RTK fix availability is unavailable.")
            ),
        },
        "electricity": {
            "title": "Electricity generation and transmission",
            "parameters": ["imf_bz", "solar_wind", "kp", "dst", "local_dbdt", "gic"],
            "status": _status(kp_flag, dst_flag, sw_flag, bz_flag),
            "observed": {
                "bz_nT": bz,
                "solar_wind_km_s": speed,
                "kp": kp,
                "dst_nT": dst,
                "max_dbdt": dbdt,
                "gic_est_a": gic,
                "gic_observed_a": observed_gic,
                "southward_percent": activity.get("southward_percent"),
            },
            "public": (
                "Power-grid exposure is assessed from IMF Bz, solar wind, Kp, Dst"
                + (", local dB/dt" if dbdt is not None else "")
                + (", and GIC estimates" if gic is not None else "")
                + " — not from TEC. "
                f"Latest drivers: Bz {format_value(bz, 'nT')}, solar wind {format_value(speed, 'km/s')}, "
                f"Kp {format_value(kp)}, Dst {format_value(dst, 'nT')}. "
                + (
                    f"Local dB/dt {format_value(dbdt, 'nT/min')}. "
                    if dbdt is not None
                    else "Local dB/dt is not supplied in this bulletin. "
                )
                + (
                    f"Estimated GIC proxy {format_value(gic, 'A')}. "
                    if gic is not None
                    else "A local GIC estimate is not supplied in this bulletin. "
                )
                + (f"Measured local GIC {format_value(observed_gic, 'A')}. " if observed_gic is not None else "Local GIC measurements are unavailable. ")
                + "Actual exposure at Hwange, Kariba and Munyati must be confirmed with local geomagnetic and electrical measurements."
            ),
        },
        "telecommunications": {
            "title": "Telecommunications and internet connectivity",
            "parameters": ["solar_flare_class", "radio_blackout", "scintillation_s4"],
            "status": _status(flare_flag, s4_flag),
            "observed": {"flare_class": flare_class, "flux_level": flux, "r_level": r_level, "s4": s4},
            "public": (
                f"Largest catalogued flare in the reporting hour: {flare_class or 'unavailable'}. "
                f"The latest X-ray reading is {flux or 'unavailable'} with a flux-equivalent radio level of {r_level or 'unavailable'}. "
                f"Local signal-strength fluctuations (S4): {format_value(s4)}. "
                "Link measurements are needed to establish effects on communications services."
            ),
        },
        "aviation": {
            "title": "Aviation",
            "parameters": ["gnss_integrity", "scintillation", "solar_radiation", "radio_blackouts"],
            "status": _status(flare_flag, s4_flag, "watch" if radiation and radiation.startswith("S") else ""),
            "observed": {"flux_level": flux, "r_level": r_level, "s4": s4, "gnss_integrity": integrity, "proton_10_pfu": proton, "radiation_scale": radiation},
            "public": (
                f"Flux-equivalent radio level: {r_level or 'unavailable'}. Local scintillation S4: {format_value(s4)}. "
                f"Solar radiation scale from GOES protons: {radiation or 'unavailable'}. "
                + (f"Navigation integrity report: {integrity}. " if integrity else "Aviation navigation integrity data are unavailable. ")
                + "Flight-route exposure requires route-specific observations and operational advisories."
            ),
        },
    }

    # Overall: never claim disruption from absolute TEC alone.
    elevated = [s["title"] for s in sectors.values() if s["status"] == "elevated"]
    watch = [s["title"] for s in sectors.values() if s["status"] == "watch"]
    summary = {
        "rule": "Public news must not declare disruption from absolute TEC alone.",
        "iono_context": iono_nav_sentence(),
        "elevated_sectors": elevated,
        "watch_sectors": watch,
        "overall": (
            "elevated" if elevated else "watch" if watch else "quiet"
            if any(s["status"] == "quiet" for s in sectors.values()) else "unavailable"
        ),
    }
    return {"sectors": sectors, "summary": summary}
