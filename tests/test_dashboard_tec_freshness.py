from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from backend.routers import cors_network, live


def test_dashboard_retains_observation_time_and_expires_cached_readings():
    now = datetime.now(timezone.utc)
    recent = (now - timedelta(minutes=5)).isoformat()
    old = (now - timedelta(minutes=16)).isoformat()
    observations = {"beit": (19.25, recent, 32), "bing": (26.3, old, 8)}
    with patch.object(cors_network, "_fresh_code_live_readings", return_value=observations):
        rows = {row.station: row for row in live._build_live_vtec_latest()}
    assert rows["beit"].latest_vtec == 19.25
    assert rows["beit"].points[0].time == recent
    assert rows["beit"].points[0].obs_count == 32
    assert rows["bing"].latest_vtec is None
    assert not rows["bing"].points
