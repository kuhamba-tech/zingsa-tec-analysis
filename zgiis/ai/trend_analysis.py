"""Deterministic quantitative trend analysis for Scientific AI tools.

The language model must not invent statistics from large datasets. Call these
functions with real observation series and pass the returned payload into prompts.
"""
from __future__ import annotations

import math
from typing import Any, Sequence


WINDOW_HOURS: dict[str, float] = {
    "15m": 0.25,
    "30m": 0.5,
    "1h": 1.0,
    "3h": 3.0,
    "6h": 6.0,
    "12h": 12.0,
    "24h": 24.0,
    "72h": 72.0,
    "7d": 168.0,
    "27d": 648.0,
    "30d": 720.0,
    "90d": 2160.0,
}


def _finite(values: Sequence[float | int | None]) -> list[float]:
    out: list[float] = []
    for value in values:
        if value is None:
            continue
        try:
            number = float(value)
        except (TypeError, ValueError):
            continue
        if math.isfinite(number):
            out.append(number)
    return out


def summarise_series(
    values: Sequence[float | int | None],
    *,
    unit: str = "",
    label: str = "series",
) -> dict[str, Any]:
    nums = _finite(values)
    if not nums:
        return {
            "label": label,
            "unit": unit,
            "sample_count": 0,
            "available": False,
            "reason": "no_finite_samples",
        }
    n = len(nums)
    mean = sum(nums) / n
    sorted_nums = sorted(nums)
    mid = n // 2
    median = sorted_nums[mid] if n % 2 else 0.5 * (sorted_nums[mid - 1] + sorted_nums[mid])
    variance = sum((x - mean) ** 2 for x in nums) / n
    std = math.sqrt(variance)
    latest = nums[-1]
    first = nums[0]
    delta = latest - first
    pct = (100.0 * delta / abs(first)) if first != 0 else None
    # Median absolute deviation (robust scale)
    abs_dev = sorted(abs(x - median) for x in nums)
    mad = abs_dev[mid] if n % 2 else 0.5 * (abs_dev[mid - 1] + abs_dev[mid])
    robust_sigma = 1.4826 * mad if mad > 0 else None
    z_latest = ((latest - mean) / std) if std > 0 else None
    robust_z = ((latest - median) / robust_sigma) if robust_sigma else None
    return {
        "label": label,
        "unit": unit,
        "available": True,
        "sample_count": n,
        "min": min(nums),
        "max": max(nums),
        "mean": mean,
        "median": median,
        "std": std,
        "mad": mad,
        "latest": latest,
        "first": first,
        "delta": delta,
        "pct_change": pct,
        "z_score_latest": z_latest,
        "robust_z_latest": robust_z,
    }


def compare_windows(
    recent: Sequence[float | int | None],
    baseline: Sequence[float | int | None],
    *,
    unit: str = "",
    label: str = "series",
    z_threshold: float = 3.0,
) -> dict[str, Any]:
    """Compare a recent window against a longer baseline using MAD/z-scores."""
    recent_stats = summarise_series(recent, unit=unit, label=f"{label}_recent")
    baseline_stats = summarise_series(baseline, unit=unit, label=f"{label}_baseline")
    if not recent_stats.get("available") or not baseline_stats.get("available"):
        return {
            "label": label,
            "unit": unit,
            "available": False,
            "reason": "insufficient_samples",
            "recent": recent_stats,
            "baseline": baseline_stats,
        }

    recent_mean = float(recent_stats["mean"])
    baseline_mean = float(baseline_stats["mean"])
    baseline_std = float(baseline_stats["std"] or 0.0)
    baseline_mad = float(baseline_stats["mad"] or 0.0)
    robust_sigma = 1.4826 * baseline_mad if baseline_mad > 0 else None
    delta = recent_mean - baseline_mean
    pct = (100.0 * delta / abs(baseline_mean)) if baseline_mean != 0 else None
    z = (delta / baseline_std) if baseline_std > 0 else None
    robust_z = (delta / robust_sigma) if robust_sigma else None

    significance = "within_typical_range"
    if robust_z is not None:
        if abs(robust_z) >= z_threshold:
            significance = "unusual"
        elif abs(robust_z) >= 2.0:
            significance = "elevated"
    elif z is not None:
        if abs(z) >= z_threshold:
            significance = "unusual"
        elif abs(z) >= 2.0:
            significance = "elevated"
    elif baseline_std <= 0 and baseline_mad <= 0:
        # Flat baseline — fall back to absolute percent departure from baseline mean.
        if pct is not None and abs(pct) >= 50:
            significance = "unusual"
        elif pct is not None and abs(pct) >= 25:
            significance = "elevated"
        elif pct is None and abs(delta) > 0:
            significance = "elevated"
        else:
            significance = "insufficient_baseline_variability"

    return {
        "label": label,
        "unit": unit,
        "available": True,
        "recent": recent_stats,
        "baseline": baseline_stats,
        "delta_mean": delta,
        "pct_vs_baseline": pct,
        "z_vs_baseline": z,
        "robust_z_vs_baseline": robust_z,
        "significance": significance,
        "method": "recent_mean_vs_baseline_mean_with_MAD_z",
        "z_threshold": z_threshold,
        "note": (
            "Correlation or elevated absolute values alone do not prove causation. "
            "Interpret with supporting drivers and data quality."
        ),
    }


