from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pandas as pd

from backend.schemas import SpaceWeatherReportResponse
from zgiis.space_weather.report_builder import build_space_weather_report
from zgiis.space_weather.report_driver_cross import build_report_driver_cross


def _series():
    start = datetime(2026, 12, 9, 10, 0, tzinfo=timezone.utc)
    speed = []
    density = []
    bz = []
    kp = []
    dst = []
    for index in range(8):
        stamp = start + timedelta(hours=index)
        speed.append((stamp, 380.0 + index * 20))
        density.append((stamp, 2.0 + index * 0.4))
        bz.append((stamp, 2.5 - index))
        kp.append((stamp, 2.0 + (0.7 if index >= 5 else 0.0)))
        dst.append((stamp, -8.0 - index * 3))
    return start, start + timedelta(hours=8), {
        "speed": speed,
        "density": density,
        "bz": bz,
        "kp": kp,
        "dst": dst,
    }


def test_driver_cross_compares_speed_density_bz_kp_and_dst():
    start, end, series = _series()
    payload = build_report_driver_cross(start, end, "daily", series=series)
    text = " ".join(payload["paragraphs"])
    assert "solar-wind speed, proton density, IMF Bz, Kp and Dst" in text
    assert "fastest solar-wind speed" in text
    assert "highest proton density" in text
    assert "most southward IMF Bz" in text
    assert "highest Kp" in text
    assert "most negative Dst" in text
    assert "520" in text or "520 km/s" in text
    assert payload["samples"]
    assert payload["samples"][0]["speed"] is not None
    assert payload["samples"][0]["density"] is not None
    assert payload["samples"][0]["bz"] is not None
    assert payload["charts"]["bz"]
    south = next(row for row in payload["extremes"] if row["parameter"] == "most southward IMF Bz")
    assert south["bz"] < 0


def test_missing_driver_series_are_not_invented():
    start = datetime(2026, 12, 9, 10, 0, tzinfo=timezone.utc)
    payload = build_report_driver_cross(
        start,
        start + timedelta(hours=4),
        "daily",
        series={"speed": [], "density": [], "bz": [], "kp": [], "dst": []},
    )
    text = " ".join(payload["paragraphs"])
    assert "Unavailable in this period" in text
    assert "proton density" in text
    assert "IMF Bz" in text
    assert payload["samples"] == []


def test_report_includes_driver_cross_reference_section():
    start, end, series = _series()
    driver = build_report_driver_cross(start, end, "daily", series=series)
    solar = {
        "flare_source": "test",
        "hole_source": "test",
        "noticeable_flare_count": 0,
        "flare_count": 0,
        "flares": [],
        "hole_samples": [],
        "paragraphs": ["Solar events stubbed."],
    }
    with patch(
        "zgiis.db.space_weather_db.read_log_dataframe",
        return_value=pd.DataFrame([{"time": "2026-12-09T12:00:00Z", "kp": 2.0, "dst": -12, "plasma_speed": 410}]),
    ), patch(
        "zgiis.space_weather.report_builder.build_report_solar_events",
        return_value=solar,
    ), patch(
        "zgiis.space_weather.report_builder.build_report_driver_cross",
        return_value=driver,
    ):
        report = SpaceWeatherReportResponse(**build_space_weather_report("daily")).model_dump()
    section = next(item for item in report["sections"] if item["id"] == "driver_cross_reference")
    assert section["title"] == "Cross-reference of speed, Dst, Kp, IMF Bz and proton density"
    assert report["driver_cross"]["samples"]
    assert "proton density" in " ".join(section["paragraphs"])
