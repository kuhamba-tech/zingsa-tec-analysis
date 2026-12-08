"""Capture the public Space Weather page and publish it for Slack.

Slack incoming webhooks can show an image only from a public https address.
The capture is best-effort: a failed screenshot does not block the advisory text.
Current TEC for Slack is a rendered PNG of the measured grid (never a browser
screenshot of the HTML “Waiting for measured Current TEC” page). If the map is
not ready in time, that image is omitted for the send.
"""
from __future__ import annotations

import logging
import os
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

import requests

log = logging.getLogger(__name__)

_PAGE = "https://zingsa-gnss-tec.vercel.app/space-weather/"
_BUCKET = "advisory-snapshots"
_TEC_WAIT_S = 90.0
_TEC_POLL_S = 5.0
_MESSAGE_VIEWS = (
    (
        "metrics",
        "https://zingsa-gnss-tec.vercel.app/api/space-weather-metrics-image/",
        "Live metrics",
    ),
    (
        "solar",
        "https://zingsa-gnss-tec.vercel.app/space-weather/capture/solar/",
        "Solar activity",
    ),
    (
        "tec",
        # Rendered PNG of the measured Current TEC grid — never a browser “waiting” placeholder.
        "https://zingsa-gnss-tec.vercel.app/api/space-weather-tec-image/",
        "6 · Current TEC map · Zimbabwe",
    ),
)


def deployment_label() -> str:
    """Identity of the running deployment. Each deploy gets its own image folder."""
    raw = os.getenv("VERCEL_DEPLOYMENT_ID") or os.getenv("VERCEL_GIT_COMMIT_SHA") or "local"
    safe = "".join(ch for ch in raw if ch.isalnum() or ch in "-_")[:40]
    return safe or "local"


def snapshot_object_path(issued_at: datetime | None = None, token: str | None = None) -> str:
    """A new storage path for every message. Never reuses an earlier screenshot."""
    issued = issued_at or datetime.now(timezone.utc)
    if issued.tzinfo is None:
        issued = issued.replace(tzinfo=timezone.utc)
    stamp = issued.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    unique = token or secrets.token_hex(4)
    return f"space-weather/{deployment_label()}/{stamp}-{unique}.png"


def _capture_png(token: str, page: str | None = None, *, wait_seconds: int = 10) -> bytes | None:
    # thum.io keeps one image per address for hours. The deployment id and a
    # new token on every capture force a fresh view for that send.
    target = page or _PAGE
    separator = "&" if "?" in target else "?"
    fresh = f"{target}{separator}deployment={deployment_label()}&shot={token}"
    wait = max(5, min(int(wait_seconds), 25))
    shot = f"https://image.thum.io/get/png/noanimate/maxAge/0/wait/{wait}/width/1440/{fresh}"
    try:
        response = requests.get(shot, timeout=55 + wait, headers={"User-Agent": "ZINGSA-space-weather"})
    except Exception:
        log.warning("Space Weather screenshot request failed")
        return None
    if response.status_code >= 400 or not response.content.startswith(b"\x89PNG"):
        log.warning("Space Weather screenshot was not a PNG (HTTP %s)", response.status_code)
        return None
    if len(response.content) < 20_000:
        log.warning("Space Weather screenshot was too small to be the dashboard")
        return None
    return response.content


def _public_url(base: str, object_path: str) -> str:
    return f"{base}/storage/v1/object/public/{_BUCKET}/{object_path}"


def _store_png(png: bytes, object_path: str) -> str | None:
    base = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not base.startswith("https://") or not key:
        return None
    headers = {"Authorization": f"Bearer {key}", "apikey": key}
    try:
        requests.post(
            f"{base}/storage/v1/bucket",
            headers={**headers, "Content-Type": "application/json"},
            json={"id": _BUCKET, "name": _BUCKET, "public": True},
            timeout=15,
        )
        uploaded = requests.post(
            f"{base}/storage/v1/object/{_BUCKET}/{object_path}",
            headers={
                **headers,
                "Content-Type": "image/png",
                "cache-control": "no-store",
                "x-upsert": "false",
            },
            data=png,
            timeout=30,
        )
    except Exception:
        log.warning("Space Weather screenshot upload failed")
        return None
    if uploaded.status_code >= 400:
        log.warning("Space Weather screenshot upload rejected with HTTP %s", uploaded.status_code)
        return None
    image_url = _public_url(base, object_path)
    try:
        check = requests.head(image_url, timeout=15)
    except Exception:
        return None
    if check.status_code >= 400:
        log.warning("Published screenshot was not publicly readable (HTTP %s)", check.status_code)
        return None
    return image_url


