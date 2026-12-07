"""Scharr and half-window TEC gradients."""
from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

import numpy as np

from zgiis.maps.tec_gradients import _vtec_field, gradient_maps_from_pierce_points, scharr_magnitude
from zgiis.maps.zimbabwe_land import cell_intersects_zimbabwe


def test_scharr_unit_ramp_is_one_tecu_per_degree():
    grid = np.tile(np.arange(7, dtype=float), (7, 1))
    magnitude = scharr_magnitude(grid)
    assert abs(float(magnitude[3, 3]) - 1.0) < 1e-9


def test_scharr_constant_field_is_zero():
    magnitude = scharr_magnitude(np.full((7, 7), 18.0))
    assert abs(float(magnitude[3, 3])) < 1e-9


def test_vtec_map_carries_measurement_window_and_observation_time_across_cat_midnight():
    end = datetime(2026, 12, 3, 22, 5, tzinfo=timezone.utc)
    start = end - timedelta(minutes=15)
    observed = end - timedelta(minutes=2)
    points = [(observed, lat, lon, 22.0)
              for lat in (-22.0, -21.0, -20.0, -19.0) for lon in (28.0, 29.0, 30.0)]
    field = _vtec_field(points, start, end)
    assert field["available"]
    assert field["window_start"] == start.isoformat()
    assert field["window_end"] == end.isoformat()
    assert field["observed_at"] == observed.isoformat()
    assert field["label"] == "2026-12-03 23:50–2026-12-04 00:05 CAT"
    assert "observed_at" not in _vtec_field([], start, end)


def test_temporal_gradient_is_half_window_difference_per_minute():
    now = datetime(2026, 10, 28, 7, 30, tzinfo=timezone.utc)
    points = []
    for half, tec in ((14, 10.0), (4, 10.75)):
        stamp = now - timedelta(minutes=half)
        for lat in (-22, -21, -20, -19):
            for lon in (28, 29, 30, 31):
                points.append((stamp, float(lat), float(lon), tec))
    payload = gradient_maps_from_pierce_points(points, now=now)
    assert payload["available"] is True
    assert payload["temporal_available"] is True
    assert payload["spatial_max_tecu_per_deg"] == 0
    values = [cell for row in payload["temporal"] for cell in row if cell is not None]
    assert values
    assert abs(values[0] - 0.1) < 1e-3
    assert payload["temporal_max_tecu_per_min"] == payload["temporal_min_tecu_per_min"]


def test_cells_without_pierce_points_stay_empty():
    now = datetime(2026, 10, 28, 7, 30, tzinfo=timezone.utc)
    points = []
    stamp = now - timedelta(minutes=5)
    for lat in (-22, -21, -20, -19):
        for lon in (28, 29, 30, 31):
            points.append((stamp, float(lat), float(lon), 12.0))
    payload = gradient_maps_from_pierce_points(points, now=now)
    assert payload["available"] is True
    assert payload["temporal_available"] is False
    assert payload["temporal"] is None


def test_gradient_cells_outside_zimbabwe_stay_empty():
    now = datetime(2026, 10, 28, 7, 30, tzinfo=timezone.utc)
    points = []
    stamp = now - timedelta(minutes=5)
    for lat in (-22, -21, -20, -19):
        for lon in (28, 29, 30, 31):
            points.append((stamp, float(lat), float(lon), 12.0))
    for lat in (-14, -13):
        for lon in (28, 29, 30):
            points.append((stamp, float(lat), float(lon), 40.0))
    payload = gradient_maps_from_pierce_points(points, now=now)
    assert payload["available"] is True
    lat0 = payload["lat0"]
    lon0 = payload["lon0"]
    filled = 0
    for i, row in enumerate(payload["spatial"]):
        for j, cell in enumerate(row):
            if cell is None:
                continue
            filled += 1
            assert cell_intersects_zimbabwe(lat0 + i, lon0 + j)
    assert filled > 0
    foreign = [row for i, row in enumerate(payload["spatial"]) if lat0 + i >= -14]
    assert foreign
    for row in foreign:
        assert all(cell is None for cell in row)


def test_every_zimbabwe_cell_is_coloured_from_the_nearest_measured_bin():
    now = datetime(2026, 10, 28, 7, 30, tzinfo=timezone.utc)
    stamp = now - timedelta(minutes=5)
    points = []
    for lat in (-22, -21, -20):
        for lon in (28, 29, 30):
            points.append((stamp, float(lat), float(lon), 12.0))
    payload = gradient_maps_from_pierce_points(points, now=now)
    assert payload["available"] is True
    lat0 = payload["lat0"]
    lon0 = payload["lon0"]
    inside = 0
    missing = 0
    for i, row in enumerate(payload["spatial"]):
        for j, cell in enumerate(row):
            if not cell_intersects_zimbabwe(lat0 + i, lon0 + j):
                continue
            inside += 1
            if cell is None:
                missing += 1
    assert inside > 10
    assert missing == 0


def test_database_failure_is_not_reported_as_no_observations(monkeypatch):
    from datetime import datetime, timezone
    import psycopg2
    import pytest
    import zgiis.db.config as config
    from zgiis.maps.tec_gradients import _query_rows

    monkeypatch.setattr(config, "pooled_database_dsn", lambda: "test-database")

    def offline(*args, **kwargs):
        raise psycopg2.OperationalError("connection timed out")

    monkeypatch.setattr(config, "checkout", offline)
    with pytest.raises(RuntimeError, match="TEC database could not be reached"):
        _query_rows(datetime.now(timezone.utc))


