"""Live NOAA SWPC D-RAP (dayside radio blackout / D-region absorption) snapshot."""
from __future__ import annotations

import logging
import math
import re
from datetime import datetime, timezone
from typing import Any

import requests

log = logging.getLogger(__name__)

_DRAP_TEXT = "https://services.swpc.noaa.gov/text/drap_global_frequencies.txt"
_DRAP_GLOBAL_PNG = "https://services.swpc.noaa.gov/images/d-rap/global.png"
_DRAP_NORTH_PNG = "https://services.swpc.noaa.gov/images/d-rap/north-pole.png"
_DRAP_SOUTH_PNG = "https://services.swpc.noaa.gov/images/d-rap/south-pole.png"
_PRODUCT_PAGE = "https://www.swpc.noaa.gov/products/d-region-absorption-predictions-d-rap"

# Approximate Zimbabwe centroid for HAF sampling.
_ZW_LAT = -19.0
_ZW_LON = 30.0

_VALID_AT = re.compile(r"Product Valid At\s*:\s*(.+)", re.IGNORECASE)
_XRAY_MSG = re.compile(r"X-RAY Message\s*:\s*(.+)", re.IGNORECASE)
_PROTON_MSG = re.compile(r"Proton Message\s*:\s*(.+)", re.IGNORECASE)
_RECOVERY = re.compile(r"Estimated Recovery Time\s*:\s*(.+)", re.IGNORECASE)

_CACHE: dict[str, Any] = {"ts": 0.0, "payload": None}
_CACHE_TTL_S = 45.0


def r_scale_from_xray_flux(flux_wm2: float | None) -> dict[str, Any]:
    """NOAA Radio Blackout (R) scale from GOES 0.1–0.8 nm flux."""
    if flux_wm2 is None or not math.isfinite(flux_wm2) or flux_wm2 <= 0:
        return {"r_level": None, "flux_wm2": None, "note": "GOES X-ray flux unavailable"}
    # R1=M1=1e-5, R2=M5=5e-5, R3=X1=1e-4, R4=X10=1e-3, R5=X20=2e-3
    thresholds = (
        (2e-3, "R5"),
        (1e-3, "R4"),
        (1e-4, "R3"),
        (5e-5, "R2"),
        (1e-5, "R1"),
    )
    level = "R0"
    for cut, label in thresholds:
        if flux_wm2 >= cut:
            level = label
            break
    return {
        "r_level": level,
        "flux_wm2": flux_wm2,
        "note": "Derived from live GOES 0.1–0.8 nm X-ray flux (not a SWPC watch bulletin).",
    }


def _header_field(text: str, pattern: re.Pattern[str]) -> str | None:
    match = pattern.search(text)
    if not match:
        return None
    value = match.group(1).strip()
    return value or None


def _parse_grid(text: str) -> tuple[list[float], list[float], list[list[float | None]]]:
    lines = [line.rstrip() for line in text.splitlines()]
    lon_line = next((line for line in lines if re.search(r"-178\s+-174", line)), None)
    if not lon_line:
        return [], [], []
    lons = [float(token) for token in lon_line.split()]
    rows: list[tuple[float, list[float | None]]] = []
    for line in lines:
        if "|" not in line:
            continue
        left, right = line.split("|", 1)
        try:
            lat = float(left.strip())
        except ValueError:
            continue
        values: list[float | None] = []
        for token in right.split():
            try:
                values.append(float(token))
            except ValueError:
                values.append(None)
        if len(values) == len(lons):
            rows.append((lat, values))
    if not rows:
        return lons, [], []
    lats = [lat for lat, _ in rows]
    grid = [vals for _, vals in rows]
    return lons, lats, grid


def _nearest_haf(
    lons: list[float],
    lats: list[float],
    grid: list[list[float | None]],
    lat: float,
    lon: float,
) -> float | None:
    if not lons or not lats or not grid:
        return None
    lat_i = min(range(len(lats)), key=lambda i: abs(lats[i] - lat))
    lon_i = min(range(len(lons)), key=lambda i: abs(lons[i] - lon))
    value = grid[lat_i][lon_i]
    return None if value is None or not math.isfinite(value) else float(value)


