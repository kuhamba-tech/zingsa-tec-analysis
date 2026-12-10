import io
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import numpy as np
import pandas as pd
from PIL import Image

from backend.schemas import SpaceWeatherReportResponse
from zgiis.space_weather.coronal_hole_count import count_candidate_coronal_holes
from zgiis.space_weather.report_builder import build_space_weather_report
from zgiis.space_weather.report_solar_events import (
    _association_sentence,
    _hole_evolution,
    _is_noticeable,
    build_report_solar_events,
)


def _disk_jpeg(holes: int) -> bytes:
    size = 512
    image = np.zeros((size, size, 3), dtype=np.uint8)
    yy, xx = np.mgrid[0:size, 0:size]
    centre = (size - 1) / 2
    radius = size * 0.467
    disk = np.hypot(xx - centre, yy - centre) <= radius
    image[disk] = (210, 120, 40)
    image[disk, 0] = np.clip(image[disk, 0].astype(np.int16) + ((xx[disk] * 3 + yy[disk]) % 41) - 20, 0, 255).astype(np.uint8)
    centres = [(180, 180), (330, 190), (250, 330), (160, 320), (340, 330)]
    for x, y in centres[:holes]:
        patch = (xx - x) ** 2 + (yy - y) ** 2 <= 28 ** 2
        image[patch & disk] = (40, 22, 8)
    buffer = io.BytesIO()
    Image.fromarray(image).save(buffer, format="JPEG", quality=95)
    return buffer.getvalue()


def test_candidate_hole_count_finds_dark_disk_patches():
    none = count_candidate_coronal_holes(_disk_jpeg(0))
    two = count_candidate_coronal_holes(_disk_jpeg(2))
    assert none is not None
    assert two is not None
    assert none["count"] == 0
    assert two["count"] >= 2
    assert count_candidate_coronal_holes(b"not-an-image") is None


def test_noticeable_flares_include_m_x_and_strong_c():
    assert _is_noticeable("M1.2")
    assert _is_noticeable("X2.0")
    assert _is_noticeable("C5.4")
    assert not _is_noticeable("C2.1")


def test_hole_evolution_describes_measured_counts_only():
    start = datetime(2026, 12, 9, 8, 0, tzinfo=timezone.utc)
    text = " ".join(
        _hole_evolution(
            [
                {"time": start, "count": 2, "area_percent": 1.4, "largest_place": "northern half"},
                {"time": start + timedelta(hours=6), "count": 4, "area_percent": 2.1, "largest_place": "near disk centre"},
            ]
        )
    )
    assert "rose from 2 to 4" in text
    assert "candidate coronal holes" in text.lower() or "Candidate coronal holes" in text
    missing = " ".join(_hole_evolution([{"time": start, "count": None}]))
    assert "could not be measured" in missing
    assert "invented" in missing


def test_association_sentence_names_the_hole_count():
    sentence = _association_sentence(
        {
            "time": datetime(2026, 12, 9, 14, 22, tzinfo=timezone.utc),
            "flare_class": "M2.1",
            "region": 3842,
            "coronal_hole_count": 3,
            "coronal_hole_time": "2026-12-09 14:15 UTC",
            "coronal_hole_gap_minutes": 7,
            "largest_place": "southern half",
        }
    )
    assert "M2.1" in sentence
    assert "3 candidate coronal holes" in sentence
    assert "active region 3842" in sentence
    missing = _association_sentence(
        {
            "time": datetime(2026, 12, 9, 14, 22, tzinfo=timezone.utc),
            "flare_class": "C6.0",
            "region": None,
            "coronal_hole_count": None,
        }
    )
    assert "could not be measured" in missing


def test_report_includes_flare_hole_counts_from_measured_frames():
    peak = datetime(2026, 12, 9, 14, 22, tzinfo=timezone.utc)
    frame_time = datetime(2026, 12, 9, 14, 15, tzinfo=timezone.utc)
    jpeg = _disk_jpeg(3)

    def frames_for_day(day):
        return [
            {"time": frame_time - timedelta(hours=4), "url": "https://example.test/early.jpg"},
            {"time": frame_time, "url": "https://example.test/flare.jpg"},
            {"time": frame_time + timedelta(hours=4), "url": "https://example.test/late.jpg"},
        ]

    flares = [
        {
            "time": peak,
            "start": peak,
            "end": peak,
            "flare_class": "M2.1",
            "region": 3842,
            "source": "test",
        },
        {
            "time": peak - timedelta(hours=3),
            "start": peak,
            "end": peak,
            "flare_class": "C1.2",
            "region": None,
            "source": "test",
        },
    ]

    with patch(
        "zgiis.space_weather.report_solar_events._collect_flares",
        return_value=(flares, "test catalogue", True),
    ), patch(
        "zgiis.space_weather.report_solar_events._frames_for_day",
        side_effect=frames_for_day,
    ), patch(
        "zgiis.space_weather.report_solar_events._fetch_bytes",
        return_value=jpeg,
    ):
        payload = build_report_solar_events(
            peak - timedelta(hours=20),
            peak + timedelta(hours=4),
            "daily",
        )

    text = " ".join(payload["paragraphs"])
    assert "M2.1" in text
    assert "candidate coronal" in text
    assert "When the M2.1 flare erupted" in text
    detailed = next(row for row in payload["flares"] if row["flare_class"] == "M2.1")
    assert detailed["coronal_hole_count"] is not None
    assert detailed["coronal_hole_count"] >= 2
    assert payload["hole_samples"]
    assert any(sample["count"] is not None for sample in payload["hole_samples"])

    solar = payload
    with patch(
        "zgiis.db.space_weather_db.read_log_dataframe",
        return_value=pd.DataFrame([{"time": "2026-12-09T10:00:00Z", "kp": 2.0, "dst": -12}]),
    ), patch(
        "zgiis.space_weather.report_builder.build_report_solar_events",
        return_value=solar,
    ), patch(
        "zgiis.space_weather.report_builder.build_report_driver_cross",
        return_value={
            "coverage": {},
            "samples": [],
            "extremes": [],
            "charts": {"labels": [], "speed": [], "density": [], "bz": [], "kp": [], "dst": []},
            "paragraphs": ["Driver cross-reference is stubbed in this solar-event test."],
        },
    ):
        report = SpaceWeatherReportResponse(**build_space_weather_report("daily")).model_dump()
    section = next(item for item in report["sections"] if item["id"] == "solar_events")
    assert section["title"] == "Flares and coronal holes in this period"
    assert report["solar_events"]["flares"]
    assert "When the M2.1 flare erupted" in " ".join(section["paragraphs"])
