from __future__ import annotations

from zgiis.space_weather import solar_activity as sa


def test_noaa_flares_to_donki_maps_goes_rows():
    rows = [
        {
            "begin_time": "2026-08-21T17:45:00Z",
            "max_time": "2026-08-21T17:53:00Z",
            "max_class": "C3.4",
        }
    ]
    out = sa._noaa_flares_to_donki(rows)
    assert len(out) == 1
    assert out[0]["classType"] == "C3.4"
    assert out[0]["beginTime"] == "2026-08-21T17:45:00Z"


def test_noaa_alerts_to_cme_filters_cme_messages():
    alerts = [
        {
            "product_id": "A30F",
            "issue_datetime": "2026-08-26 16:36:10.973",
            "message": "WATCH: Geomagnetic Storm Category G2 Predicted",
        },
        {
            "product_id": "CME1",
            "issue_datetime": "2026-08-26 10:00:00.000",
            "message": "CME observed with partial halo Earth-directed signature",
        },
    ]
    out = sa._noaa_alerts_to_cme(alerts)
    assert len(out) == 1
    assert out[0]["linkedEvents"] is True


def test_noaa_kp_to_storms_counts_g1_plus():
    rows = [
        {"time_tag": "2026-08-21T00:00:00", "kp": 3.0, "observed": "observed"},
        {"time_tag": "2026-08-21T03:00:00", "kp": 5.5, "observed": "observed"},
        {"time_tag": "2026-08-21T06:00:00", "kp": 6.2, "observed": "observed"},
    ]
    out = sa._noaa_kp_to_storms(rows)
    assert len(out) == 2
    assert out[0]["allKpIndex"][0]["kpIndex"] == 6


def test_noaa_goes_active_regions_list_individual_flares():
    flares = [
        {"flrID": "NOAA-GOES-1", "classType": "M1.0", "beginTime": "2026-08-25T03:55:00Z", "sourceLocation": "GOES"},
        {"flrID": "NOAA-GOES-2", "classType": "C2.0", "beginTime": "2026-08-21T18:25:00Z", "sourceLocation": "GOES"},
    ]
    rows = sa.build_donki_active_regions(flares)
    assert len(rows) == 2
    assert rows[0]["latest"] == "M1.0"
    assert "M1.0" in rows[0]["id"]


def test_event_feed_source_noaa():
    assert sa._event_feed_source(["noaa_flares", "noaa_cme_alerts"], "live") == "noaa_swpc"
    assert sa._event_feed_source(["nasa_flares"], "live") == "nasa_donki"
    alerts = [
        {
            "product_id": "CME1",
            "issue_datetime": "2026-08-26 10:00:00.000",
            "message": "CME eruption detected",
        }
    ]
    flares, cmes, storms, sources, status, note = sa._resolve_event_feeds(
        using_demo=True,
        results={
            "flares": None,
            "cmes": None,
            "storms": None,
            "noaa_flares": [
                {"begin_time": "2026-08-21T17:45:00Z", "max_class": "C1.1", "max_time": "2026-08-21T17:50:00Z"}
            ],
            "noaa_kp": [{"time_tag": "2026-08-21T03:00:00", "kp": 5.0, "observed": "observed"}],
        },
        alerts=alerts,
    )
    assert status == "live"
    assert len(flares) == 1
    assert len(cmes) == 1
    assert len(storms) == 1
    assert "NOAA SWPC" in note
    assert any(s.startswith("noaa_") for s in sources)


def test_southward_duration_minutes_continuous():
    rows = [
        {"time_tag": "2026-09-17T06:00:00Z", "bz_gsm": 2.0, "active": True},
        {"time_tag": "2026-09-17T06:10:00Z", "bz_gsm": -1.0, "active": True},
        {"time_tag": "2026-09-17T06:20:00Z", "bz_gsm": -4.0, "active": True},
        {"time_tag": "2026-09-17T06:47:00Z", "bz_gsm": -8.0, "active": True},
    ]
    assert sa._southward_duration_minutes(rows) == 37


def test_southward_duration_northward_is_zero():
    rows = [
        {"time_tag": "2026-09-17T06:00:00Z", "bz_gsm": -5.0, "active": True},
        {"time_tag": "2026-09-17T06:10:00Z", "bz_gsm": 1.5, "active": True},
    ]
    assert sa._southward_duration_minutes(rows) == 0


def test_dynamic_pressure_npa():
    assert sa._dynamic_pressure_npa(5.0, 400.0) == round(1.6726e-6 * 5.0 * 400.0 ** 2, 2)
    assert sa._dynamic_pressure_npa(None, 400.0) is None


def test_late_xray_keeps_independent_wind_and_event_feeds(monkeypatch):
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc).isoformat()
    monkeypatch.setattr(sa, "_CACHE", {})
    monkeypatch.setattr(sa, "_LAST_GOOD", None)
    monkeypatch.setattr(sa, "_nasa_api_key", lambda: ("test", False))

    def fetch(url, **kwargs):
        if url == sa.NOAA_MAG_1D_URL:
            return [{"time_tag": now, "bt": 5, "bz_gsm": -3}]
        if url == sa.NOAA_PLASMA_1D_URL:
            return [{"time_tag": now, "proton_speed": 420, "proton_density": 3}]
        if url in (sa.NOAA_XRAY_1D_URL, sa.NOAA_XRAY_7D_URL):
            return None
        return []

    monkeypatch.setattr(sa, "_soft_fetch_json", fetch)
    data = sa.get_solar_activity()
    assert data["mode"] == "partial"
    assert data["flux"] is None
    assert data["solarWind"]["bz"] == -3
    assert data["solarWind"]["speed"] == 420
    assert data["donki_status"] == "live"


def test_seven_day_goes_can_supply_current_flux(monkeypatch):
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc).isoformat()
    monkeypatch.setattr(sa, "_CACHE", {})
    monkeypatch.setattr(sa, "_LAST_GOOD", None)
    monkeypatch.setattr(sa, "_LAST_GOOD_TS", 0)
    monkeypatch.setattr(sa, "_soft_fetch_json", lambda url, **kw: [
        {"time_tag": now, "energy": "0.1-0.8nm", "flux": 2e-6}
    ] if url == sa.NOAA_XRAY_7D_URL else None)
    data = sa.get_solar_activity()
    assert data["feed_status"]["goes_xray"]["fresh"]
    assert data["flux"] == 2e-6


def test_background_refresh_keeps_previous_values_and_shares_work(monkeypatch):
    from threading import Event
    import time
    previous = {"mode": "partial", "flux": None}
    monkeypatch.setattr(sa, "_CACHE", {"test": {"ts": time.time() - 40, "data": previous}})
    monkeypatch.setattr(sa, "_REFRESHES", {})
    gate = Event()
    calls = []

    def load():
        calls.append(1)
        gate.wait(2)
        return {"mode": "partial", "flux": 1e-6}

    try:
        assert sa._cached("test", load) == previous
        assert sa._cached("test", load) == previous
    finally:
        gate.set()
    assert sa._REFRESHES["test"].result(timeout=3)["flux"] == 1e-6
    assert len(calls) == 1
