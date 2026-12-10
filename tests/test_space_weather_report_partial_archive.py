from unittest.mock import patch

import pandas as pd

from zgiis.space_weather.report_builder import build_space_weather_report


def test_report_handles_archive_without_optional_tec_column():
    archive = pd.DataFrame(
        [
            {
                "time": pd.Timestamp("2026-08-25T06:00:00Z"),
                "kp": 2.0,
                "dst": -12.0,
                "f107": 138.0,
                "plasma_speed": 352.0,
                "s4": 0.05,
                "gnss_risk": "Low",
                "gnss_risk_score": 0.0,
            }
        ]
    )

    solar = {
        "flare_source": "test catalogue",
        "hole_source": "NASA SDO AIA 193 Å candidate coronal-hole detection",
        "noticeable_flare_count": 0,
        "flare_count": 0,
        "flares": [],
        "hole_samples": [],
        "paragraphs": ["Solar event lookup is stubbed in this archive test."],
    }
    with patch(
        "zgiis.db.space_weather_db.read_log_dataframe",
        return_value=archive,
    ), patch(
        "zgiis.space_weather.report_builder.build_report_solar_events",
        return_value=solar,
    ), patch(
        "zgiis.space_weather.report_builder.build_report_driver_cross",
        return_value={
            "coverage": {},
            "samples": [],
            "extremes": [],
            "charts": {},
            "paragraphs": ["Driver cross-reference is stubbed in this archive test."],
        },
    ):
        report = build_space_weather_report("daily")

    assert report["sample_count"] == 1
    tec = next(parameter for parameter in report["parameters"] if parameter["name"] == "TEC (Network Mean)")
    assert tec["current"] is None
    assert tec["trend"] == "stable"
    assert report["charts"]["tec"] == [None]
    assert report["generated_utc"].endswith("Z")
    assert "+00:00Z" not in report["generated_utc"]
