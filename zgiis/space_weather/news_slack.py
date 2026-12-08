"""Post ZINGSA Space Weather News only to Slack #space-weather-news.

Requires ``SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL`` — an Incoming Webhook created
for #space-weather-news. Never falls back to ``SLACK_WEBHOOK_URL``.

Messages use the full public broadcast script plus labeled solar/dashboard images.
"""
from __future__ import annotations

import logging
import os
from datetime import datetime, timezone
from typing import Any

from zgiis.space_weather.hourly_bulletin import CAT
from zgiis.space_weather.news_broadcast import build_space_weather_news_script
from zgiis.space_weather.coronal_hole_news import (
    EDITION_CORONAL_PUBLIC,
    build_coronal_hole_public_script,
    coronal_hole_image_attachments,
)
from zgiis.space_weather.solar_cycle_news import (
    EDITION_BRIEF,
    EDITION_PUBLIC,
    build_solar_cycle_script,
    build_solar_cycle_update_payload,
    edition_for_cat_slot,
    edition_title,
    solar_cycle_image_attachments,
)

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
    """Best-effort Slack post: full broadcast script + labeled images.

    TEC map screenshots are only attached after measured Current TEC is ready.
    Empty “Awaiting measured TEC” placeholders are never posted.
    """
    if not news_slack_configured():
        return {
            "ok": False,
            "detail": "SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL not set",
            "channel": NEWS_SLACK_CHANNEL,
        }
    text = format_news_slack_message(bulletin)
    # Wait for measured Current TEC before collecting attachments (rendered PNG, not HTML).
    try:
        from zgiis.space_weather.dashboard_snapshot import wait_for_current_tec_map

        wait_for_current_tec_map()
    except Exception:
        log.debug("TEC readiness wait skipped", exc_info=True)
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


def dispatch_solar_cycle_news_slack(
    payload: dict[str, Any] | None = None,
    *,
    edition: str = EDITION_BRIEF,
) -> dict[str, Any]:
    """Post a solar-cycle edition + NOAA progression graphic to #space-weather-news."""
    if not news_slack_configured():
        return {
            "ok": False,
            "detail": "SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL not set",
            "channel": NEWS_SLACK_CHANNEL,
            "edition": edition,
        }
    data = payload or build_solar_cycle_update_payload()
    text = build_solar_cycle_script(data, edition=edition)
    pictures = solar_cycle_image_attachments(data)[:_MAX_IMAGES]
    try:
        ok, detail = post_news_slack(text, image_urls=pictures or None)
    except Exception:
        log.exception("Solar-cycle News Slack dispatch failed (%s)", edition)
        return {
            "ok": False,
            "detail": "slack dispatch exception",
            "channel": NEWS_SLACK_CHANNEL,
            "edition": edition,
        }
    if ok:
        log.info(
            "Solar-cycle News Slack -> %s [%s]: %s (chars=%d images=%d)",
            NEWS_SLACK_CHANNEL,
            edition,
            detail,
            len(text),
            len(pictures),
        )
    else:
        log.warning("Solar-cycle News Slack failed (%s): %s", edition, detail)
    return {
        "ok": ok,
        "detail": detail,
        "image": bool(pictures),
        "image_count": len(pictures),
        "channel": NEWS_SLACK_CHANNEL,
        "chars": len(text),
        "edition": edition,
        "observed_month": (data.get("observed") or {}).get("time_tag"),
        "progression_month": data.get("progression_time_tag"),
    }


def publish_solar_cycle_news(
    *,
    edition: str | None = None,
    cat_slot: str | None = None,
) -> dict[str, Any]:
    """Archive once per CAT day+edition then Slack-dispatch the solar-cycle script."""
    from zgiis.db.advisory_centre_db import AdvisoryCentreDB

    resolved = edition or edition_for_cat_slot(cat_slot)
    payload = build_solar_cycle_update_payload()
    if not payload.get("ok"):
        return {
            "created": False,
            "reason": "solar_cycle_observations_unavailable",
            "edition": resolved,
            "slot_cat": cat_slot,
        }

    issued = datetime.now(tz=CAT)
    if resolved == EDITION_PUBLIC:
        reference = issued.strftime("ZSW-CYCLE-PUBLIC-%Y%m%d")
        body = "Public Solar Cycle 25 explainer with NOAA progression charts."
    else:
        reference = issued.strftime("ZSW-CYCLE-%Y%m%d")
        body = "Solar Cycle 25 brief update with NOAA progression charts."
    db = AdvisoryCentreDB()
    if not db.ready:
        return {
            "created": False,
            "reason": "archive_unavailable",
            "id": reference,
            "edition": resolved,
            "slot_cat": cat_slot,
        }

    created = db.save_draft(
        {
            "advisory_id": reference,
            "issued_utc": datetime.now(timezone.utc).isoformat(),
            "advisory_level": "GREEN",
            "statement": {
                "title": edition_title(resolved),
                "body": body,
                "reference": reference,
            },
            "forecast_snapshot": {
                "edition": resolved,
                "slot_cat": cat_slot,
                "observed": payload.get("observed"),
                "predicted_ssn": payload.get("predicted_ssn"),
                "predicted_f107": payload.get("predicted_f107"),
                "progression_png_url": payload.get("progression_png_url"),
            },
            "hourly_bulletin": {
                "edition": resolved,
                "slot_cat": cat_slot,
                "payload": payload,
                "script": build_solar_cycle_script(payload, edition=resolved, issued_at=issued),
            },
        },
        publish_hourly=True,
    )
    result: dict[str, Any] = {
        "created": created,
        "reason": "published" if created else "unchanged",
        "id": reference,
        "edition": resolved,
        "slot_cat": cat_slot,
    }
    if created:
        try:
            result["slack"] = dispatch_solar_cycle_news_slack(payload, edition=resolved)
        except Exception:
            result["slack"] = {
                "ok": False,
                "detail": "slack dispatch exception",
                "edition": resolved,
            }
    return result