def publish_dashboard_snapshot(issued_at: datetime | None = None) -> str | None:
    """Publish one new full-dashboard screenshot for this deployment and this message."""
    token = secrets.token_hex(4)
    png = _capture_png(token)
    if png is None:
        return None
    return _store_png(png, snapshot_object_path(issued_at, token))


def _field_has_measured_grid(field: Any) -> bool:
    if not isinstance(field, dict) or not field.get("available"):
        return False
    grid = field.get("grid")
    if not isinstance(grid, list) or not grid:
        return False
    if field.get("lat0") is None or field.get("lon0") is None:
        return False
    return True


def current_tec_map_ready() -> bool:
    """True when the Current TEC map has real measured pierce-point coverage."""
    try:
        from zgiis.maps.tec_gradients import build_iono_vtec_pair

        pair = build_iono_vtec_pair()
    except Exception:
        log.warning("Current TEC readiness check failed", exc_info=True)
        return False
    if not isinstance(pair, dict):
        return False
    return _field_has_measured_grid(pair.get("current"))


def wait_for_current_tec_map(
    *,
    timeout_s: float = _TEC_WAIT_S,
    poll_s: float = _TEC_POLL_S,
) -> bool:
    """Poll until the Current TEC map is measured, or the wait expires."""
    deadline = time.monotonic() + max(0.0, timeout_s)
    while True:
        if current_tec_map_ready():
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(max(0.5, poll_s))


def _publish_view(key: str, page: str, label: str, issued_at: datetime | None, token: str) -> tuple[str, str] | None:
    if key == "metrics":
        png = _rendered_png(page, label="Planetary Kp advisory", timeout=45)
    elif key == "tec":
        # Warm the measured Current TEC product, then fetch a rendered PNG.
        # Never thum.io-screenshot the HTML “Waiting for measured Current TEC” page.
        if not wait_for_current_tec_map():
            log.warning("Skipping TEC Slack image — measured Current TEC map is not ready yet")
            return None
        png = _rendered_png(page, label="Current TEC map", timeout=95)
    else:
        png = _capture_png(f"{token}-{key}", page)
    if png is None:
        return None
    image_url = _store_png(png, snapshot_object_path(issued_at, f"{token}-{key}"))
    if not image_url:
        return None
    return label, image_url


def _rendered_png(url: str, *, label: str, timeout: int = 45) -> bytes | None:
    try:
        response = requests.get(url, timeout=timeout)
        response.raise_for_status()
    except requests.RequestException:
        log.warning("%s image request failed", label)
        return None
    if not response.content.startswith(b"\x89PNG\r\n\x1a\n"):
        log.warning("%s image was not a PNG", label)
        return None
    return response.content


def _metrics_png(url: str) -> bytes | None:
    """Backward-compatible alias used by older tests/callers."""
    return _rendered_png(url, label="Planetary Kp advisory", timeout=45)


def publish_message_views(issued_at: datetime | None = None) -> list[tuple[str, str]]:
    """Fresh live-metrics, solar, and Current TEC images for this message."""
    token = secrets.token_hex(4)
    with ThreadPoolExecutor(max_workers=len(_MESSAGE_VIEWS)) as pool:
        found = list(
            pool.map(
                lambda view: _publish_view(view[0], view[1], view[2], issued_at, token),
                _MESSAGE_VIEWS,
            )
        )
    return [row for row in found if row]


def publish_png_bytes(png: bytes, *, issued_at: datetime | None = None, token: str | None = None) -> str | None:
    """Upload an already-rendered PNG for Slack (for example a TEC map capture)."""
    if not png.startswith(b"\x89PNG"):
        return None
    return _store_png(png, snapshot_object_path(issued_at, token or secrets.token_hex(4)))
