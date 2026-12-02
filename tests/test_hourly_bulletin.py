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


def test_stale_forecast_excluded_and_regional_tec_has_station_provenance():
    report = bulletin(outlook=[{"date": NOW.date().isoformat(), "issued_utc": (NOW - timedelta(days=4)).isoformat()}],
                      stations=[{"station": "muto", "points": [{"time": NOW.isoformat(), "vtec_tecu": 31}]}])
    assert report["forecast"] == []
    assert report["regional_tec"][0]["stations"] == 1
    assert report["regional_tec"][0]["mean"] == 31
    assert report["regional_tec"][1]["mean"] is None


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
