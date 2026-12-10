from unittest.mock import patch

import pandas as pd

from backend.schemas import SpaceWeatherReportResponse
from zgiis.space_weather.report_builder import build_space_weather_report, _trend


def report_for(rows):
    solar = {
        "flare_source": "test catalogue",
        "hole_source": "NASA SDO AIA 193 Å candidate coronal-hole detection",
        "noticeable_flare_count": 0,
        "flare_count": 0,
        "flares": [],
        "hole_samples": [],
        "paragraphs": ["Solar event lookup is stubbed in this archive test."],
    }
    driver = {
        "coverage": {"speed": 0, "density": 0, "bz": 0, "kp": 0, "dst": 0},
        "samples": [],
        "extremes": [],
        "charts": {"labels": [], "speed": [], "density": [], "bz": [], "kp": [], "dst": []},
        "paragraphs": ["Driver cross-reference is stubbed in this archive test."],
    }
    with patch("zgiis.db.space_weather_db.read_log_dataframe", return_value=pd.DataFrame(rows)) as read, patch(
        "zgiis.space_weather.report_builder.build_report_solar_events",
        return_value=solar,
    ), patch(
        "zgiis.space_weather.report_builder.build_report_driver_cross",
        return_value=driver,
    ):
        report = build_space_weather_report("daily")
    assert read.call_args.kwargs["resample"] is None
    # Verify the API schema retains the assessment rather than dropping it.
    return SpaceWeatherReportResponse(**report).model_dump()


def prose(report):
    return " ".join(p for section in report["sections"] for p in section["paragraphs"])


def test_quiet_report_does_not_claim_local_service_or_grid_impacts():
    report = report_for([{"time": "2026-11-09T10:00:00Z", "kp": 2.2, "dst": -24, "mean_vtec": 32}])
    assert "quiet planetary" in report["executive_summary"]
    assert "below" in report["executive_summary"]
    assert "Power-grid effects are not assessed" in prose(report)
    assert "does not establish RTK accuracy" in prose(report)
    assert "S4 observations are unavailable" in prose(report)
    assert "scientist review is recorded" in prose(report)
    assert any(card["id"] == "noon" for card in report["diurnal_cards"])
    noon = next(card for card in report["diurnal_cards"] if card["id"] == "noon")
    assert noon["status"] == "within_expected"
    assert "quiet-day expectation band" in prose(report)


def test_diurnal_anomaly_is_explained_scientifically():
    # 12:00 UTC = 14:00 CAT → noon window; 80 TECU is above the quiet noon band.
    report = report_for([{"time": "2026-11-09T12:00:00Z", "kp": 2.0, "mean_vtec": 80.0}])
    noon = next(card for card in report["diurnal_cards"] if card["id"] == "noon")
    assert noon["status"] == "above_expected"
    assert "Scientific anomaly note" in prose(report)
    assert "not automatic causation" in prose(report)

def test_earlier_storm_peak_survives_quiet_latest_record():
    report = report_for([
        {"time": "2026-11-09T09:00:00Z", "kp": 6, "dst": -110, "s4": .6},
        {"time": "2026-11-09T10:00:00Z", "kp": 2, "dst": -20, "s4": .1},
    ])
    assert "Kp reaching 6.0" in report["executive_summary"]
    assert report["impact"]["risk"] == "High"
    assert report["parameters"][0]["current"] == 2
    assert "No arrival-time forecast" in prose(report)


def test_missing_and_empty_archives_are_not_low_risk():
    for rows in ([], [{"time": "2026-11-09T10:00:00Z"}]):
        report = report_for(rows)
        assert report["impact"]["risk"] == "Unknown"
        assert "cannot be classified" in report["executive_summary"]
        assert len(report["sections"]) == 11  # daily includes Bulletin snapshot, graph cross-reference, solar events, driver cross-reference, and TEC variation
        assert any(section["id"] == "solar_events" for section in report["sections"])
        assert any(section["id"] == "driver_cross_reference" for section in report["sections"])
        assert any(section["id"] == "tec_variation" for section in report["sections"])
        assert "cannot be assessed" in " ".join(
            next(section["paragraphs"] for section in report["sections"] if section["id"] == "tec_variation")
        )
        assert "Unavailable parameters" in prose(report)
        assert any(section["id"] == "bulletin" for section in report["sections"])
        assert any(section["id"] == "cross_reference" for section in report["sections"])


def test_daily_bulletin_snapshot_uses_measured_values_only():
    report = report_for([
        {"time": "2026-11-09T10:00:00Z", "kp": 2.0, "dst": -15, "plasma_speed": 620, "mean_vtec": 28.0},
    ])
    bulletin = next(section for section in report["sections"] if section["id"] == "bulletin")
    text = " ".join(bulletin["paragraphs"])
    assert bulletin["title"] == "Bulletin snapshot"
    assert "Elevated Solar Wind — Geomagnetic Conditions Currently Quiet" in text
    assert "620 km/s" in text
    assert "not a geomagnetic storm" in text
    assert "28.0 TECU" in text
    assert "North/Central/South" in text
    assert "S4 is unavailable" in text


def test_cross_reference_compares_graphs_at_the_same_record():
    report = report_for([
        {
            "time": "2026-11-09T09:00:00Z",
            "kp": 2.0,
            "dst": -12.0,
            "plasma_speed": 360.0,
            "f107": 140.0,
            "mean_vtec": 22.0,
            "s4": 0.08,
            "gnss_risk_score": 0.0,
            "stations_online": 16,
        },
        {
            "time": "2026-11-09T12:00:00Z",
            "kp": 5.3,
            "dst": -62.0,
            "plasma_speed": 610.0,
            "f107": 148.0,
            "mean_vtec": 41.0,
            "s4": 0.34,
            "gnss_risk_score": 1.0,
            "stations_online": 14,
        },
    ])
    section = next(item for item in report["sections"] if item["id"] == "cross_reference")
    text = " ".join(section["paragraphs"])
    assert section["title"] == "Cross-reference of graphs in this period"
    assert "last 24 hours" in text
    assert "5.3" in text
    assert "610 km/s" in text
    assert "41.0 TECU" in text
    assert "same archived record" in text
    assert "IMF Bz" in text
    assert report["charts"]["wind"]
    assert report["charts"]["s4"]
    assert report["charts"]["f107"]


def test_negative_dst_trend_uses_direction_not_sign_of_baseline():
    assert _trend(pd.Series([-100, -100, -80, -80])) == "rising"
    assert _trend(pd.Series([-80, -80, -100, -100])) == "falling"
    assert _trend(pd.Series([-100, -100, -100, -100])) == "stable"
