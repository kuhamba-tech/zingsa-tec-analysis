"""NASA DSCOVR EPIC natural-color Earth frames for the Sun–Earth Observatory."""
from __future__ import annotations

import logging
from datetime import datetime
from typing import Any

import requests

log = logging.getLogger(__name__)

_EPIC_API = "https://epic.gsfc.nasa.gov/api/natural"
_ZW_LON = 30.0
_ZW_LAT = -19.0

_CACHE: dict[str, Any] = {"ts": 0.0, "payload": None}
_CACHE_TTL_S = 30 * 60


def _epic_jpg_url(image: str, date_text: str) -> str | None:
    """Build archive JPG URL from EPIC metadata date + image name."""
    try:
        stamp = datetime.strptime(date_text[:19], "%Y-%m-%d %H:%M:%S")
    except ValueError:
        try:
            stamp = datetime.strptime(date_text[:10], "%Y-%m-%d")
        except ValueError:
            return None
    return (
        "https://epic.gsfc.nasa.gov/archive/natural/"
        f"{stamp:%Y}/{stamp:%m}/{stamp:%d}/jpg/{image}.jpg"
    )


def latest_epic_earth(*, prefer_africa: bool = True, force_refresh: bool = False) -> dict[str, Any] | None:
    """Return the newest EPIC natural frame, preferring Africa / Zimbabwe longitudes."""
    import time

    now = time.time()
    if not force_refresh and _CACHE["payload"] and now - float(_CACHE["ts"]) < _CACHE_TTL_S:
        return _CACHE["payload"]

    try:
        response = requests.get(
            _EPIC_API,
            timeout=(4, 20),
            headers={"User-Agent": "ZGIIS/1.0 (Zimbabwe space-weather dashboard)"},
        )
        response.raise_for_status()
        rows = response.json()
    except Exception as exc:  # noqa: BLE001
        log.warning("EPIC Earth API unavailable: %s", exc)
        return _CACHE["payload"]

    if not isinstance(rows, list) or not rows:
        return _CACHE["payload"]

    def score(row: dict[str, Any]) -> float:
        centroid = row.get("centroid_coordinates") or {}
        try:
            lat = float(centroid.get("lat"))
            lon = float(centroid.get("lon"))
        except (TypeError, ValueError):
            return 1e9
        # Prefer frames centred near Southern Africa.
        return abs(lon - _ZW_LON) + 0.35 * abs(lat - _ZW_LAT)

    chosen = min(rows, key=score) if prefer_africa else rows[0]
    if not isinstance(chosen, dict):
        return None

    image = chosen.get("image")
    date_text = chosen.get("date")
    if not isinstance(image, str) or not isinstance(date_text, str):
        return None
    url = _epic_jpg_url(image, date_text)
    if not url:
        return None

    centroid = chosen.get("centroid_coordinates") or {}
    payload = {
        "image": image,
        "date": date_text,
        "caption": chosen.get("caption"),
        "url": url,
        "centroid_lat": centroid.get("lat"),
        "centroid_lon": centroid.get("lon"),
        "source": "NASA DSCOVR EPIC",
        "source_url": "https://epic.gsfc.nasa.gov/",
        "quality": "Current",
        "note": (
            "Natural-colour full-disk Earth from DSCOVR at the Sun–Earth L1 point. "
            "Frame selected nearest Southern Africa when multiple daily images exist."
        ),
    }
    _CACHE.update({"ts": now, "payload": payload})
    return payload