def dispatch_coronal_hole_news_slack() -> dict[str, Any]:
    """Post the 16:00 CAT coronal-hole public edition + NASA SDO imagery."""
    if not news_slack_configured():
        return {
            "ok": False,
            "detail": "SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL not set",
            "channel": NEWS_SLACK_CHANNEL,
            "edition": EDITION_CORONAL_PUBLIC,
        }
    text = build_coronal_hole_public_script()
    pictures = coronal_hole_image_attachments()[:_MAX_IMAGES]
    try:
        ok, detail = post_news_slack(text, image_urls=pictures or None)
    except Exception:
        log.exception("Coronal-hole News Slack dispatch failed")
        return {
            "ok": False,
            "detail": "slack dispatch exception",
            "channel": NEWS_SLACK_CHANNEL,
            "edition": EDITION_CORONAL_PUBLIC,
        }
    if ok:
        log.info(
            "Coronal-hole News Slack -> %s: %s (chars=%d images=%d)",
            NEWS_SLACK_CHANNEL,
            detail,
            len(text),
            len(pictures),
        )
    else:
        log.warning("Coronal-hole News Slack failed: %s", detail)
    return {
        "ok": ok,
        "detail": detail,
        "image": bool(pictures),
        "image_count": len(pictures),
        "channel": NEWS_SLACK_CHANNEL,
        "chars": len(text),
        "edition": EDITION_CORONAL_PUBLIC,
    }


def publish_coronal_hole_news(*, cat_slot: str | None = None) -> dict[str, Any]:
    """Archive once per CAT day then Slack-dispatch the coronal-hole public edition."""
    from zgiis.db.advisory_centre_db import AdvisoryCentreDB

    issued = datetime.now(tz=CAT)
    reference = issued.strftime("ZSW-CORONAL-%Y%m%d")
    script = build_coronal_hole_public_script(issued_at=issued)
    db = AdvisoryCentreDB()
    if not db.ready:
        return {
            "created": False,
            "reason": "archive_unavailable",
            "id": reference,
            "edition": EDITION_CORONAL_PUBLIC,
            "slot_cat": cat_slot or "16:00",
        }

    created = db.save_draft(
        {
            "advisory_id": reference,
            "issued_utc": datetime.now(timezone.utc).isoformat(),
            "advisory_level": "YELLOW",
            "statement": {
                "title": (
                    "LARGE CORONAL HOLES OBSERVED ON THE SUN — "
                    "COULD EARTH EXPERIENCE SOLAR STORMS IN THE COMING DAYS?"
                ),
                "body": "Public coronal-hole outlook with NASA SDO imagery.",
                "reference": reference,
            },
            "forecast_snapshot": {
                "edition": EDITION_CORONAL_PUBLIC,
                "slot_cat": cat_slot or "16:00",
            },
            "hourly_bulletin": {
                "edition": EDITION_CORONAL_PUBLIC,
                "slot_cat": cat_slot or "16:00",
                "script": script,
            },
        },
        publish_hourly=True,
    )
    result: dict[str, Any] = {
        "created": created,
        "reason": "published" if created else "unchanged",
        "id": reference,
        "edition": EDITION_CORONAL_PUBLIC,
        "slot_cat": cat_slot or "16:00",
    }
    if created:
        try:
            result["slack"] = dispatch_coronal_hole_news_slack()
        except Exception:
            result["slack"] = {
                "ok": False,
                "detail": "slack dispatch exception",
                "edition": EDITION_CORONAL_PUBLIC,
            }
    return result