_GOES_XRAY_JSON = (
    "https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json"
)


def _latest_goes_flux() -> tuple[float | None, str | None]:
    """Prefer a lightweight SWPC X-ray JSON pull so News stays snappy."""
    try:
        response = requests.get(
            _GOES_XRAY_JSON,
            timeout=(3, 12),
            headers={"User-Agent": "ZGIIS/1.0 (Zimbabwe space-weather dashboard)"},
        )
        response.raise_for_status()
        rows = response.json()
        if not isinstance(rows, list):
            return None, None
        for row in reversed(rows):
            if not isinstance(row, dict):
                continue
            energy = str(row.get("energy") or "")
            # Long band 0.1–0.8 nm drives the NOAA R scale.
            if "0.1-0.8" not in energy and "0.1–0.8" not in energy:
                continue
            try:
                flux = float(row.get("flux"))
            except (TypeError, ValueError):
                continue
            if math.isfinite(flux) and flux > 0:
                stamp = row.get("time_tag") or row.get("observed_time")
                return flux, stamp if isinstance(stamp, str) else None
    except Exception as exc:  # noqa: BLE001
        log.debug("GOES flux for radio blackout unavailable: %s", exc)
    return None, None


def build_radio_blackout(*, force_refresh: bool = False) -> dict[str, Any]:
    """Aggregate live D-RAP map metadata + Zimbabwe HAF sample + GOES R scale."""
    import time

    now = time.time()
    if not force_refresh and _CACHE["payload"] and now - float(_CACHE["ts"]) < _CACHE_TTL_S:
        return _CACHE["payload"]

    fetched_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    payload: dict[str, Any] = {
        "mode": "unavailable",
        "updated_utc": fetched_at,
        "product_valid_at": None,
        "xray_message": None,
        "proton_message": None,
        "estimated_recovery": None,
        "zimbabwe_haf_mhz": None,
        "zimbabwe_lat": _ZW_LAT,
        "zimbabwe_lon": _ZW_LON,
        "goes_r_scale": r_scale_from_xray_flux(None),
        "images": {
            "global": _DRAP_GLOBAL_PNG,
            "north_pole": _DRAP_NORTH_PNG,
            "south_pole": _DRAP_SOUTH_PNG,
        },
        "source": "NOAA SWPC D-RAP",
        "source_url": _PRODUCT_PAGE,
        "disclaimer": (
            "D-RAP shows the highest frequency affected by about 1 dB absorption on the "
            "sunlit ionosphere. Effects are immediate with flare X-rays and concern HF radio "
            "on Earth’s dayside — not a geomagnetic storm forecast."
        ),
        "error": None,
    }

    try:
        response = requests.get(
            _DRAP_TEXT,
            timeout=(4, 20),
            headers={"User-Agent": "ZGIIS/1.0 (Zimbabwe space-weather dashboard)"},
        )
        response.raise_for_status()
        text = response.text
    except Exception as exc:  # noqa: BLE001
        payload["error"] = f"D-RAP text feed unavailable: {exc}"
        _CACHE.update({"ts": now, "payload": payload})
        return payload

    payload["product_valid_at"] = _header_field(text, _VALID_AT)
    payload["xray_message"] = _header_field(text, _XRAY_MSG)
    payload["proton_message"] = _header_field(text, _PROTON_MSG)
    payload["estimated_recovery"] = _header_field(text, _RECOVERY)

    lons, lats, grid = _parse_grid(text)
    payload["zimbabwe_haf_mhz"] = _nearest_haf(lons, lats, grid, _ZW_LAT, _ZW_LON)

    flux, flux_time = _latest_goes_flux()
    scale = r_scale_from_xray_flux(flux)
    scale["observed_at"] = flux_time
    payload["goes_r_scale"] = scale
    payload["mode"] = "live"
    payload["error"] = None

    _CACHE.update({"ts": now, "payload": payload})
    return payload
