"""Optional remote heliophysics imagery for Space Weather News.

SOHO LASCO and STEREO are not wired yet. Callers must treat missing frames as
unavailable rather than substituting illustrative stock images.
"""
from __future__ import annotations

from typing import Any

DEFAULT_PUBLISH_SLOTS_CAT = ("06:00", "09:00", "12:00", "15:00", "18:00", "21:00")


def publish_slots_cat(raw: str | None = None) -> list[str]:
    import os

    configured = raw if raw is not None else os.getenv("ZGIIS_HOURLY_NEWS_SLOTS_CAT", "")
    slots = [item.strip() for item in configured.split(",") if item.strip()]
    return slots or list(DEFAULT_PUBLISH_SLOTS_CAT)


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
