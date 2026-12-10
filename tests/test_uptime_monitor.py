import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch
from backend.uptime_monitor import poll_once
from zgiis.db.station_status_db import StationStatusDB
from zgiis.db.uptime_monitor import UptimeMonitorDB, heartbeat_is_live, incident_metrics
from tests.supabase_isolation import prepare


class MonitorTests(unittest.TestCase):
    def setUp(self):
        self.dsn = prepare(
            "station_status_events",
            "station_status_snapshots",
            "uptime_monitor_state",
            "uptime_incidents",
            "uptime_monitor_events",
            "uptime_monitor_health",
        )
        self.db = UptimeMonitorDB(StationStatusDB(dsn=self.dsn))
        self.now = datetime.now(timezone.utc)

    def tearDown(self):
        self.db.close()

    def check(self, status, error=None, owner='worker'):
        self.now += timedelta(seconds=30)
        return self.db.observe({'hara': status}, owner=owner, now=self.now, error=error)

    def test_initial_offline_is_only_baseline(self):
        for _ in range(4): self.check('offline')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM uptime_incidents').fetchone()[0], 0)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM station_status_events').fetchone()[0], 0)

    def test_confirmation_restart_recovery_and_deduplication(self):
        self.check('online')
        self.check('offline')
        self.check('offline')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM uptime_incidents').fetchone()[0], 0)
        self.db.close()
        self.db = UptimeMonitorDB(StationStatusDB(dsn=self.dsn))
        self.check('offline')
        self.check('offline')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM uptime_incidents').fetchone()[0], 1)
        for _ in range(3): self.check('online')
        self.check('online')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM uptime_monitor_events').fetchone()[0], 2)
        self.assertIsNotNone(self.db.execute('SELECT ended_at FROM uptime_incidents').fetchone()[0])

    def test_communication_failure_resets_confirmation(self):
        self.check('online')
        self.check('offline')
        self.check('offline', error='timeout')
        self.check('offline')
        self.check('offline')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM uptime_incidents').fetchone()[0], 0)

    def test_second_worker_cannot_write(self):
        self.check('online')
        self.assertFalse(self.check('offline', owner='other'))

    def test_gap_requires_fresh_confirmation(self):
        self.check('online')
        self.check('offline')
        self.check('offline')
        self.now += timedelta(minutes=5)
        self.check('offline')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM uptime_incidents').fetchone()[0], 0)

    def test_report_metrics_use_all_incidents_not_display_limit(self):
        now = datetime.now(timezone.utc)
        for index in range(105):
            started = now - timedelta(minutes=index + 2)
            ended = started + timedelta(minutes=1)
            self.db.execute(
                'INSERT INTO uptime_incidents(id,station_code,started_at,ended_at) VALUES (?,?,?,?)',
                (f'closed-{index}', 'hara', started.isoformat(), ended.isoformat()),
            )
        self.db.execute(
            'INSERT INTO uptime_incidents(id,station_code,started_at,ended_at) VALUES (?,?,?,NULL)',
            ('open-1', 'hara', (now - timedelta(minutes=1)).isoformat()),
        )

        report = self.db.report(hours=24)

        self.assertEqual(report['active_incidents'], 1)
        self.assertEqual(report['resolved_incidents'], 105)
        self.assertEqual(report['mean_repair_minutes'], 1)
        self.assertEqual(len(report['events']), 0)

    def test_report_tolerates_invalid_heartbeat_and_excludes_invalid_durations(self):
        now = datetime.now(timezone.utc)
        self.db.execute(
            "UPDATE uptime_monitor_health SET checked_at='not-a-date' WHERE id=1"
        )
        self.db.execute(
            'INSERT INTO uptime_incidents(id,station_code,started_at,ended_at) VALUES (?,?,?,?)',
            (
                'invalid-duration',
                'hara',
                now.isoformat(),
                (now - timedelta(minutes=5)).isoformat(),
            ),
        )

        report = self.db.report(hours=24)

        self.assertEqual(report['status'], 'stopped')
        self.assertEqual(report['resolved_incidents'], 0)
        self.assertIsNone(report['mean_repair_minutes'])


class MonitorMetricTests(unittest.TestCase):
    def test_incident_metrics_tolerate_bad_dates_and_negative_durations(self):
        now = datetime.now(timezone.utc)
        active, resolved, mean = incident_metrics([
            ((now - timedelta(minutes=10)).isoformat(), None),
            ((now - timedelta(minutes=4)).isoformat(), (now - timedelta(minutes=1)).isoformat()),
            (now.isoformat(), (now - timedelta(minutes=1)).isoformat()),
            ("bad-date", (now + timedelta(minutes=1)).isoformat()),
        ])

        self.assertEqual(active, 1)
        self.assertEqual(resolved, 1)
        self.assertEqual(mean, 3)

    def test_heartbeat_rejects_invalid_and_stale_values(self):
        now = datetime.now(timezone.utc)

        self.assertTrue(heartbeat_is_live((now - timedelta(seconds=20)).isoformat(), now))
        self.assertFalse(heartbeat_is_live((now - timedelta(seconds=91)).isoformat(), now))
        self.assertFalse(heartbeat_is_live((now + timedelta(minutes=1)).isoformat(), now))
        self.assertFalse(heartbeat_is_live("bad-date", now))

    @patch("zgiis.live.spider_site_status.fetch_spider_site_statuses")
    @patch("zgiis.cors.stations.zingsa_cors_stations")
    @patch("zgiis.db.uptime_monitor.UptimeMonitorDB")
    def test_api_fallback_pauses_confirmation_on_incomplete_observation(
        self, monitor_db, station_catalog, fetch
    ):
        station_catalog.return_value = [
            SimpleNamespace(code="hara"),
            SimpleNamespace(code="beit"),
        ]
        fetch.return_value = {
            "by_station": {
                "hara": {"status": "online", "spider_status": 2},
            }
        }
        db = Mock()
        db.observe.return_value = True
        monitor_db.return_value = db

        self.assertTrue(poll_once(owner="api-test"))

        db.observe.assert_called_once_with(
            {"hara": "online"},
            owner="api-test",
            error="Incomplete station-status observation; confirmation paused.",
        )
        db.close.assert_called_once_with()
