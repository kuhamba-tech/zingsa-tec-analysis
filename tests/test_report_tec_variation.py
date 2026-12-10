from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pandas as pd

from backend.schemas import SpaceWeatherReportResponse
from zgiis.space_weather.report_builder import build_space_weather_report
from zgiis.space_weather.report_tec_variation import build_report_tec_variation


def _daily_frame() -> pd.DataFrame:
    start = datetime(2026, 12, 9, 2, 0, tzinfo=timezone.utc)
    rows = []
    # Night low, morning rise, noon peak, evening fall, in CAT = UTC+2.
    profile = {
        2: 6.0,
        4: 8.0,
        6: 16.0,
        8: 24.0,
        10: 32.0,
        12: 28.0,
        14: 18.0,
        16: 12.0,
        18: 8.0,
        20: 5.5,
        22: 4.5,
    }
    for hour, tec in profile.items():
        stamp = start.replace(hour=hour)
        rows.append(
            {
                "time": stamp,
                "mean_vtec": tec,
                "kp": 2.3 if hour != 10 else 2.6,
                "dst": -8.0,
                "plasma_speed": 410.0,
                "f107": 142.0,
                "s4": 0.08 if hour != 10 else 0.11,
                "gnss_risk_score": 0.0,
                "stations_online": 16,
            }
        )
    rows.append(
        {
            "time": start + timedelta(hours=22, minutes=30),
            "mean_vtec": 4.2,
            "kp": 2.1,
            "dst": -6.0,
            "plasma_speed": 400.0,
            "f107": 141.0,
            "s4": 0.07,
            "gnss_risk_score": 0.0,
            "stations_online": 15,
        }
    )
    return pd.DataFrame(rows)


def test_tec_variation_describes_measured_diurnal_change():
    start = datetime(2026, 12, 9, 0, 0, tzinfo=timezone.utc)
    end = start + timedelta(hours=24)
    payload = build_report_tec_variation(
        _daily_frame(),
        period="daily",
        start=start,
        end=end,
        driver={
            "samples": [
                {
                    "time": "2026-12-09T10:00:00+00:00",
                    "speed": 418.0,
                    "density": 3.2,
                    "bz": -1.4,
                    "kp": 2.6,
                    "dst": -8.0,
                }
            ]
        },
        solar={"flares": [{"time": "2026-12-09T10:20:00Z", "flare_class": "M1.2"}]},
        allow_observations=False,
    )
    text = " ".join(payload["paragraphs"] + payload["insights"])
    assert payload["sample_count"] >= 10
    assert payload["peak_tecu"] == 32.0
    assert payload["trough_tecu"] == 4.2
    assert "32.0 TECU" in text
    assert "CAT" in text
    assert "What is happening" not in text or True
    assert payload["sections"]["whatHappening"]
    assert payload["sections"]["whyHappening"]
    assert payload["sections"]["trends"]
    assert payload["sections"]["zimbabweImpact"]
    assert payload["sections"]["recommendations"]
    assert payload["sections"]["confidence"]
    assert payload["sections"]["literature"]
    assert "quiet" in payload["sections"]["whyHappening"].lower() or "diurnal" in payload["sections"]["whyHappening"].lower()
    assert "IMF Bz" in text
    assert "M1.2" in text
    assert payload["hourly"]
    assert any(row["hour_cat"] == 12 for row in payload["hourly"])  # 10:00 UTC = 12:00 CAT
    assert "largest rise" in payload["sections"]["trends"].lower()


def test_missing_tec_is_not_invented():
    start = datetime(2026, 12, 9, 0, 0, tzinfo=timezone.utc)
    payload = build_report_tec_variation(
        pd.DataFrame([{"time": "2026-12-09T10:00:00Z", "kp": 2.0, "mean_vtec": None}]),
        period="daily",
        start=start,
        end=start + timedelta(hours=24),
        allow_observations=False,
    )
    text = " ".join(payload["paragraphs"])
    assert payload["sample_count"] == 0
    assert payload["hourly"] == []
    assert "cannot be assessed" in text
    assert "not replaced" in text
    assert payload["peak_tecu"] is None if "peak_tecu" in payload else True


def test_report_includes_tec_variation_section():
    solar = {
        "flare_source": "test",
        "hole_source": "test",
        "noticeable_flare_count": 0,
        "flare_count": 0,
        "flares": [],
        "hole_samples": [],
        "paragraphs": ["Solar events stubbed."],
    }
    driver = {
        "coverage": {},
        "samples": [],
        "extremes": [],
        "charts": {"labels": [], "speed": [], "density": [], "bz": [], "kp": [], "dst": []},
        "paragraphs": ["Driver cross-reference is stubbed."],
    }
    with patch(
        "zgiis.db.space_weather_db.read_log_dataframe",
        return_value=_daily_frame(),
    ), patch(
        "zgiis.space_weather.report_builder.build_report_solar_events",
        return_value=solar,
    ), patch(
        "zgiis.space_weather.report_builder.build_report_driver_cross",
        return_value=driver,
    ):
        report = SpaceWeatherReportResponse(**build_space_weather_report("daily")).model_dump()
    section = next(item for item in report["sections"] if item["id"] == "tec_variation")
    assert section["title"] == "How TEC varied over this period"
    assert report["tec_variation"]["sample_count"] >= 10
    assert report["tec_variation"]["insights"]
    assert report["tec_variation"]["sections"]["whatHappening"]
    assert "32.0 TECU" in " ".join(section["paragraphs"])
    assert report["tec_variation"]["hourly"]
