from datetime import datetime, timedelta, timezone

from zgiis.space_weather.hourly_bulletin import assess_metric, build_hourly_bulletin, bz_activity, flare_flux

NOW = datetime(2026, 11, 30, 9, tzinfo=timezone.utc)


def timed(values, minutes=(55, 40, 20, 5)):
    return [(NOW - timedelta(minutes=offset), value) for offset, value in zip(minutes, values)]


def panel(field, points):
    return {"times": [when.isoformat() for when, _ in points], field: [value for _, value in points]}


def bulletin(monitor=None, timelines=None, outlook=(), stations=()):
    return build_hourly_bulletin(monitor=monitor or {}, brief={}, timelines=timelines or {}, outlook=outlook, now=NOW, stations=stations)


def test_speed_screening_detects_acceleration_without_overstating_small_change():
    for values, trend in (([443, 440.6, 448.6, 442.1], "Relatively stable"), ([390, 420, 500, 570], "Increasing")):
        report = bulletin({"solar_wind": panel("speed", timed(values))})
        speed = report["metrics"]["speed"]
        assert speed["trend"] == trend
        assert round(speed["change"], 2) == round(values[-1] - values[0], 2)
        assert speed["span_minutes"] == 50
    lone = assess_metric(timed([450]), NOW, 15, True, timedelta(hours=1))
    assert lone["trend"] == "Insufficient coverage" and lone["change"] is None


def test_sustained_southward_detection_excludes_gaps_and_signed_percentages():
    readings = timed([-6, -8, -9, 1, -8, -9], (55, 50, 40, 30, 10, 5))
    result = bz_activity(readings, NOW)
    assert result["longest_strong_southward_minutes"] == 15
    assert result["below_5_minutes"] == 20
    assert result["south_to_north"] == 1
    report = bulletin({"imf": panel("bz", readings)})
    assert report["metrics"]["bz"]["percent"] is None
    assert "coupling" in report["headline"]


def test_proton_only_pressure_uses_co_timed_plasma_and_r_scale_boundaries():
    wind = panel("speed", timed([443] * 4))
    wind["density"] = [1.23] * 4
    report = bulletin({"solar_wind": wind, "xray": panel("flux", timed([3.79e-7] * 4))})
    assert round(report["metrics"]["pressure"]["latest"], 2) == .40
    assert report["solar"]["flux_level"] == "B3.8"
    for level, flux in enumerate((1e-5, 5e-5, 1e-4, 1e-3, 2e-3), 1):
        assert flare_flux(flux)[1] == f"R{level}"


def test_storm_and_elevated_tec_leave_local_evidence_separate():
    monitor = {"kp": panel("observed", timed([7], (20,)))}
    history = {"mean_vtec": [{"t": NOW.isoformat(), "v": 70}]}
    report = bulletin(monitor, history)
    assert "G3" in report["headline"]
    assert report["metrics"]["s4"]["latest"] is None
    assert report["metrics"]["vtec"]["trend"] == "Insufficient coverage"
    assert "before" in report["sections"][-1]["interpretation"]
    assert bulletin()["headline"] == "Space weather assessment limited by feed coverage"


def test_fresh_recorded_indices_fill_missing_or_stale_monitor_readings():
    history = {
        "kp": [{"t": (NOW - timedelta(hours=3)).isoformat(), "v": 3.3}],
        "dst": [{"t": (NOW - timedelta(hours=1)).isoformat(), "v": -12}],
        "solar_wind": [{"t": (NOW - timedelta(minutes=10)).isoformat(), "v": 410}],
    }
    monitor = {"solar_wind": panel("speed", timed([500], (90,)))}
    report = bulletin(monitor, history)
    for key, value in (("kp", 3.3), ("dst", -12), ("speed", 410)):
        assert report["metrics"][key]["latest"] == value
        assert "timeline" in report["metrics"][key]["source"].lower()
    electricity = report["sector_analysis"]["sectors"]["electricity"]
    assert electricity["observed"]["kp"] == 3.3
    assert electricity["observed"]["dst_nT"] == -12
    assert electricity["observed"]["solar_wind_km_s"] == 410
    assert "Kp 3.3" in electricity["public"]


