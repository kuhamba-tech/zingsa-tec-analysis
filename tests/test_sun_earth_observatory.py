"""Shue magnetopause and observatory pressure helpers."""
from __future__ import annotations

import math
from unittest.mock import patch

import pytest

from datetime import datetime, timezone

from zgiis.space_weather.sun_earth_observatory import (
    _metric,
    build_sun_earth_observatory,
    proton_dynamic_pressure_npa,
    shue_flaring_parameter,
    shue_magnetopause_standoff_re,
)


@pytest.fixture(autouse=True)
def isolated_observatory_snapshot_cache(monkeypatch):
    monkeypatch.setattr("zgiis.space_weather.sun_earth_observatory._CORE_CACHE", {"ts": 0.0, "data": None})


def test_proton_dynamic_pressure_matches_nominal_formula():
    # n=5 cm⁻³, V=400 km/s → ≈ 1.34 nPa
    assert proton_dynamic_pressure_npa(5.0, 400.0) == round(1.6726e-6 * 5.0 * 400.0**2, 3)
    assert proton_dynamic_pressure_npa(None, 400.0) is None
    assert proton_dynamic_pressure_npa(5.0, 0.0) is None


def test_shue_standoff_quiet_conditions_near_ten_re():
    # Quiet-ish: Pdyn=2 nPa, Bz=0 → r0 roughly ~9–11 Re
    r0 = shue_magnetopause_standoff_re(2.0, 0.0)
    assert r0 is not None
    assert 8.5 <= r0 <= 11.5


def test_shue_standoff_compresses_under_high_pressure():
    quiet = shue_magnetopause_standoff_re(1.5, 0.0)
    compressed = shue_magnetopause_standoff_re(8.0, 0.0)
    assert quiet is not None and compressed is not None
    assert compressed < quiet


def test_shue_standoff_moves_inward_for_strong_southward_bz():
    north = shue_magnetopause_standoff_re(2.0, 5.0)
    south = shue_magnetopause_standoff_re(2.0, -10.0)
    assert north is not None and south is not None
    assert south < north


def test_shue_flaring_parameter_finite():
    alpha = shue_flaring_parameter(2.0, -5.0)
    assert alpha is not None
    assert math.isfinite(alpha)
    assert alpha > 0


def test_observatory_snapshot_disables_magnetopause_when_wind_missing():
    empty = {
        "mode": "unavailable",
        "source": "test",
        "updated_utc": None,
        "solar_wind": {"times": [], "speed": [], "density": [], "temperature": [], "pressure": []},
        "imf": {"times": [], "bt": [], "bz": [], "by": []},
        "kp": {"times": [], "observed": [], "predicted": []},
        "dst": {"times": [], "dst": []},
        "xray": {"times": [], "flux": []},
        "errors": {"solar_wind": "stale"},
    }
    with (
        patch(
            "zgiis.space_weather.sun_earth_observatory.build_heliospheric_monitor",
            return_value=empty,
        ),
        patch(
            "zgiis.space_weather.sun_earth_observatory.stable_monitor_frames",
            return_value=[],
        ),
    ):
        payload = build_sun_earth_observatory()
    assert payload["magnetopause"]["standoff_re"] is None
    assert payload["magnetopause"]["quality"] == "Unavailable"
    assert payload["solar_wind"]["speed"]["quality"] == "Unavailable"
    assert payload["sdo_frames"] == []


def test_observatory_metrics_skip_chart_history_and_context():
    module = "zgiis.space_weather.sun_earth_observatory"
    with (
        patch(f"{module}.build_heliospheric_monitor", return_value={"mode": "unavailable"}) as monitor,
        patch(f"{module}.build_observatory_context") as context,
    ):
        payload = build_sun_earth_observatory(include_context=False)

    monitor.assert_called_once_with(force_refresh=False, include_archive=False)
    context.assert_not_called()
    assert payload["sdo_frames"]


def test_observatory_zimbabwe_vtec_uses_live_cors_mean():
    empty = {
        "mode": "unavailable",
        "source": "test",
        "updated_utc": None,
        "solar_wind": {"times": [], "speed": [], "density": [], "temperature": [], "pressure": []},
        "imf": {"times": [], "bt": [], "bz": [], "by": []},
        "kp": {"times": [], "observed": [], "predicted": []},
        "dst": {"times": [], "dst": []},
        "xray": {"times": [], "flux": []},
        "errors": {},
    }
    with (
        patch(
            "zgiis.space_weather.sun_earth_observatory.build_heliospheric_monitor",
            return_value=empty,
        ),
        patch(
            "zgiis.space_weather.sun_earth_observatory.stable_monitor_frames",
            return_value=[],
        ),
        patch(
            "backend.routers.cors_network._safe_station_live_vtec",
            return_value={"harv": 28.8, "bulw": 27.2},
        ),
    ):
        payload = build_sun_earth_observatory(include_context=True)
    assert payload["zimbabwe_vtec"]["value"] == 28.0
    assert payload["zimbabwe_vtec"]["unit"] == "TECU"
    assert payload["zimbabwe_vtec"]["quality"] == "Current"
    assert "CORS" in payload["zimbabwe_vtec"]["source"]


