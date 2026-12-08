"""NOAA Solar-1 archive backfills only genuine historical measurements."""
from __future__ import annotations

import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch

from zgiis.space_weather.solar_magnetic_archive import fill_imf_history
from zgiis.space_weather.solar_plasma_archive import _aggregate_daily_bins, _daily_bins, fill_plasma_history


class SolarArchiveBackfillTests(unittest.TestCase):
    def test_plasma_backfill_uses_level_two_when_level_three_is_empty(self) -> None:
        day = date(2026, 7, 16)
        stamp = datetime(2026, 7, 16, tzinfo=timezone.utc)
        available = {"solar_wind_density": [(stamp, 5.0)], "solar_wind_temperature": [(stamp, 80000.0)]}
        module = "zgiis.space_weather.solar_plasma_archive"
        with (
            patch(f"{module}.daily_keys", side_effect=[{day: "level3"}, {day: "level2"}]),
            patch(f"{module}._read_bins", side_effect=[{"solar_wind_density": []}, available]) as read,
        ):
            self.assertEqual(_daily_bins(day, 0), available)
        self.assertEqual([call.args for call in read.call_args_list], [(day, "level3", 3), (day, "level2", 2)])

    def test_archived_pressure_uses_simultaneous_samples_before_binning(self) -> None:
        day = date(2026, 11, 17)
        epoch = datetime(1958, 1, 1, tzinfo=timezone.utc)
        stamps = [datetime(2026, 11, 17, 9, minute, tzinfo=timezone.utc) for minute in (15, 16, 17)]
        times = [(stamp - epoch).total_seconds() * 1_000_000 for stamp in stamps]
        bins = _aggregate_daily_bins(
            day,
            times,
            {
                "solar_wind_speed": [300.0, 17328.0, 310.0],
                "solar_wind_density": [2.0, -9999.0, 2.0],
                "solar_wind_temperature": [80000.0, 80000.0, 80000.0],
            },
        )

        self.assertAlmostEqual(bins["solar_wind_speed"][0][1], 305.0)
        self.assertAlmostEqual(bins["solar_wind_density"][0][1], 2.0)
        pressure = bins["solar_wind_pressure"][0][1]
        expected = 1.6726e-6 * 2.0 * (300.0**2 + 310.0**2) / 2
        self.assertAlmostEqual(pressure, expected)

    def test_plasma_backfill_preserves_existing_samples(self) -> None:
        start = datetime(2026, 11, 17, tzinfo=timezone.utc)
        stop = start + timedelta(minutes=30)
        existing_time = start
        archive_time = start + timedelta(minutes=15)
        stored = {"solar_wind_speed": [(existing_time, 420.0)]}
        day_bins = {
            "solar_wind_speed": [(existing_time, 400.0), (archive_time, 430.0)],
            "solar_wind_density": [(archive_time, 5.0)],
        }

        with patch("zgiis.space_weather.solar_plasma_archive._daily_bins", return_value=day_bins):
            fill_plasma_history(stored, start=start, stop=stop, now=stop)

        self.assertEqual(stored["solar_wind_speed"], [(existing_time, 420.0), (archive_time, 430.0)])
        self.assertEqual(stored["solar_wind_density"], [(archive_time, 5.0)])

    def test_plasma_backfill_skips_days_with_complete_coverage(self) -> None:
        start = datetime(2026, 11, 17, tzinfo=timezone.utc)
        stop = start + timedelta(days=1)
        stamps = [start + timedelta(minutes=15 * index) for index in range(96)]
        stored = {
            metric: [(stamp, 1.0) for stamp in stamps]
            for metric in (
                "solar_wind_speed",
                "solar_wind_density",
                "solar_wind_temperature",
                "solar_wind_pressure",
            )
        }

        with patch("zgiis.space_weather.solar_plasma_archive._daily_bins") as load:
            fill_plasma_history(stored, start=start, stop=stop, now=stop)

        load.assert_not_called()

    def test_recent_plasma_gap_reloads_day_for_genuine_archive_fill(self) -> None:
        start = datetime(2026, 12, 7, tzinfo=timezone.utc)
        stop = start + timedelta(days=1)
        stamps = [start + timedelta(minutes=15 * index) for index in range(96)]
        missing = stamps[10]
        stored = {
            metric: [(stamp, 1.0) for stamp in stamps if stamp != missing]
            for metric in (
                "solar_wind_speed",
                "solar_wind_density",
                "solar_wind_temperature",
                "solar_wind_pressure",
            )
        }
        archive = {"solar_wind_speed": [(missing, 420.0)]}

        with patch("zgiis.space_weather.solar_plasma_archive._daily_bins", return_value=archive) as load:
            fill_plasma_history(stored, start=start, stop=stop, now=stop)

        load.assert_called_once()
        self.assertIn((missing, 420.0), stored["solar_wind_speed"])

    def test_archive_pressure_replaces_corroborated_isolated_spike(self) -> None:
        start = datetime(2026, 6, 18, tzinfo=timezone.utc)
        stamps = [start + timedelta(minutes=15 * i) for i in range(4)]
        stored = {"solar_wind_pressure": list(zip(stamps, [0.9, 450.0, 1.1, 50.0]))}
        with patch("zgiis.space_weather.solar_plasma_archive._daily_bins", return_value={
            "solar_wind_pressure": [(stamps[1], 1.0), (stamps[3], 1.0)],
        }):
            fill_plasma_history(stored, start=start, stop=start + timedelta(hours=1), now=start)

        self.assertEqual(stored["solar_wind_pressure"], list(zip(stamps, [0.9, 1.0, 1.1, 50.0])))

    def test_magnetic_backfill_fills_missing_bins_without_replacing_live_values(self) -> None:
        start = datetime(2026, 11, 17, tzinfo=timezone.utc)
        stop = start + timedelta(minutes=30)
        existing_time = start
        archive_time = start + timedelta(minutes=15)
        stored = {"imf_bz": [(existing_time, -3.0)]}
        day_bins = {
            "imf_bt": [(existing_time, 5.0), (archive_time, 6.0)],
            "imf_by": [(existing_time, 1.0), (archive_time, 2.0)],
            "imf_bz": [(existing_time, -1.0), (archive_time, -4.0)],
        }

        with patch("zgiis.space_weather.solar_magnetic_archive._daily_bins", return_value=day_bins):
            fill_imf_history(stored, start=start, stop=stop, now=stop)

        self.assertEqual(stored["imf_bz"], [(existing_time, -3.0), (archive_time, -4.0)])
        self.assertEqual(stored["imf_bt"], day_bins["imf_bt"])
        self.assertEqual(stored["imf_by"], day_bins["imf_by"])

    def test_magnetic_backfill_skips_days_with_complete_coverage(self) -> None:
        start = datetime(2026, 11, 17, tzinfo=timezone.utc)
        stop = start + timedelta(days=1)
        stamps = [start + timedelta(minutes=15 * index) for index in range(96)]
        stored = {metric: [(stamp, 1.0) for stamp in stamps] for metric in ("imf_bt", "imf_by", "imf_bz")}

        with patch("zgiis.space_weather.solar_magnetic_archive._daily_bins") as load:
            fill_imf_history(stored, start=start, stop=stop, now=stop)

        load.assert_not_called()

    def test_recent_magnetic_gap_reloads_day_for_genuine_archive_fill(self) -> None:
        start = datetime(2026, 12, 7, tzinfo=timezone.utc)
        stop = start + timedelta(days=1)
        stamps = [start + timedelta(minutes=15 * index) for index in range(96)]
        missing = stamps[10]
        stored = {
            metric: [(stamp, 1.0) for stamp in stamps if stamp != missing]
            for metric in ("imf_bt", "imf_by", "imf_bz")
        }

        with patch(
            "zgiis.space_weather.solar_magnetic_archive._daily_bins",
            return_value={"imf_bz": [(missing, -3.0)]},
        ) as load:
            fill_imf_history(stored, start=start, stop=stop, now=stop)

        load.assert_called_once()
        self.assertIn((missing, -3.0), stored["imf_bz"])


if __name__ == "__main__":
    unittest.main()