def test_recorded_index_fallback_respects_observation_window_and_primary_source():
    history = {
        "kp": [{"t": (NOW + timedelta(minutes=1)).isoformat(), "v": 7}],
        "dst": [{"t": (NOW - timedelta(hours=3)).isoformat(), "v": -100}],
        "solar_wind": [{"t": (NOW - timedelta(minutes=5)).isoformat(), "v": 410}],
    }
    monitor = {"solar_wind": panel("speed", timed([450], (15,)))}
    report = bulletin(monitor, history)
    assert report["metrics"]["kp"]["latest"] is None
    assert report["metrics"]["dst"]["latest"] is None
    assert report["metrics"]["speed"]["latest"] == 450
    assert report["metrics"]["speed"]["source"].startswith("https://")


def test_stale_forecast_excluded_and_regional_tec_has_station_provenance():
    report = bulletin(outlook=[{"date": NOW.date().isoformat(), "issued_utc": (NOW - timedelta(days=4)).isoformat()}],
                      stations=[{"station": "muto", "points": [{"time": NOW.isoformat(), "vtec_tecu": 31}]}])
    assert report["forecast"] == []
    assert report["regional_tec"][0]["stations"] == 1
    assert report["regional_tec"][0]["mean"] == 31
    assert report["regional_tec"][1]["mean"] is None


def test_station_tec_keeps_valid_midday_values_above_50():
    """Zimbabwe EIA midday VTEC often exceeds 50 TECU; do not blank the news card."""
    report = bulletin(stations=[{
        "station": "muto",
        "points": [{"time": NOW.isoformat(), "vtec_tecu": 68.4, "obs_count": 4}],
    }])
    assert report["station_tec"]["mean"] == 68.4
    assert report["station_tec"]["stations"] == 1
    assert report["public_article"]["highlights"]["vtec_tecu"] == 68.4


def test_public_tec_weights_reporting_stations_and_matches_yesterday_at_same_cat_hour():
    def row(code, points):
        return {
            "station": code,
            "points": [{"time": (NOW - timedelta(minutes=age)).isoformat(), "vtec_tecu": value, "obs_count": count}
                       for age, value, count in points],
        }

    report = bulletin(
        timelines={"mean_vtec": [{"t": NOW.isoformat(), "v": 48}]},
        stations=[
            row("muto", [(45, 10, 2), (30, 20, 2), (15, 30, 2), (5, 40, 0), (1460, 12, 2)]),
            row("lupa", [(7, 32, 2), (1380, 35, 2)]),
            row("mata", [(66, 40, 2)]),
            row("unknown", [(2, 50, 2)]),
        ],
    )
    station_tec = report["station_tec"]
    assert station_tec["mean"] == 26
    assert station_tec["stations"] == 2
    assert station_tec["freshness_minutes"] == 7
    assert station_tec["regions_reporting"] == ["Northern", "Central"]
    assert station_tec["reference_stations"] == 1
    assert station_tec["matched_current_mean"] == 20
    assert station_tec["previous_day_mean"] == 12
    assert report["regional_tec"][2]["mean"] is None
    assert report["public_article"]["highlights"]["vtec_tecu"] == 26
    assert "same CAT hour yesterday" in report["whatsapp_public_detailed"]


def test_hourly_publication_is_idempotent_and_archives_structured_input(monkeypatch):
    from zgiis.db import advisory_centre_db
    from zgiis.space_weather.hourly_bulletin import publish_hourly_bulletin

    saved = {}

    class Archive:
        ready = True

        def save_draft(self, record, *, publish_hourly):
            assert publish_hourly
            key = record["advisory_id"]
            if key in saved:
                return False
            saved[key] = record
            return True

    monkeypatch.setattr(advisory_centre_db, "AdvisoryCentreDB", Archive)
    assert publish_hourly_bulletin(bulletin())["reason"] == "observations_unavailable"
    report = bulletin({"solar_wind": panel("speed", timed([440, 445, 448, 450]))})
    assert publish_hourly_bulletin(report)["created"]
    assert publish_hourly_bulletin(report)["reason"] == "unchanged"
    assert next(iter(saved.values()))["hourly_bulletin"] == report