def test_observatory_context_does_not_fetch_removed_earth_image():
    with patch(
        "zgiis.space_weather.sun_earth_observatory._try_latest_vtec",
        return_value={"value": 20.0, "unit": "TECU"},
    ):
        from zgiis.space_weather.sun_earth_observatory import build_observatory_context

        context = build_observatory_context()

    assert context["earth_epic"] is None
    assert context["zimbabwe_vtec"]["value"] == 20.0


def test_hourly_dst_quality_matches_kyoto_publication_cadence():
    """Kyoto/NOAA Dst is hourly — a 2–3 h old hour label is still Current/Delayed."""
    now = datetime(2026, 12, 7, 21, 5, tzinfo=timezone.utc)
    current = _metric(
        value=-15.0,
        unit="nT",
        time_tag="2026-12-07T18:00:00Z",
        now=now,
        source="Kyoto Dst",
        cadence="hourly",
    )
    delayed = _metric(
        value=-12.0,
        unit="nT",
        time_tag="2026-12-07T15:00:00Z",
        now=now,
        source="Kyoto Dst",
        cadence="hourly",
    )
    stale = _metric(
        value=-8.0,
        unit="nT",
        time_tag="2026-12-07T11:00:00Z",
        now=now,
        source="Kyoto Dst",
        cadence="hourly",
    )
    # 18:00 hour mean ends 19:00 → effective age ~2h05 at 21:05 → Current
    assert current["quality"] == "Current"
    # 15:00 hour mean ends 16:00 → effective age ~5h05 → Stale (>5h Delayed max)
    assert delayed["quality"] == "Stale"
    # Keep an explicit mid-lag Delayed case
    mid = _metric(
        value=-10.0,
        unit="nT",
        time_tag="2026-12-07T16:00:00Z",
        now=now,
        source="Kyoto Dst",
        cadence="hourly",
    )
    # 16:00 ends 17:00 → ~4h05 → Delayed
    assert mid["quality"] == "Delayed"
    assert stale["quality"] == "Stale"


def test_realtime_rtsw_still_stales_after_forty_five_minutes():
    now = datetime(2026, 12, 7, 21, 5, tzinfo=timezone.utc)
    wind = _metric(
        value=560.0,
        unit="km/s",
        time_tag="2026-12-07T19:09:00Z",
        now=now,
        source="NOAA RTSW",
        cadence="realtime",
    )
    assert wind["quality"] == "Stale"


def test_observatory_snapshot_computes_proton_pdyn_and_shue_from_live_inputs():
    live = {
        "mode": "live",
        "source": "NOAA",
        "updated_utc": "2026-12-04T20:00:00Z",
        "solar_wind": {
            "times": ["2026-12-04T20:00:00Z"],
            "speed": [420.0],
            "density": [4.0],
            "temperature": [1e5],
            "pressure": [None],
        },
        "imf": {"times": ["2026-12-04T20:00:00Z"], "bt": [6.0], "bz": [-4.0], "by": [1.0]},
        "kp": {"times": ["2026-12-04T18:00:00Z"], "observed": [3.0], "predicted": []},
        "dst": {"times": ["2026-12-04T19:00:00Z"], "dst": [-18.0]},
        "xray": {"times": ["2026-12-04T20:00:00Z"], "flux": [1e-6]},
        "errors": {},
    }
    frames = [{"key": "aia193", "title": "AIA 193", "url": "https://example.test/193.jpg"}]
    with (
        patch(
            "zgiis.space_weather.sun_earth_observatory.build_heliospheric_monitor",
            return_value=live,
        ),
        patch(
            "zgiis.space_weather.sun_earth_observatory.stable_monitor_frames",
            return_value=frames,
        ),
    ):
        payload = build_sun_earth_observatory()
    assert payload["mode"] == "live"
    assert payload["solar_wind"]["dynamic_pressure"]["value"] is not None
    assert payload["solar_wind"]["dynamic_pressure"]["quality"] == "Modelled"
    assert payload["magnetopause"]["standoff_re"] is not None
    assert payload["magnetopause"]["quality"] == "Modelled"
    assert len(payload["sdo_frames"]) == 1
