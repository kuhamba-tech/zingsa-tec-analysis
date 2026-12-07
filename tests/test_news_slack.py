"""Space Weather News Slack delivery for #space-weather-news only."""

from __future__ import annotations

import zgiis.space_weather.news_slack as news_slack
import zgiis.space_weather.slack_alerts as slack_alerts


def _sample_bulletin():
    return {
        "period_end": "2026-12-03T08:00:00+00:00",
        "metrics": {
            "speed": {"latest": 390.0, "change": -2.2, "trend": "Relatively stable"},
            "density": {"latest": 2.71},
            "bt": {"latest": 5.1},
            "bz": {"latest": -1.2},
            "dst": {"latest": -18.0},
            "kp": {"latest": 2.0},
            "vtec": {"latest": 42.45, "daily_mean": 27.81},
        },
        "bz": {"southward_percent": 40.0, "longest_southward_minutes": 15},
        "solar": {
            "active_regions": 4,
            "flux_level": "B3.8",
            "r_level": "R0",
            "hour_flares": {},
            "earth_directed_cme": False,
            "coronal_stream": True,
            "aia193": {"url": "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg", "image_time": "2026-12-03"},
        },
        "solar_gallery": [
            {
                "key": "aia193",
                "title": "AIA 193 Å",
                "url": "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg",
                "image_time": "2026-12-03",
            }
        ],
        "public_article": {"did_you_know": {"title": "TEC", "body": "TEC measures electrons."}},
    }


def test_news_slack_stays_off_without_news_webhook(monkeypatch):
    monkeypatch.setenv("SLACK_WEBHOOK_URL", "https://hooks.slack.com/services/T/B/storm")
    monkeypatch.delenv("SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL", raising=False)
    assert news_slack.news_slack_configured() is False
    ok, detail = news_slack.post_news_slack("ZINGSA news")
    assert ok is False
    assert "SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL" in detail


def test_format_uses_news2_broadcast_script():
    text = news_slack.format_news_slack_message(_sample_bulletin())
    assert "CORONAL HOLES AND SOLAR WIND OUTLOOK" in text
    assert "WHAT COULD THIS MEAN FOR ZIMBABWE?" in text
    assert "390 km/s" in text
    assert "Monitoring the Sun. Understanding Earth. Protecting Zimbabwe." in text


def test_dispatch_attaches_labeled_images(monkeypatch):
    monkeypatch.setenv("SLACK_SPACE_WEATHER_NEWS_WEBHOOK_URL", "https://hooks.slack.com/services/T/B/news")
    monkeypatch.setenv("STORM_ALERT_DRY_RUN", "false")
    monkeypatch.setattr(
        "zgiis.space_weather.dashboard_snapshot.wait_for_current_tec_map",
        lambda **_kwargs: True,
    )
    monkeypatch.setattr(news_slack, "news_image_attachments", lambda _b: [
        ("2 · AIA 193 Å — candidate coronal holes", "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg"),
    ])
    captured = {}

    class Response:
        status_code = 200

    def capture(url, json, timeout):
        captured["json"] = json
        return Response()

    monkeypatch.setattr(slack_alerts.requests, "post", capture)
    result = news_slack.dispatch_hourly_news_slack(_sample_bulletin())
    assert result["ok"] is True
    assert result["image_count"] == 1
    assert "390 km/s" in captured["json"]["text"]
    assert "AIA 193" in captured["json"]["attachments"][0]["text"]


def test_publish_posts_slack_only_when_created(monkeypatch):
    from zgiis.db import advisory_centre_db
    from zgiis.space_weather.hourly_bulletin import publish_hourly_bulletin
    from tests.test_hourly_bulletin import bulletin, panel, timed

    saved = {}
    dispatched = {"n": 0}

    class Archive:
        ready = True

        def save_draft(self, record, *, publish_hourly):
            key = record["advisory_id"]
            if key in saved:
                return False
            saved[key] = record
            return True

    def fake_dispatch(_bulletin_payload):
        dispatched["n"] += 1
        return {"ok": True, "detail": "slack sent", "image": True, "channel": "#space-weather-news"}

    monkeypatch.setattr(advisory_centre_db, "AdvisoryCentreDB", Archive)
    monkeypatch.setattr("zgiis.space_weather.news_slack.dispatch_hourly_news_slack", fake_dispatch)
    report = bulletin({"solar_wind": panel("speed", timed([440, 445, 448, 450]))})
    first = publish_hourly_bulletin(report)
    second = publish_hourly_bulletin(report)
    assert first["created"] is True
    assert first["slack"]["ok"] is True
    assert second["reason"] == "unchanged"
    assert dispatched["n"] == 1
