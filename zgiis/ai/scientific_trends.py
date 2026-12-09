"""Load platform observations and run deterministic Scientific AI trend tools."""
from __future__ import annotations

import logging
from typing import Any

from zgiis.ai.trend_analysis import (
    WINDOW_HOURS,
    compare_windows,
    format_trend_for_prompt,
    pearson,
    summarise_series,
)

log = logging.getLogger(__name__)


def _history_column(hours: float, column: str) -> list[float | None]:
    try:
        from backend.space_weather_logger import get_db

        df = get_db().query_dataframe(hours=hours, resample=None)
    except Exception as exc:
        log.debug("history load failed: %s", exc)
        return []
    if df is None or getattr(df, "empty", True) or column not in df.columns:
        return []
    values: list[float | None] = []
    for raw in df[column].tolist():
        try:
            if raw is None:
                values.append(None)
                continue
            number = float(raw)
            values.append(number if number == number else None)  # NaN check
        except (TypeError, ValueError):
            values.append(None)
    return values


def _vtec_series(hours: float) -> list[float | None]:
    try:
        from backend.live_manager import get_db

        db = get_db()
        if db is None:
            return []
        series = db.mean_vtec_timeseries(hours=hours, resample="15min")
        if series is None or getattr(series, "empty", True):
            return []
        return [float(v) if v == v else None for v in series.tolist()]
    except Exception as exc:
        log.debug("VTEC series load failed: %s", exc)
        return []


def analyse_parameter(
    parameter: str,
    *,
    recent_window: str = "6h",
    baseline_window: str = "72h",
) -> dict[str, Any]:
    """Compare recent vs baseline for a named parameter using live archives."""
    recent_h = WINDOW_HOURS.get(recent_window)
    baseline_h = WINDOW_HOURS.get(baseline_window)
    if recent_h is None or baseline_h is None:
        return {
            "available": False,
            "reason": "unknown_window",
            "recent_window": recent_window,
            "baseline_window": baseline_window,
            "supported_windows": sorted(WINDOW_HOURS.keys()),
        }
    if baseline_h <= recent_h:
        return {
            "available": False,
            "reason": "baseline_must_exceed_recent",
            "recent_window": recent_window,
            "baseline_window": baseline_window,
        }

    key = parameter.strip().lower()
    unit = ""
    label = key
    if key in {"vtec", "mean_vtec", "tec"}:
        recent = _vtec_series(recent_h)
        baseline = _vtec_series(baseline_h)
        unit = "TECU"
        label = "zimbabwe_mean_vtec"
    elif key in {"kp", "dst", "f107", "plasma_speed", "s4", "bz", "bt"}:
        column = {
            "kp": "kp",
            "dst": "dst",
            "f107": "f107",
            "plasma_speed": "plasma_speed",
            "s4": "s4",
            "bz": "bz",
            "bt": "bt",
        }[key]
        unit = {
            "kp": "",
            "dst": "nT",
            "f107": "sfu",
            "plasma_speed": "km/s",
            "s4": "",
            "bz": "nT",
            "bt": "nT",
        }[key]
        label = column
        recent = _history_column(recent_h, column)
        baseline = _history_column(baseline_h, column)
    else:
        return {
            "available": False,
            "reason": "unsupported_parameter",
            "parameter": parameter,
            "supported": [
                "vtec",
                "kp",
                "dst",
                "f107",
                "plasma_speed",
                "s4",
                "bz",
                "bt",
            ],
        }

    result = compare_windows(
        recent,
        baseline,
        unit=unit,
        label=label,
    )
    result["parameter"] = key
    result["recent_window"] = recent_window
    result["baseline_window"] = baseline_window
    result["recent_hours"] = recent_h
    result["baseline_hours"] = baseline_h
    result["prompt_text"] = format_trend_for_prompt(result) if result.get("available") else (
        f"Trend[{label}]: unavailable ({result.get('reason')})."
    )
    return result


def build_trend_bundle(
    *,
    recent_window: str = "6h",
    baseline_window: str = "72h",
    parameters: list[str] | None = None,
) -> dict[str, Any]:
    """Multi-parameter trend pack for Scientific AI context / API."""
    params = parameters or ["vtec", "kp", "dst", "plasma_speed", "s4"]
    analyses = [analyse_parameter(name, recent_window=recent_window, baseline_window=baseline_window) for name in params]

    # Optional lagged association: solar wind vs Dst when both available from history.
    wind = _history_column(WINDOW_HOURS.get(baseline_window, 72.0), "plasma_speed")
    dst = _history_column(WINDOW_HOURS.get(baseline_window, 72.0), "dst")
    association = pearson(wind, dst)

    unusual = [
        a for a in analyses
        if a.get("available") and a.get("significance") in {"unusual", "elevated"}
    ]
    prompt_lines = [a["prompt_text"] for a in analyses if a.get("prompt_text")]
    if association.get("available"):
        prompt_lines.append(
            f"Association[plasma_speed↔dst]: Pearson r={association['r']:+.3f} "
            f"(n={association['n']}; association≠causation)."
        )

    return {
        "recent_window": recent_window,
        "baseline_window": baseline_window,
        "parameters": analyses,
        "associations": {"plasma_speed_vs_dst": association},
        "unusual_or_elevated": [
            {
                "parameter": a.get("parameter"),
                "significance": a.get("significance"),
                "pct_vs_baseline": a.get("pct_vs_baseline"),
                "robust_z_vs_baseline": a.get("robust_z_vs_baseline"),
            }
            for a in unusual
        ],
        "prompt_block": "\n".join(prompt_lines),
        "integrity": {
            "engine": "deterministic_trend_analysis",
            "llm_invented_statistics": False,
            "note": "Use only these computed values in scientific conclusions.",
        },
    }


def summarise_series_payload(
    values: list[float | None],
    *,
    label: str,
    unit: str = "",
) -> dict[str, Any]:
    return summarise_series(values, label=label, unit=unit)
