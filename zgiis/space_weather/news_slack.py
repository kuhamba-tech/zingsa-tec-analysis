"""Post ZINGSA Space Weather News only to Slack #space-weather-news.

Requires ``SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL`` — an Incoming Webhook created
for #space-weather-news. Never falls back to ``SLACK_WEBHOOK_URL``.

Messages use the full public broadcast script plus labeled solar/dashboard images.
"""
from __future__ import annotations

import logging
import os
from typing import Any

from zgiis.space_weather.news_broadcast import build_space_weather_news_script

log = logging.getLogger(__name__)

NEWS_SLACK_CHANNEL = "#space-weather-news"
_MAX_IMAGES = 5


def news_webhook_url() -> str:
    return os.getenv("SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL", "").strip()


def news_slack_configured() -> bool:
    url = news_webhook_url()
    return url.startswith("https://") and " " not in url


def _news_dry_run() -> bool:
    raw = os.getenv("SPACE_WEATHER_NEWS_SLACK_DRY_RUN")
    if raw is None or not raw.strip():
        raw = os.getenv("STORM_ALERT_DRY_RUN", "true")
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _public_https(url: str | None) -> str | None:
    clean = str(url or "").strip()
    if clean.startswith("https://") and " " not in clean:
        return clean
    return None


def news_image_attachments(bulletin: dict[str, Any]) -> list[tuple[str, str]]:
    """Labeled https images matching the broadcast sections."""
    pictures: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(label: str, url: str | None) -> None:
        clean = _public_https(url)
        if not clean or clean in seen or len(pictures) >= _MAX_IMAGES:
            return
        seen.add(clean)
        pictures.append((label, clean))

    # Prefer the Zimbabwe Current TEC map for section 6 (skies above Zimbabwe).
    try:
        from zgiis.space_weather.dashboard_snapshot import publish_message_views

        for label, url in publish_message_views():
            lower = label.lower()
            if "tec" in lower or lower.startswith("6 ·"):
                add("6 · Current TEC map · Zimbabwe", url)
            elif "metric" in lower:
                add("4 · Live solar wind & geomagnetic metrics", url)
            elif "solar" in lower:
                add("1 · Solar activity page", url)
            else:
                add(label, url)
    except Exception:
        log.debug("News Slack dashboard snapshots skipped", exc_info=True)

    for image in bulletin.get("solar_gallery") or []:
        key = str((image or {}).get("key") or "")
        title = str((image or {}).get("title") or key or "Solar image")
        time = str((image or {}).get("image_time") or "").strip()
        if key == "aia193":
            label = "2 · AIA 193 Å — candidate coronal holes"
        elif "lasco" in key.lower() or "cme" in title.lower():
            label = "3 · Coronagraph — recent solar eruptions"
        else:
            label = f"1 · Earth-facing Sun — {title}"
        if time:
            label = f"{label} · {time}"
        add(label, (image or {}).get("url") or (image or {}).get("fallback_url"))

    solar = bulletin.get("solar") or {}
    aia = solar.get("aia193") or {}
    add("2 · AIA 193 Å — candidate coronal holes", aia.get("url") or aia.get("fallback_url"))

    return pictures


def format_news_slack_message(bulletin: dict[str, Any]) -> str:
    """Full TV-style broadcast script filled with live bulletin observations."""
    return build_space_weather_news_script(bulletin)


def post_news_slack(
    text: str,
    *,
    image_url: str | None = None,
    image_urls: list[tuple[str, str]] | None = None,
) -> tuple[bool, str]:
    """Send news text + images to #space-weather-news only. Never logs the URL."""
    if not news_slack_configured():
        return False, "SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL not set"
    from zgiis.space_weather.slack_alerts import post_slack_to

    return post_slack_to(
        news_webhook_url(),
        text,
        dry_run=_news_dry_run(),
        image_url=image_url,
        image_urls=image_urls,
    )


def dispatch_hourly_news_slack(bulletin: dict[str, Any]) -> dict[str, Any]:
    """Best-effort Slack post: full broadcast script + labeled images."""
    if not news_slack_configured():
        return {
            "ok": False,
            "detail": "SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL not set",
            "channel": NEWS_SLACK_CHANNEL,
        }
    text = format_news_slack_message(bulletin)
    pictures = news_image_attachments(bulletin)
    try:
        ok, detail = post_news_slack(text, image_urls=pictures or None)
    except Exception:
        log.exception("Space Weather News Slack dispatch failed")
        return {"ok": False, "detail": "slack dispatch exception", "channel": NEWS_SLACK_CHANNEL}
    if ok:
        log.info(
            "Space Weather News Slack -> %s: %s (chars=%d images=%d)",
            NEWS_SLACK_CHANNEL,
            detail,
            len(text),
            len(pictures),
        )
    else:
        log.warning("Space Weather News Slack failed: %s", detail)
    return {
        "ok": ok,
        "detail": detail,
        "image": bool(pictures),
        "image_count": len(pictures),
        "channel": NEWS_SLACK_CHANNEL,
        "chars": len(text),
    }
