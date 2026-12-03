"""Solar-cycle news editions (10:00 brief, 14:00 public) for #space-weather-news."""

from __future__ import annotations

from datetime import datetime, timezone

from zgiis.space_weather.remote_media import solar_cycle_slots_cat
from zgiis.space_weather.solar_cycle_news import (
    EDITION_BRIEF,
    EDITION_PUBLIC,
    build_solar_cycle_public_script,
    build_solar_cycle_update_payload,
    build_solar_cycle_update_script,
    edition_for_cat_slot,
    latest_observed_indices,
)


def _sample_payload():
    indices = {
        "mode": "live",
        "updated_utc": "2026-12-03T12:00:00Z",
        "source": "NOAA SWPC",
        "points": [
            {"time_tag": "2026-09", "ssn": 60.0, "f107": 120.0},
            {"time_tag": "2026-10", "ssn": 45.7, "f107": 108.47},
        ],
    }
    return {
        "ok": True,
        "observed": latest_observed_indices(indices),
        "predicted_ssn": 82.9,
        "predicted_f107": 122.9,
        "predicted_time_tag": "2026-10",
        "progression_png_url": (
            "https://www.ngdc.noaa.gov/stp/space-weather/swpc-products/"
            "solar_cycle_progression/2026/cycle_update_2026_10.png"
        ),
        "progression_time_tag": "2026-10",
        "source_page": "https://www.spaceweather.gov/products/solar-cycle-progression",
    }


def test_solar_cycle_slot_defaults_include_10_and_14(monkeypatch):
    monkeypatch.delenv("ZGIIS_SOLAR_CYCLE_NEWS_SLOTS_CAT", raising=False)
    assert solar_cycle_slots_cat() == ["10:00", "14:00"]
    monkeypatch.setenv("ZGIIS_SOLAR_CYCLE_NEWS_SLOTS_CAT", "10:00, 11:00")
    assert solar_cycle_slots_cat() == ["10:00", "11:00"]
    assert edition_for_cat_slot("10:00") == EDITION_BRIEF
    assert edition_for_cat_slot("14:00") == EDITION_PUBLIC


def test_brief_script_uses_live_ssn_and_f107_with_predicted():
    payload = _sample_payload()
    text = build_solar_cycle_update_script(
        payload,
        issued_at=datetime(2026, 12, 3, 8, 0, tzinfo=timezone.utc),
    )
    assert "THE SUN IS SLOWING DOWN" in text
    assert "45.7" in text
    assert "82.9" in text
    assert "108.47" in text or "108.5" in text
    assert "122.9" in text
    assert "CORONAL HOLES ARE BECOMING INCREASINGLY IMPORTANT" in text
    assert "WHAT DOES THIS MEAN FOR ZIMBABWE?" in text
    assert "zingsa-gnss-tec.vercel.app/space-weather/" in text


def test_public_script_explains_earth_and_zimbabwe():
    payload = _sample_payload()
    text = build_solar_cycle_public_script(
        payload,
        issued_at=datetime(2026, 12, 3, 12, 0, tzinfo=timezone.utc),
    )
    assert "THE SUN IS BECOMING LESS ACTIVE" in text
    assert "Good day, Zimbabwe!" in text
    assert "45.7" in text
    assert "82.9" in text
    assert "45% fewer sunspots" in text
    assert "0.1%" in text
    assert "CORONAL HOLES ARE BECOMING MORE IMPORTANT" in text
    assert "Have a wonderful day, Zimbabwe!" in text
    assert "cycle_update" not in text  # graphic is attachment, not inline URL required


def test_dispatch_attaches_progression_png_for_public_edition(monkeypatch):
    import zgiis.space_weather.news_slack as news_slack
    import zgiis.space_weather.slack_alerts as slack_alerts

    payload = _sample_payload()
    monkeypatch.setenv("SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL", "https://hooks.slack.com/services/T/B/news")
    monkeypatch.setenv("STORM_ALERT_DRY_RUN", "false")
    monkeypatch.setattr(news_slack, "solar_cycle_image_attachments", lambda _p: [
        (
            "Solar Cycle 25 progression · sunspot number & F10.7 radio flux (NOAA/SWPC) · October 2026",
            payload["progression_png_url"],
        )
    ])
    captured = {}

    class Response:
        status_code = 200

    def capture(url, json, timeout):
        captured["json"] = json
        return Response()

    monkeypatch.setattr(slack_alerts.requests, "post", capture)
    result = news_slack.dispatch_solar_cycle_news_slack(payload, edition=EDITION_PUBLIC)
    assert result["ok"] is True
    assert result["edition"] == EDITION_PUBLIC
    assert result["image_count"] == 1
    assert "THE SUN IS BECOMING LESS ACTIVE" in captured["json"]["text"]
    assert "Good day, Zimbabwe!" in captured["json"]["text"]
    assert "cycle_update_2026_10.png" in captured["json"]["attachments"][0]["image_url"]


def test_payload_ok_requires_observed_values(monkeypatch):
    monkeypatch.setattr(
        "zgiis.space_weather.solar_cycle_news.resolve_progression_assets",
        lambda **_kwargs: {"ok": False, "detail": "skip"},
    )
    monkeypatch.setattr(
        "zgiis.space_weather.solar_cycle_news.latest_observed_indices",
        lambda _indices=None: {"time_tag": None, "ssn": None, "f107": None},
    )
    payload = build_solar_cycle_update_payload(indices={"points": []})
    assert payload["ok"] is False
