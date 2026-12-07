"""Smoke checks for the Space Weather Zimbabwe conditions brief builder are frontend-only.

Backend AI assistant must still return a grounded fallback without OPENAI_API_KEY.
"""

from __future__ import annotations

import zgiis.ai.assistant as assistant


def test_assistant_grounded_fallback_without_openai_key(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    reply = assistant.chat(
        messages=[{"role": "user", "content": "What is happening over Zimbabwe?"}],
        tec_summary={
            "scope": "network",
            "stations_reporting": 12,
            "mean_vtec": 28.4,
            "max_vtec": 41.2,
            "samples": 90,
            "hours": 2,
        },
        sw={
            "kp": 3.0,
            "kp_condition": "Unsettled",
            "dst": -18,
            "solar_wind_speed": 410,
            "f107": 150,
            "s4": 0.12,
            "gnss_risk": "Low",
            "stations_online": 14,
            "stations_total": 19,
        },
        ekf_summary={
            "recent_count": 1,
            "unacknowledged_count": 0,
            "latest_severity": "Low",
            "latest_parameter": "kp",
            "latest_message": "Within threshold",
        },
    )
    assert "OPENAI_API_KEY not set" in reply or "grounded mode" in reply
    assert "28.4" in reply or "TEC" in reply
    assert "Zimbabwe" in reply