def test_gradient_reads_use_literal_code_live_filter_for_partial_index(monkeypatch):
    import zgiis.db.config as config
    from zgiis.maps.tec_gradients import _dense_window_counts, _query_windows

    calls = []

    class Cursor:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, query, params=None):
            calls.append((query, params))

        def fetchall(self):
            return []

    class Connection:
        closed = 0

        def cursor(self):
            return Cursor()

    monkeypatch.setattr(config, "pooled_database_dsn", lambda: "test-database")
    monkeypatch.setattr(config, "checkout", lambda _dsn: Connection())
    monkeypatch.setattr(config, "release", lambda *_args, **_kwargs: None)

    start = datetime(2026, 10, 28, 7, 15, tzinfo=timezone.utc)
    end = start + timedelta(minutes=15)
    _query_windows([("window", start, end)])
    _dense_window_counts(start, end)

    reads = [(query, params) for query, params in calls if "FROM vtec_obs" in query]
    assert len(reads) == 2
    assert all("tec_method LIKE '%%code_live%%'" in query for query, _ in reads)
    assert all(
        params is not None and "%code_live%" not in params
        for _, params in reads
    )


def test_gradient_requests_share_one_cold_build_and_wait(monkeypatch):
    from concurrent.futures import Future
    import threading
    import zgiis.maps.tec_gradients as gradients

    future = Future()
    submissions = []

    class Pool:
        def submit(self, fn, **kwargs):
            submissions.append(kwargs)
            return future

    monkeypatch.setattr(gradients, "_build_pool", Pool())
    monkeypatch.setattr(gradients, "_build_job", None)
    monkeypatch.setattr(gradients, "_cache", None)
    monkeypatch.setattr(gradients, "_COLD_WAIT_S", 0.2)

    results = []

    def caller():
        results.append(gradients.build_tec_gradient_maps())

    threads = [threading.Thread(target=caller) for _ in range(2)]
    for thread in threads:
        thread.start()
    time.sleep(0.05)
    ready = {"available": True, "spatial": [[1.0]]}
    future.set_result(ready)
    for thread in threads:
        thread.join(timeout=2)

    assert len(submissions) == 1
    assert len(results) == 2
    assert all(item is ready for item in results)


def test_iono_requests_share_one_cold_build_and_wait(monkeypatch):
    from concurrent.futures import Future
    import threading
    import zgiis.maps.tec_gradients as gradients

    future = Future()
    submissions = []

    class Pool:
        def submit(self, fn, moment):
            submissions.append((fn, moment))
            return future

    monkeypatch.setattr(gradients, "_pair_pool", Pool())
    monkeypatch.setattr(gradients, "_pair_job", None)
    monkeypatch.setattr(gradients, "_pair_cache", None)
    monkeypatch.setattr(gradients, "_cached_yesterday_fields", lambda *_args: {})
    monkeypatch.setattr(gradients, "_COLD_WAIT_S", 0.2)

    results = []

    def caller():
        results.append(gradients.build_iono_vtec_pair())

    threads = [threading.Thread(target=caller) for _ in range(2)]
    for thread in threads:
        thread.start()
    # Both waiters share the one submitted job; finish it before they time out.
    time.sleep(0.05)
    future.set_result({
        "available": True,
        "message": "",
        "night": {"available": True},
        "morning": {"available": True},
        "noon": {"available": True},
        "current": {"available": True},
        "generated_at": "2026-12-07T09:00:00+00:00",
    })
    for thread in threads:
        thread.join(timeout=2)

    assert len(submissions) == 1
    assert len(results) == 2
    assert all(item["available"] for item in results)


def test_empty_noon_window_uses_the_next_dense_quarter_hour():
    from zgiis.maps.tec_gradients import _first_dense_windows

    after = datetime(2026, 11, 4, 10, 40, tzinfo=timezone.utc)
    counted = [
        (datetime(2026, 11, 4, 10, 30, tzinfo=timezone.utc), 900),
        (datetime(2026, 11, 4, 12, 45, tzinfo=timezone.utc), 12),
        (datetime(2026, 11, 4, 13, 0, tzinfo=timezone.utc), 1400),
        (datetime(2026, 11, 4, 13, 15, tzinfo=timezone.utc), 1500),
    ]
    chosen = _first_dense_windows(counted, after)
    assert chosen[0] == (
        datetime(2026, 11, 4, 13, 0, tzinfo=timezone.utc),
        datetime(2026, 11, 4, 13, 15, tzinfo=timezone.utc),
    )
    assert len(chosen) == 2


def test_sparse_live_window_prefers_the_latest_earlier_dense_quarter_hour():
    from zgiis.maps.tec_gradients import _latest_dense_windows

    before = datetime(2026, 12, 3, 22, 47, tzinfo=timezone.utc)
    counted = [
        (datetime(2026, 12, 3, 1, 30, tzinfo=timezone.utc), 900),
        (datetime(2026, 12, 3, 22, 30, tzinfo=timezone.utc), 12),
        (datetime(2026, 12, 3, 21, 45, tzinfo=timezone.utc), 1400),
        (datetime(2026, 12, 3, 22, 0, tzinfo=timezone.utc), 1500),
    ]
    chosen = _latest_dense_windows(counted, before)
    assert chosen[0] == (
        datetime(2026, 12, 3, 22, 0, tzinfo=timezone.utc),
        datetime(2026, 12, 3, 22, 15, tzinfo=timezone.utc),
    )
    assert chosen[1][0] == datetime(2026, 12, 3, 21, 45, tzinfo=timezone.utc)
