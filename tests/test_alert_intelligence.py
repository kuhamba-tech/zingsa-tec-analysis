from zgiis.ai.alert_intelligence import build_alert_intelligence


def test_local_gnss_alert_drives_survey_and_aviation_actions():
    assessment = build_alert_intelligence(
        {
            "kp": 5.0,
            "dst": -45.0,
            "plasma_speed": 560.0,
            "mean_vtec": 118.0,
            "s4": 0.7,
            "gnss_risk": "high",
            "stations_online": 12,
            "updated_utc": "2026-12-07T10:00:00Z",
        },
        [{
            "alert_id": "gnss-1",
            "title": "Zimbabwe GNSS disturbance",
            "message": "Measured S4 crossed 0.5.",
            "severity": "warning",
            "authority": "zimbabwe_gnss",
            "category": "zimbabwe_gnss",
            "observed_value": 0.7,
            "threshold": 0.5,
            "unit": "",
            "observation_time": "2026-12-07T10:00:00Z",
            "source": "ZINGSA CORS",
        }],
        [],
    )

    assert assessment["level"] == "high"
    assert assessment["confidence"] == "high"
    assert "local operational response" in assessment["explanation"]
    survey = next(row for row in assessment["actions"] if row["audience"].startswith("Surveying"))
    assert survey["risk"] == "high"
    assert "Delay centimetre-critical work" in survey["steps"][0]


def test_missing_indicators_are_unavailable_not_normal():
    assessment = build_alert_intelligence({}, [], [])

    assert assessment["level"] == "low"
    assert assessment["confidence"] == "low"
    assert len(assessment["data_gaps"]) == 8
    assert "unavailable" in assessment["explanation"].lower() or assessment["data_gaps"]
    assert assessment["requires_operator_review"] is False


def test_solar_radiation_alert_does_not_claim_geomagnetic_grid_support():
    assessment = build_alert_intelligence(
        {"kp": 0.0, "dst": -10.0},
        [{
            "alert_id": "electron-1",
            "title": "NOAA electron alert",
            "message": "Electron 2 MeV integral flux exceeded 1000 pfu.",
            "severity": "warning",
            "authority": "official_noaa",
            "category": "solar_activity",
            "source": "NOAA SWPC",
        }],
        [{
            "alert_id": "ekf-1",
            "parameter": "mean_vtec",
            "severity": "High",
        }],
    )

    assert "solar or radiation-environment event" in assessment["explanation"]
    power = next(row for row in assessment["actions"] if row["audience"] == "Power utilities")
    assert power["risk"] == "low"