def pearson(xs: Sequence[float | int | None], ys: Sequence[float | int | None]) -> dict[str, Any]:
    """Pairwise Pearson correlation on aligned finite samples."""
    paired: list[tuple[float, float]] = []
    for x, y in zip(xs, ys):
        try:
            xf = float(x) if x is not None else None
            yf = float(y) if y is not None else None
        except (TypeError, ValueError):
            continue
        if xf is None or yf is None:
            continue
        if math.isfinite(xf) and math.isfinite(yf):
            paired.append((xf, yf))
    n = len(paired)
    if n < 5:
        return {"available": False, "reason": "need_at_least_5_paired_samples", "n": n}
    mx = sum(p[0] for p in paired) / n
    my = sum(p[1] for p in paired) / n
    num = sum((p[0] - mx) * (p[1] - my) for p in paired)
    denx = math.sqrt(sum((p[0] - mx) ** 2 for p in paired))
    deny = math.sqrt(sum((p[1] - my) ** 2 for p in paired))
    if denx <= 0 or deny <= 0:
        return {"available": False, "reason": "zero_variance", "n": n}
    r = num / (denx * deny)
    return {
        "available": True,
        "n": n,
        "r": r,
        "note": "Pearson r is association, not causation.",
    }


def format_trend_for_prompt(payload: dict[str, Any]) -> str:
    """Compact trusted text block for LLM context."""
    if not payload.get("available"):
        return f"Trend[{payload.get('label', 'series')}]: unavailable ({payload.get('reason', 'n/a')})."
    lines = [
        f"Trend[{payload.get('label')}]: significance={payload.get('significance')}; "
        f"Δmean={payload.get('delta_mean'):+.4g} {payload.get('unit', '')}; "
        f"% vs baseline={payload.get('pct_vs_baseline'):+.2f}%"
        if payload.get("pct_vs_baseline") is not None
        else f"Trend[{payload.get('label')}]: significance={payload.get('significance')}; "
        f"Δmean={payload.get('delta_mean'):+.4g} {payload.get('unit', '')}",
    ]
    recent = payload.get("recent") or {}
    baseline = payload.get("baseline") or {}
    lines.append(
        f"  recent n={recent.get('sample_count')} mean={recent.get('mean'):.4g} "
        f"latest={recent.get('latest'):.4g}; "
        f"baseline n={baseline.get('sample_count')} mean={baseline.get('mean'):.4g} "
        f"std={baseline.get('std'):.4g}"
    )
    if payload.get("robust_z_vs_baseline") is not None:
        lines.append(f"  robust_z={payload['robust_z_vs_baseline']:+.2f} (MAD scale)")
    lines.append(f"  method={payload.get('method')}")
    return "\n".join(lines)
