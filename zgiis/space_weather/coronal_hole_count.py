"""Count candidate coronal holes on an Earth-facing AIA 193 Å disk.

The rules follow the dashboard detector: dark patches relative to the local
annulus, after removing thin filaments. The result is a candidate count, not a
confirmed NOAA coronal-hole number. A failed decode returns None rather than zero.
"""
from __future__ import annotations

import io
from typing import Any

import numpy as np

_RING_COUNT = 28
_ANALYSIS_SIZE = 512


def _percentile(values: np.ndarray, fraction: float) -> float:
    if values.size == 0:
        return 0.0
    ordered = np.sort(values)
    index = min(ordered.size - 1, max(0, int(np.floor((ordered.size - 1) * fraction))))
    return float(ordered[index])


def _dilate(mask: np.ndarray) -> np.ndarray:
    padded = np.pad(mask, 1, constant_values=False)
    out = np.zeros_like(mask, dtype=bool)
    height, width = mask.shape
    for dy in range(3):
        for dx in range(3):
            out |= padded[dy : dy + height, dx : dx + width]
    return out


def _erode(mask: np.ndarray) -> np.ndarray:
    padded = np.pad(mask, 1, constant_values=False)
    out = np.ones_like(mask, dtype=bool)
    height, width = mask.shape
    for dy in range(3):
        for dx in range(3):
            out &= padded[dy : dy + height, dx : dx + width]
    return out


def _open_close(mask: np.ndarray) -> np.ndarray:
    opened = _dilate(_erode(_erode(mask)))
    return _erode(_dilate(_dilate(opened)))


def _components(mask: np.ndarray) -> list[tuple[np.ndarray, np.ndarray]]:
    height, width = mask.shape
    visited = np.zeros_like(mask, dtype=bool)
    blobs: list[tuple[np.ndarray, np.ndarray]] = []
    ys, xs = np.nonzero(mask)
    for start_y, start_x in zip(ys.tolist(), xs.tolist()):
        if visited[start_y, start_x]:
            continue
        stack = [(start_y, start_x)]
        visited[start_y, start_x] = True
        blob_y: list[int] = []
        blob_x: list[int] = []
        while stack:
            y, x = stack.pop()
            blob_y.append(y)
            blob_x.append(x)
            for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if ny < 0 or nx < 0 or ny >= height or nx >= width:
                    continue
                if not mask[ny, nx] or visited[ny, nx]:
                    continue
                visited[ny, nx] = True
                stack.append((ny, nx))
        blobs.append((np.asarray(blob_y), np.asarray(blob_x)))
    return blobs


def _place_label(cx: float, cy: float, centre: float) -> str:
    dx = cx - centre
    dy = cy - centre
    if abs(dx) < centre * 0.18 and abs(dy) < centre * 0.18:
        return "near disk centre"
    north_south = "northern" if dy < 0 else "southern"
    # Solar images place east on the left.
    east_west = "eastern" if dx < 0 else "western"
    if abs(dy) >= abs(dx):
        return f"{north_south} half"
    return f"{east_west} half"


def count_candidate_coronal_holes(image_bytes: bytes) -> dict[str, Any] | None:
    """Return candidate-hole count and area for one AIA image, or None if unreadable."""
    try:
        from PIL import Image
    except ImportError:
        return None
    try:
        image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    except Exception:
        return None
    if image.width < 64 or image.height < 64:
        return None
    image = image.resize((_ANALYSIS_SIZE, _ANALYSIS_SIZE), Image.Resampling.BILINEAR)
    rgb = np.asarray(image, dtype=np.float32)
    intensity = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    height, width = intensity.shape
    centre_x = (width - 1) / 2.0
    centre_y = (height - 1) / 2.0
    radius = min(width, height) * 0.467
    yy, xx = np.mgrid[0:height, 0:width]
    radial = np.hypot(xx - centre_x, yy - centre_y)
    on_disk = radial <= radius * 0.94
    if int(on_disk.sum()) < 200:
        return None

    values = intensity[on_disk]
    if float(values.max() - values.min()) < 8:
        return None

    bins = np.minimum(_RING_COUNT - 1, np.floor((radial / radius) * _RING_COUNT).astype(np.int16))
    ring_median = np.ones(_RING_COUNT, dtype=np.float32)
    for ring in range(_RING_COUNT):
        ring_values = intensity[on_disk & (bins == ring)]
        if ring_values.size:
            ring_median[ring] = max(1.0, _percentile(ring_values, 0.5))

    residual = np.zeros_like(intensity)
    residual[on_disk] = intensity[on_disk] / ring_median[bins[on_disk]]
    residual_values = residual[on_disk]
    abs_median = _percentile(values, 0.5)
    residual_cut = min(_percentile(residual_values, 0.20), 0.82)
    bright_reject = max(_percentile(values, 0.55), abs_median * 0.98)
    mask = on_disk & (residual <= residual_cut) & (intensity <= bright_reject)
    mask = _open_close(mask)
    mask &= on_disk

    disk_area = np.pi * radius * radius
    min_area = disk_area * 0.0028
    kept: list[dict[str, Any]] = []
    for blob_y, blob_x in _components(mask):
        area = int(blob_y.size)
        if area < min_area:
            continue
        box_w = float(blob_x.max() - blob_x.min() + 1)
        box_h = float(blob_y.max() - blob_y.min() + 1)
        aspect = max(box_w / max(box_h, 1.0), box_h / max(box_w, 1.0))
        if aspect > 3.6 and area < disk_area * 0.015:
            continue
        mean_x = float(blob_x.mean())
        mean_y = float(blob_y.mean())
        kept.append(
            {
                "area": area,
                "area_fraction": area / disk_area,
                "place": _place_label(mean_x, mean_y, min(width, height) / 2.0),
                "near_disk_centre": float(np.hypot(mean_x - centre_x, mean_y - centre_y)) < radius * 0.55,
            }
        )

    kept.sort(key=lambda row: row["area"], reverse=True)
    area_fraction = float(sum(row["area_fraction"] for row in kept))
    largest = kept[0] if kept else None
    return {
        "count": len(kept),
        "area_fraction": round(area_fraction, 4),
        "area_percent": round(area_fraction * 100.0, 2),
        "largest_place": None if largest is None else largest["place"],
        "centre_hole": any(row["near_disk_centre"] for row in kept),
    }
