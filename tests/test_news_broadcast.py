"""Broadcast script for Slack Space Weather News (sample News2 format)."""

from __future__ import annotations

from zgiis.space_weather.news_broadcast import build_space_weather_news_script


def test_broadcast_script_matches_news2_sections_with_live_values():
    bulletin = {
        "period_end": "2026-12-03T08:00:00+00:00",
        "headline": "Solar winds continue to reach Earth",
        "metrics": {
            "speed": {"latest": 390.0, "change": -2.2, "trend": "Relatively stable"},
            "density": {"latest": 2.71},
            "bz": {"latest": -1.2},
            "dst": {"latest": -18.0},
            "kp": {"latest": 2.0},
            "vtec": {"latest": 42.45, "daily_mean": 27.81},
        },
        "solar": {
            "earth_directed_cme": False,
            "coronal_stream": True,
        },
        "public_article": {"headline": "Solar winds continue to reach Earth"},
    }
    text = build_space_weather_news_script(bulletin)
    assert "ZINGSA Space Weather News" in text
    assert "CORONAL HOLES AND SOLAR WIND OUTLOOK" in text
    assert "RECENT SOLAR ERUPTIONS" in text
    assert "WHAT COULD THIS MEAN FOR ZIMBABWE?" in text
    assert "SPACE WEATHER OUTLOOK" in text
    assert "390 km/s" in text
    assert "not absolute TEC alone" in text
    assert "Mobile phones and vehicle navigation" in text
    assert "Electricity generation and transmission" in text
    assert "Current TEC map of Zimbabwe" in text
    assert "Monitoring the Sun. Understanding Earth. Protecting Zimbabwe." in text
    assert "WHAT IS HAPPENING ON THE SUN?" not in text  # long TV script sections removed
