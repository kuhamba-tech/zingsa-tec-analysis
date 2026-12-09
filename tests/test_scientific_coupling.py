from datetime import datetime, timezone

from zgiis.ai.space_weather import coupling_evidence, graph_evidence


NOW = datetime(2026, 12, 9, 12, tzinfo=timezone.utc)


def test_proxy_uses_coincident_inputs_and_preserves_northward_sign():
    monitor = {
        "solar_wind": {"times": ["2026-12-09T11:58:00Z", "2026-12-09T11:59:00Z"], "speed": [650, 900]},
        "imf": {"times": ["2026-12-09T11:58:00Z"], "bz": [-8]},
    }
    assert "+5.20 mV/m" in coupling_evidence(monitor, NOW)[0]
    monitor["imf"]["bz"] = [8]
    assert "-5.20 mV/m" in coupling_evidence(monitor, NOW)[0]
    monitor["imf"]["times"] = ["2026-12-09T11:57:00Z"]
    assert "unavailable" in coupling_evidence(monitor, NOW)[0]


def test_southward_run_does_not_bridge_a_missing_interval():
    monitor = {
        "solar_wind": {"times": ["2026-12-09T11:59:00Z"], "speed": [650]},
        "imf": {
            "times": ["2026-12-09T11:54:00Z", "2026-12-09T11:58:00Z", "2026-12-09T11:59:00Z"],
            "bz": [-5, -6, -8],
        },
    }
    assert "at least 1.0 min" in coupling_evidence(monitor, NOW)[-1]


def test_graph_reports_sample_statistics_without_claiming_an_anomaly(monkeypatch):
    from zgiis.ai import space_weather

    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return NOW

    monkeypatch.setattr(space_weather, "datetime", FrozenDateTime)
    monkeypatch.setattr(space_weather, "build_heliospheric_monitor", lambda **_: {
        "solar_wind": {
            "times": ["2026-12-09T11:59:00Z", "2026-12-09T11:02:00Z", "2026-12-09T10:59:00Z"],
            "speed": [650, 365, 999],
        },
    })
    evidence = " ".join(graph_evidence("wind", 1))
    assert "285.0 km/s; +78.1%" in evidence
    assert "507.5 km/s" in evidence
    assert "999" not in evidence
    assert "does not establish an anomaly" in evidence
