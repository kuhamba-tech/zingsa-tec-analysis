"""16:00 CAT public coronal-hole Space Weather News edition."""

from __future__ import annotations

from datetime import datetime, timezone

from zgiis.space_weather.coronal_hole_news import (
    EDITION_CORONAL_PUBLIC,
    build_coronal_hole_public_script,
    coronal_hole_image_attachments,
)
from zgiis.space_weather.remote_media import coronal_hole_slots_cat, special_news_slots_cat


def test_coronal_hole_slot_defaults_to_16(monkeypatch):
    monkeypatch.delenv("ZGIIS_CORONAL_HOLE_NEWS_SLOTS_CAT", raising=False)
    assert coronal_hole_slots_cat() == ["16:00"]
    monkeypatch.delenv("ZGIIS_SOLAR_CYCLE_NEWS_SLOTS_CAT", raising=False)
    assert special_news_slots_cat() == ["10:00", "14:00", "16:00"]


def test_public_script_covers_coronal_hole_sections():
    text = build_coronal_hole_public_script(
        issued_at=datetime(2026, 12, 3, 14, 0, tzinfo=timezone.utc),
    )
    assert "LARGE CORONAL HOLES OBSERVED ON THE SUN" in text
    assert "Good day, Zimbabwe!" in text
    assert "WHAT ARE CORONAL HOLES?" in text
    assert "WHAT COULD THIS MEAN FOR ZIMBABWE?" in text
    assert "potential impacts, not confirmed disruptions" in text
    assert "SDO/AIA 211" in text
    assert "zingsa-gnss-tec.vercel.app/space-weather/" in text
    assert "#CoronalHoles" in text


def test_attachments_include_sdo_aia211(monkeypatch):
    frames = [
        {
            "key": "aia193",
            "title": "AIA 193 Å",
            "url": "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg",
            "image_time": "2026-12-03",
        }
    ]
    pictures = coronal_hole_image_attachments(frames)
    urls = [url for _, url in pictures]
    assert any("0211" in url for url in urls)
    assert any("0193" in url for url in urls)
    assert pictures[0][0].startswith("NASA SDO")


def test_dispatch_posts_script_and_images(monkeypatch):
    import zgiis.space_weather.news_slack as news_slack
    import zgiis.space_weather.slack_alerts as slack_alerts

    monkeypatch.setenv("SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL", "https://hooks.slack.com/services/T/B/news")
    monkeypatch.setenv("STORM_ALERT_DRY_RUN", "false")
    monkeypatch.setattr(
        news_slack,
        "coronal_hole_image_attachments",
        lambda: [
            (
                "NASA SDO · AIA 211 Å — Earth-facing coronal holes",
                "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0211.jpg",
            )
        ],
    )
    captured = {}

    class Response:
        status_code = 200

    def capture(url, json, timeout):
        captured["json"] = json
        return Response()

    monkeypatch.setattr(slack_alerts.requests, "post", capture)
    result = news_slack.dispatch_coronal_hole_news_slack()
    assert result["ok"] is True
    assert result["edition"] == EDITION_CORONAL_PUBLIC
    assert result["image_count"] == 1
    assert "LARGE CORONAL HOLES" in captured["json"]["text"]
    assert "0211.jpg" in captured["json"]["attachments"][0]["image_url"]