def test_dual_audience_payload_includes_public_story_figures_and_whatsapp():
    wind = panel("speed", timed([443, 440.6, 448.6, 442.1]))
    wind["density"] = [1.23, 1.2, 1.25, 1.22]
    brief = {
        "monitor_images": [
            {
                "key": "aia193",
                "title": "AIA 193 Å",
                "url": "https://example.test/aia193.jpg",
                "image_time": "2026-11-30T08:00:00Z",
                "credit": "NASA SDO / GSFC",
            },
            {
                "key": "continuum",
                "title": "HMI continuum",
                "url": "https://example.test/hmi.jpg",
                "credit": "NASA SDO / GSFC",
            },
        ],
        "earth_facing_region_count": 2,
        "earth_directed_cme": False,
    }
    report = build_hourly_bulletin(
        monitor={"solar_wind": wind, "imf": panel("bz", timed([-1.2, -1.4, -1.1, -1.5]))},
        brief=brief,
        timelines={"mean_vtec": [{"t": (NOW - timedelta(minutes=offset)).isoformat(), "v": value}
                                 for offset, value in zip((55, 40, 20, 5), (38.0, 39.0, 39.5, 39.48))]},
        outlook=[{"date": NOW.date().isoformat(), "issued_utc": NOW.isoformat(),
                  "max_kp": 3, "r1_r2_percent": 5, "s1_percent": 1}],
        now=NOW,
    )
    assert report["rules_version"] == "hourly-science-v2"
    assert len(report["solar_gallery"]) == 2
    assert "speed" in report["series"] and len(report["series"]["speed"]) >= 3
    assert any(item["figure_type"] == "solar_image" for item in report["figure_plan"])
    assert any(item["figure_type"] == "line_chart" for item in report["figure_plan"])
    public = report["public_article"]
    assert "Zimbabwe" in public["headline"] or "solar" in public["headline"].lower()
    assert public["reading_minutes"] >= 5
    assert public["did_you_know"]["id"]
    assert "150 million" in public["welcome"]
    assert "IMF Bz" not in public["welcome"]
    assert report["engineer_article"]["headline"] == report["headline"]
    assert "whatsapp_public_detailed" in report and "ZINGSA" in report["whatsapp_public_short"]
    assert "video_narration" in report and report["video_minutes"] >= 5
    assert report["publish_slots_cat"] == ["08:00", "10:00", "13:00", "14:00", "16:00", "17:00"]
    assert report["remote_media"]["soho_lasco"] is None
    assert report["remote_media"]["stereo"] is None
    # Archive freeze: gallery URLs and series travel with the bulletin blob
    frozen = report["solar_gallery"][0]["url"]
    assert frozen == "https://example.test/aia193.jpg"


def test_missing_sdo_and_tec_omit_unsupported_figures_without_fabrication():
    report = bulletin({"solar_wind": panel("speed", timed([400, 410, 420, 430]))})
    assert report["solar_gallery"] == []
    assert report["public_article"]["highlights"]["vtec_tecu"] is None
    assert not any(item["figure_type"] == "tec_map" for item in report["figure_plan"])
    assert "do not establish widespread technological disruption" in report["whatsapp_public_short"].lower() or \
           "disruption" in report["whatsapp_public_short"].lower()


def test_publish_slots_and_remote_media_respect_configuration(monkeypatch):
    from zgiis.space_weather.remote_media import (
        hourly_news_slot_gate_enabled,
        publish_slots_cat,
        solar_cycle_slots_cat,
        remote_media_status,
    )

    monkeypatch.delenv("ZGIIS_HOURLY_NEWS_SLOTS_CAT", raising=False)
    assert publish_slots_cat() == ["08:00", "13:00", "17:00"]
    monkeypatch.setenv("ZGIIS_HOURLY_NEWS_SLOTS_CAT", "09:00, 15:00")
    assert publish_slots_cat() == ["09:00", "15:00"]
    monkeypatch.delenv("ZGIIS_SOLAR_CYCLE_NEWS_SLOTS_CAT", raising=False)
    assert solar_cycle_slots_cat() == ["10:00", "14:00"]
    monkeypatch.delenv("ZGIIS_HOURLY_NEWS_SLOT_GATE", raising=False)
    assert hourly_news_slot_gate_enabled() is True
    monkeypatch.setenv("ZGIIS_HOURLY_NEWS_SLOT_GATE", "0")
    assert hourly_news_slot_gate_enabled() is False
    status = remote_media_status()
    assert status["soho_lasco"] is None and status["stereo"] is None
    assert "not yet integrated" in status["note"]
