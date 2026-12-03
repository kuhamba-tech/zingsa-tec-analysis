"""Optional remote heliophysics imagery for Space Weather News.

SOHO LASCO and STEREO are not wired yet. Callers must treat missing frames as
unavailable rather than substituting illustrative stock images.
"""
from __future__ import annotations

from typing import Any

# Daily Space Weather News send times (CAT / Africa/Harare = UTC+2).
DEFAULT_PUBLISH_SLOTS_CAT = ("08:00", "13:00", "17:00")
# Solar-cycle editions (NOAA progression charts) — not the hourly News2 bulletin.
# 10:00 = brief / storm-threat; 14:00 = public Earth & Zimbabwe explainer.
DEFAULT_SOLAR_CYCLE_SLOTS_CAT = ("10:00", "14:00")
# Public coronal-hole outlook edition with NASA SDO imagery.
DEFAULT_CORONAL_HOLE_SLOTS_CAT = ("16:00",)


def publish_slots_cat(raw: str | None = None) -> list[str]:
    import os

    configured = raw if raw is not None else os.getenv("ZGIIS_HOURLY_NEWS_SLOTS_CAT", "")
    slots = [item.strip() for item in configured.split(",") if item.strip()]
    return slots or list(DEFAULT_PUBLISH_SLOTS_CAT)


def solar_cycle_slots_cat(raw: str | None = None) -> list[str]:
    """CAT times for solar-cycle editions (default 10:00 brief, 14:00 public)."""
    import os

    configured = raw if raw is not None else os.getenv("ZGIIS_SOLAR_CYCLE_NEWS_SLOTS_CAT", "")
    slots = [item.strip() for item in configured.split(",") if item.strip()]
    return slots or list(DEFAULT_SOLAR_CYCLE_SLOTS_CAT)


def coronal_hole_slots_cat(raw: str | None = None) -> list[str]:
    """CAT times for the public coronal-hole edition (default 16:00)."""
    import os

    configured = raw if raw is not None else os.getenv("ZGIIS_CORONAL_HOLE_NEWS_SLOTS_CAT", "")
    slots = [item.strip() for item in configured.split(",") if item.strip()]
    return slots or list(DEFAULT_CORONAL_HOLE_SLOTS_CAT)


def special_news_slots_cat() -> list[str]:
    """All non-News2 specialty edition slots (solar-cycle + coronal-hole)."""
    return sorted({*solar_cycle_slots_cat(), *coronal_hole_slots_cat()})


def hourly_news_slot_gate_enabled() -> bool:
    """Gate Slack/news publish to configured CAT slots. On by default; set 0/false/off to disable."""
    import os

    raw = os.getenv("ZGIIS_HOURLY_NEWS_SLOT_GATE")
    if raw is None or not str(raw).strip():
        return True
    return str(raw).strip().lower() not in {"0", "false", "no", "off"}


def remote_media_status() -> dict[str, Any]:
    return {
        "soho_lasco": None,
        "stereo": None,
        "note": (
            "SOHO LASCO and STEREO imagery are not yet integrated. "
            "Gaps are labelled rather than filled with illustrative stock frames."
        ),
    }


def fetch_soho_lasco() -> None:
    """Reserved for a verified SOHO LASCO feed. Returns None until integrated."""
    return None


def fetch_stereo() -> None:
    """Reserved for a verified STEREO feed. Returns None until integrated."""
    return None
