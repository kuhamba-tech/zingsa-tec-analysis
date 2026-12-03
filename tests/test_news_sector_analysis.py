"""Sector-driven Space Weather News drivers (not absolute TEC alone)."""

from __future__ import annotations

from zgiis.space_weather.news_sector_analysis import analyse_news_sectors


def test_sectors_weigh_anomaly_gradient_roti_not_tec_alone():
    analysis = analyse_news_sectors({
        "metrics": {
            "vtec": {"latest": 42.0, "daily_mean": 28.0},
            "s4": {"latest": 0.12},
            "speed": {"latest": 390.0},
            "bz": {"latest": -1.0},
            "kp": {"latest": 2.0},
            "dst": {"latest": -10.0},
        },
        "local": {"roti_max": 0.2, "gradient_max": 1.0},
        "solar": {"flux_level": "B3.8", "r_level": "R0"},
        "bz": {},
    })
    mobile = analysis["sectors"]["mobile_navigation"]
    assert "vtec" in mobile["parameters"]
    assert "tec_anomaly" in mobile["parameters"]
    assert "spatial_gradient" in mobile["parameters"]
    assert "Absolute TEC alone does not establish" in mobile["public"]
    assert analysis["summary"]["rule"].startswith("Public news must not declare disruption from absolute TEC alone")
    assert analysis["sectors"]["electricity"]["parameters"] == [
        "imf_bz", "solar_wind", "kp", "dst", "local_dbdt", "gic",
    ]
    assert "ROTI" in analysis["sectors"]["surveying"]["public"]
    assert "flare" in analysis["sectors"]["telecommunications"]["public"].lower() or "X-ray" in analysis["sectors"]["telecommunications"]["public"]


def test_missing_rtk_is_stated_not_invented():
    surveying = analyse_news_sectors({"metrics": {}, "local": {}, "solar": {}, "bz": {}})["sectors"]["surveying"]
    assert "RTK fix rate is not supplied" in surveying["public"]
    assert "Cycle-slip counts are not supplied" in surveying["public"]


def test_hour_matched_tec_and_proton_flux_are_separate_from_operational_performance():
    analysis = analyse_news_sectors({
        "metrics": {"vtec": {"latest": 48, "daily_mean": 20}, "proton_10": {"latest": 25}},
        "station_tec": {"mean": 32, "matched_current_mean": 30, "previous_day_mean": 25, "reference_stations": 3},
        "local": {"gnss_risk": "High", "rtk_fix_rate": 93, "gic_est_a": 2},
        "solar": {"hour_flares": {"largest": {"class": "M2.1"}}, "r_level": "Below R1 threshold"},
    })["sectors"]
    mobile = analysis["mobile_navigation"]["observed"]
    assert mobile["vtec_tecu"] == 32
    assert mobile["same_cat_hour_change_percent"] == 20
    assert mobile["tec_anomaly_percent"] is None
    assert analysis["telecommunications"]["observed"]["flare_class"] == "M2.1"
    assert analysis["aviation"]["observed"]["radiation_scale"] == "S1"
    assert analysis["aviation"]["observed"]["gnss_integrity"] is None
    assert analysis["mining_construction"]["observed"]["rtk_fix_availability_percent"] is None
    assert analysis["electricity"]["observed"]["gic_observed_a"] is None
