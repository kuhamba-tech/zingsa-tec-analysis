"""NASA EPIC Earth URL helper."""
from __future__ import annotations

from zgiis.space_weather.epic_earth import _epic_jpg_url


def test_epic_jpg_url_builds_archive_path():
    url = _epic_jpg_url("epic_1b_20261202091802", "2026-12-02 09:13:13")
    assert url == (
        "https://epic.gsfc.nasa.gov/archive/natural/2026/12/02/jpg/epic_1b_20261202091802.jpg"
    )
