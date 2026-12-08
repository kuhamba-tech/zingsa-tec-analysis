"""Graph history is stored by metric and older days stay on the charts."""
from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from zgiis.space_weather.graph_archive import (
    _remove_invalid_pressure_bins,
    extend_monitor_payload,
    iter_monitor_rows,
    prepare_monitor_payload,
    snapshot_rows,
)


class GraphArchiveTests(unittest.TestCase):
    def test_scalar_snapshot_does_not_retimestamp_daily_f107(self) -> None:
        rows = list(snapshot_rows({
            "time": "2026-12-08T10:00:00Z",
            "f107": 125.0,
            "kp": 2.0,
        }))

        self.assertIn(("kp", "2026-12-08T10:00:00Z", 2.0), rows)
        self.assertFalse(any(metric == "f107" for metric, _, _ in rows))

    def test_dst_keeps_hourly_samples_across_archive_and_live_window(self) -> None:
        start = datetime(2026, 10, 26, tzinfo=timezone.utc)
        stamps = [start + timedelta(hours=i) for i in range(30 * 24)]
        archived, live = stamps[:552], stamps[552:]
        payload = {"dst": {"times": [stamp.isoformat() for stamp in live], "dst": [-12.0] * len(live), "unit": "nT"}}
        stored = {"dst": [(stamp, -18.0) for stamp in archived] + [(live[0], -99.0)]}

        dst = extend_monitor_payload(payload, stored)["dst"]

        self.assertEqual(dst["times"], [stamp.isoformat().replace("+00:00", "Z") for stamp in stamps])
        self.assertEqual(dst["dst"], [-18.0] * len(archived) + [-12.0] * len(live))
        self.assertEqual(dst["unit"], "nT")

    def test_wind_and_imf_keep_archived_quarter_hours(self) -> None:
        live_start = datetime(2026, 11, 18, 12, tzinfo=timezone.utc)
        live_times = [(live_start + timedelta(minutes=i)).isoformat() for i in range(1440)]
        archive_times = [live_start - timedelta(minutes=15 * i) for i in range(1, 97)]
        payload = {
            "solar_wind": {"times": live_times, "speed": [400.0] * len(live_times)},
            "imf": {"times": live_times, "bz": [-2.0] * len(live_times)},
        }
        stored = {
            "solar_wind_speed": [(stamp, 350.0) for stamp in archive_times],
            "imf_bz": [(stamp, -4.0) for stamp in archive_times],
        }

        merged = extend_monitor_payload(payload, stored)

        expected_history = [stamp.isoformat().replace("+00:00", "Z") for stamp in reversed(archive_times)]
        for panel in ("solar_wind", "imf"):
            self.assertEqual(merged[panel]["times"][:96], expected_history)
            self.assertEqual(merged[panel]["times"][-1], live_times[-1].replace("+00:00", "Z"))
            self.assertEqual(len(merged[panel]["times"]), 96 + 361)

    def test_monitor_rows_keep_each_series(self) -> None:
        payload = {
            "xray": {
                "times": ["2026-10-26T00:00:00Z"],
                "flux": [1.2e-6],
                "short_flux": [9.0e-7],
            },
            "imf": {"times": ["2026-10-26T00:01:00Z"], "bt": [5.0], "by": [1.0], "bz": [-2.0]},
            "solar_wind": {
                "times": ["2026-10-26T00:02:00Z"],
                "speed": [420.0],
                "density": [4.0],
                "temperature": [80000.0],
                "pressure": [0.112],
            },
            "dst": {"times": ["2026-10-26T00:00:00Z"], "dst": [-12.0]},
            "kp": {
                "times": ["2026-10-26T00:00:00Z"],
                "observed": [2.0],
                "estimated": [None],
                "predicted": [None],
            },
            "protons": {
                "times": ["2026-10-26T00:00:00Z"],
                "series": {">=10 MeV": [1.5]},
            },
        }
        metrics = {metric for metric, _time, _value in iter_monitor_rows(payload)}
        self.assertIn("xray_flux", metrics)
        self.assertIn("xray_short_flux", metrics)
        self.assertIn("imf_bz", metrics)
        self.assertIn("solar_wind_speed", metrics)
        self.assertIn("solar_wind_pressure", metrics)
        self.assertIn("proton_ge10mev", metrics)
        self.assertIn("kp_observed", metrics)

    def test_invalid_live_pressure_removes_its_stored_archive_bin(self) -> None:
        invalid_time = datetime(2026, 11, 19, 7, 17, tzinfo=timezone.utc)
        stored = {
            "solar_wind_pressure": [
                (datetime(2026, 11, 19, 7, 15, tzinfo=timezone.utc), 2.4),
                (datetime(2026, 11, 19, 7, 30, tzinfo=timezone.utc), 1.6),
            ],
            "solar_wind_speed": [
                (datetime(2026, 11, 19, 7, 15, tzinfo=timezone.utc), 430.0),
            ],
        }

        cleaned = _remove_invalid_pressure_bins(stored, [invalid_time])

        self.assertEqual(
            cleaned["solar_wind_pressure"],
            [(datetime(2026, 11, 19, 7, 30, tzinfo=timezone.utc), 1.6)],
        )
        self.assertEqual(cleaned["solar_wind_speed"], stored["solar_wind_speed"])

    def test_prepare_payload_omits_flagged_pressure_and_clears_archive_bin(self) -> None:
        times = [
            "2026-11-19T07:16:00Z",
            "2026-11-19T07:17:00Z",
            "2026-11-19T07:18:00Z",
        ]
        payload = {
            "solar_wind": {
                "times": times,
                "speed": [449.93, 373.14, 410.06],
                "density": [4.54, 26.88, 5.67],
                "temperature": [None, None, None],
                "pressure": [1.537, None, 1.595],
                "_pressure_invalid_times": ["2026-11-19T07:17:00Z"],
            },
            "imf": {},
        }
        stored = {
            "solar_wind_pressure": [
                (datetime(2026, 11, 19, 7, 15, tzinfo=timezone.utc), 2.4),
            ],
        }

        with (
            patch("zgiis.space_weather.graph_archive._store_later") as store_later,
            patch("zgiis.space_weather.graph_archive._read_archive", return_value=stored),
            patch("zgiis.space_weather.solar_plasma_archive.fill_plasma_history"),
            patch("zgiis.space_weather.solar_magnetic_archive.fill_imf_history"),
        ):
            result = prepare_monitor_payload(payload)

        pressure_by_time = dict(zip(result["solar_wind"]["times"], result["solar_wind"]["pressure"]))
        self.assertIsNone(pressure_by_time["2026-11-19T07:17:00Z"])
        self.assertNotIn("_pressure_invalid_times", result["solar_wind"])
        self.assertEqual(
            store_later.call_args.kwargs["invalid_pressure_times"],
            [datetime(2026, 11, 19, 7, 17, tzinfo=timezone.utc)],
        )

    def test_prepare_payload_backfills_gaps_inside_live_window(self) -> None:
        payload = {
            "solar_wind": {
                "times": ["2026-11-19T06:45:00Z", "2026-11-19T07:15:00Z"],
                "speed": [410.0, 420.0],
                "density": [4.0, 4.2],
                "temperature": [80_000.0, 82_000.0],
                "pressure": [1.1, 1.2],
            },
            "imf": {},
        }
        gap = datetime(2026, 11, 19, 7, 0, tzinfo=timezone.utc)

        def backfill(stored, *, start, stop, now):
            self.assertLessEqual(start, gap)
            self.assertGreater(stop, gap)
            stored["solar_wind_speed"] = [(gap, 415.0)]
            stored["solar_wind_density"] = [(gap, 4.1)]

        with (
            patch("zgiis.space_weather.graph_archive._store_later"),
            patch("zgiis.space_weather.graph_archive._read_archive", return_value={}),
            patch("zgiis.space_weather.solar_plasma_archive.fill_plasma_history", side_effect=backfill),
            patch("zgiis.space_weather.solar_magnetic_archive.fill_imf_history"),
        ):
            result = prepare_monitor_payload(payload)

        merged = result["solar_wind"]
        index = merged["times"].index("2026-11-19T07:00:00Z")
        self.assertEqual(merged["speed"][index], 415.0)
        self.assertEqual(merged["density"][index], 4.1)

    def test_older_days_are_prepended_and_live_resolution_stays(self) -> None:
        live_time = datetime(2026, 10, 27, 12, 0, tzinfo=timezone.utc)
        older_time = live_time - timedelta(days=2)
        payload = {
            "xray": {
                "times": [live_time.isoformat().replace("+00:00", "Z")],
                "flux": [2.0e-6],
                "short_flux": [8.0e-7],
                "unit": "W/m²",
            },
            "imf": {},
            "solar_wind": {},
            "dst": {},
            "kp": {},
            "protons": {"times": [], "series": {}},
        }
        newer_time = live_time + timedelta(hours=6)
        stored = {
            "xray_flux": [(older_time, 1.0e-6), (newer_time, 3.0e-6)],
            "xray_short_flux": [(older_time, 4.0e-7), (newer_time, 1.2e-6)],
        }
        merged = extend_monitor_payload(payload, stored)
        self.assertEqual(merged["xray"]["flux"], [1.0e-6, 2.0e-6, 3.0e-6])
        self.assertEqual(merged["xray"]["short_flux"], [4.0e-7, 8.0e-7, 1.2e-6])
        self.assertLess(merged["xray"]["times"][0], merged["xray"]["times"][1])
        self.assertLess(merged["xray"]["times"][1], merged["xray"]["times"][2])
        self.assertEqual(merged["xray"]["unit"], "W/m²")


if __name__ == "__main__":
    unittest.main()
