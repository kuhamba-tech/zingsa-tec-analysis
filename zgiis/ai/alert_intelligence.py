"""Evidence-grounded explanations and operator actions for active alerts."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


_SEVERITY_ORDER = {"info": 0, "advisory": 1, "watch": 2, "warning": 3, "severe": 4,
                   "low": 0, "moderate": 2, "high": 3}


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number else None


def _severity(alert: dict[str, Any]) -> str:
    return str(alert.get("severity") or "info").lower()


def _format_value(value: Any, unit: str = "") -> str:
    if value is None:
        return "unavailable"
    if isinstance(value, bool):
        return "yes" if value else "no"
    number = _number(value)
    if number is not None:
        text = f"{number:.2f}".rstrip("0").rstrip(".")
        return f"{text} {unit}".strip()
    return str(value)


def build_alert_intelligence(
    sw: dict[str, Any],
    active_alerts: list[dict[str, Any]],
    ekf_alerts: list[dict[str, Any]],
) -> dict[str, Any]:
    """Build one transparent assessment from measured alert and indicator data."""
    ranked = sorted(active_alerts, key=lambda row: _SEVERITY_ORDER.get(_severity(row), 0), reverse=True)
    ekf_ranked = sorted(
        ekf_alerts,
        key=lambda row: _SEVERITY_ORDER.get(_severity(row), 0),
        reverse=True,
    )
    primary = ranked[0] if ranked else None
    highest_alert = _severity(primary) if primary else "low"
    highest_ekf = _severity(ekf_ranked[0]) if ekf_ranked else "low"
    top_rank = max(_SEVERITY_ORDER.get(highest_alert, 0), _SEVERITY_ORDER.get(highest_ekf, 0))
    level = "severe" if top_rank >= 4 else "high" if top_rank >= 3 else "watch" if top_rank >= 2 else "low"

    evidence = []
    fields = (
        ("Kp Index", "kp", ""),
        ("Dst Index", "dst", "nT"),
        ("Solar wind speed", "plasma_speed", "km/s"),
        ("Mean VTEC", "mean_vtec", "TECU"),
        ("Scintillation S4", "s4", ""),
        ("GNSS risk", "gnss_risk", ""),
        ("CORS stations online", "stations_online", ""),
        ("Solar flux F10.7", "f107", "sfu"),
    )
    for label, key, unit in fields:
        value = sw.get(key)
        evidence.append({
            "label": label,
            "value": value if _number(value) is not None else value,
            "display": _format_value(value, unit),
            "unit": unit or None,
            "available": value is not None,
            "source": "ZINGSA current space-weather snapshot",
            "observed_at": sw.get("updated_utc"),
        })

    trigger_evidence = []
    for alert in ranked[:6]:
        trigger_evidence.append({
            "alert_id": str(alert.get("alert_id") or ""),
            "title": str(alert.get("title") or "Alert"),
            "severity": _severity(alert),
            "authority": str(alert.get("authority") or "unknown"),
            "category": str(alert.get("category") or "unknown"),
            "message": str(alert.get("message") or ""),
            "observed_value": alert.get("observed_value"),
            "threshold": alert.get("threshold"),
            "unit": alert.get("unit"),
            "observed_at": alert.get("observation_time"),
            "source": str(alert.get("source") or ""),
        })

    available_indicators = sum(item["available"] for item in evidence)
    independent_support = len(trigger_evidence) + sum(
        item["available"]
        for item in evidence
        if item["label"] in {"Kp Index", "Dst Index", "Solar wind speed", "Mean VTEC", "Scintillation S4"}
    )
    confidence = "high" if independent_support >= 4 and available_indicators >= 5 else "medium" if independent_support >= 2 else "low"

    categories = {item["category"] for item in trigger_evidence}
    has_local_impact = "zimbabwe_gnss" in categories or any(
        alert.get("parameter") in {"s4", "mean_vtec", "gnss_risk"} for alert in ekf_ranked
    )
    has_geomagnetic = (
        "geomagnetic" in categories
        or (_number(sw.get("kp")) is not None and _number(sw.get("kp")) >= 4)
        or (_number(sw.get("dst")) is not None and _number(sw.get("dst")) <= -30)
        or any(
            str(alert.get("parameter") or "") in {"kp", "dst"}
            and _severity(alert) in {"high", "severe"}
            for alert in ekf_ranked
        )
    )
    if primary:
        primary_category = str(primary.get("category") or "")
        headline = f"{str(primary.get('title') or 'Active alert')}: operator review required"
        explanation = (
            f"The {primary.get('authority') or 'monitoring'} rule fired because "
            f"{str(primary.get('message') or primary.get('title') or 'conditions crossed its configured threshold').rstrip('.')}. "
        )
        if primary_category == "solar_activity":
            explanation += "This is a solar or radiation-environment event; local GNSS, aviation, telecom, or power impact must be confirmed separately. "
        elif primary_category == "solar_wind_imf":
            explanation += "This is a Sun-to-Earth driver warning, not by itself proof of a Zimbabwe GNSS or power-system impact. "
        elif has_local_impact:
            explanation += "Measured Zimbabwe ionospheric/GNSS indicators support a local operational response. "
        elif has_geomagnetic:
            explanation += "The assessment is supported by observed geomagnetic conditions; local GNSS impact is not assumed without TEC or S4 evidence. "
        if has_local_impact and primary_category != "zimbabwe_gnss":
            explanation += "A separate recent local EKF residual should be checked before local escalation. "
        if available_indicators < 4:
            explanation += "Several cross-check indicators are unavailable, so confidence is limited."
    elif ekf_ranked:
        headline = "EKF deviation detected: verify with related observations"
        explanation = (
            f"{ekf_ranked[0].get('parameter_label') or ekf_ranked[0].get('parameter')} deviated significantly "
            "from its Extended Kalman Filter prediction. Cross-check the related indicators before declaring an operational impact."
        )
    else:
        headline = "No active alert requiring operator action"
        explanation = (
            "No active early-warning or recent EKF deviation is currently recorded. "
            "Continue routine monitoring and treat unavailable measurements as unknown, not normal."
        )

    elevated = level in {"high", "severe", "watch"}
    local_elevated = has_local_impact and elevated
    actions = [
        {
            "audience": "Operations",
            "risk": level,
            "steps": [
                "Review the trigger, timestamp, authority and threshold before acknowledging or broadcasting it.",
                "Preserve a snapshot of the supporting indicators for the event log.",
                "Escalate only when multiple independent related indicators support the severity.",
            ] if elevated else [
                "Continue routine monitoring.",
                "Check feed freshness before declaring conditions normal.",
            ],
        },
        {
            "audience": "Surveying and precision agriculture",
            "risk": "high" if local_elevated else "watch" if elevated else "low",
            "steps": [
                "Delay centimetre-critical work and repeat checks after the event interval.",
                "Use independent control points and extend RTK occupation time.",
                "Do not use upstream solar conditions alone as proof of a local positioning outage.",
            ] if local_elevated else [
                "Monitor RTK residuals and CORS availability.",
                "Increase occupation time only if local TEC, S4 or receiver checks degrade.",
            ],
        },
        {
            "audience": "Aviation and drones",
            "risk": "high" if local_elevated else "watch" if elevated else "low",
            "steps": [
                "Monitor RAIM/FDE and position-integrity indications.",
                "Confirm required navaid and procedure backups with the operating authority.",
            ] if elevated else [
                "Use normal integrity monitoring and official aviation weather/NOTAM sources.",
            ],
        },
        {
            "audience": "Power utilities",
            "risk": "high" if has_geomagnetic and level in {"high", "severe"} else "low",
            "steps": [
                "Check measured GIC, transformer-neutral current and long-line telemetry.",
                "Coordinate any operational change through the utility control room.",
            ] if has_geomagnetic else [
                "Maintain routine GIC monitoring; upstream activity alone does not establish grid impact.",
            ],
        },
        {
            "audience": "Telecommunications",
            "risk": "watch" if elevated else "low",
            "steps": [
                "Check GNSS-disciplined clock holdover, PTP offsets and timing alarms.",
                "Escalate only if local equipment evidence confirms degradation.",
            ] if elevated else [
                "Continue routine timing and reference monitoring.",
            ],
        },
    ]

    gaps = [item["label"] for item in evidence if not item["available"]]
    return {
        "generated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "level": level,
        "headline": headline,
        "explanation": explanation.strip(),
        "confidence": confidence,
        "requires_operator_review": elevated,
        "evidence": evidence,
        "trigger_evidence": trigger_evidence,
        "ekf_evidence": [
            {
                "alert_id": row.get("alert_id"),
                "parameter": row.get("parameter"),
                "parameter_label": row.get("parameter_label"),
                "observed_value": row.get("observed_value"),
                "predicted_value": row.get("ekf_predicted_value"),
                "error": row.get("prediction_error"),
                "threshold": row.get("threshold"),
                "severity": row.get("severity"),
                "timestamp": row.get("timestamp"),
            }
            for row in ekf_ranked[:6]
        ],
        "data_gaps": gaps,
        "actions": actions,
        "source_policy": "Measured platform evidence only. Missing values remain unavailable; no observations are fabricated.",
    }
