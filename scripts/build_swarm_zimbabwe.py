"""Build the fixed March 2026 Swarm A/C figure data from VirES HAPI CSV files.

Place the geoBoundaries ZWE ADM0 GeoJSON at swarm-boundary.json and the four
VirES exports at swarm-{A,C}-{20,22}.csv in the input directory. Each export
covers two UTC days and contains Latitude, Longitude, N_elec, Flags_N_elec.
"""

import argparse
import csv
import json
import math
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from statistics import median


def inside(lon, lat, ring):
    result = False
    previous_lon, previous_lat = ring[-1]
    for current_lon, current_lat in ring:
        if (current_lat > lat) != (previous_lat > lat):
            intersection = current_lon + (previous_lon - current_lon) * (
                (lat - current_lat) / (previous_lat - current_lat)
            )
            if lon < intersection:
                result = not result
        previous_lon, previous_lat = current_lon, current_lat
    return result


def segments(folder, spacecraft):
    segment = []
    previous = None
    for start in (20, 22):
        with (folder / f"swarm-{spacecraft}-{start}.csv").open(newline="") as source:
            for time, latitude, longitude, density, flag in csv.reader(source):
                stamp = datetime.fromisoformat(time)
                lat, lon = float(latitude), float(longitude)
                if not math.isfinite(lat) or not math.isfinite(lon) or abs(lat) > 60:
                    if segment:
                        yield segment
                    segment = []
                    continue
                if segment and (stamp - previous).total_seconds() > 30:
                    yield segment
                    segment = []
                segment.append((stamp, lat, lon, float(density), int(flag)))
                previous = stamp
    if segment:
        yield segment


def make_pass(rows, ring, bounds, spacecraft):
    west, south, east, north = bounds
    crossings = []
    for index, (stamp, lat, lon, _, _) in enumerate(rows):
        if west <= lon <= east and south <= lat <= north and inside(lon, lat, ring):
            crossings.append((index, stamp, lon, lat))
    if not crossings:
        return None
    density_bins = defaultdict(list)
    for _, lat, _, density, flag in rows:
        if flag in {10, 19, 20, 21} and math.isfinite(density) and density > 0:
            density_bins[round(lat)].append(density)
    stride = max(1, len(rows) // 240)
    crossing_segments = []
    previous_index = -2
    for index, _, lon, lat in crossings:
        if index != previous_index + 1:
            crossing_segments.append([])
        crossing_segments[-1].append([round(lon, 4), round(lat, 4)])
        previous_index = index
    return {
        "spacecraft": spacecraft,
        "entry": crossings[0][1].isoformat(),
        "exit": crossings[-1][1].isoformat(),
        "track": [[round(row[2], 4), round(row[1], 4)] for row in rows[::stride] + [rows[-1]]],
        "crossing": crossing_segments,
        "density": {lat: round(median(values)) for lat, values in density_bins.items()},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    boundary = json.loads((args.input / "swarm-boundary.json").read_text())
    ring = boundary["features"][0]["geometry"]["coordinates"][0]
    longitudes, latitudes = zip(*ring)
    bounds = min(longitudes), min(latitudes), max(longitudes), max(latitudes)
    passes = []
    for spacecraft in ("A", "C"):
        for rows in segments(args.input, spacecraft):
            crossing = make_pass(rows, ring, bounds, spacecraft)
            if crossing is not None:
                passes.append(crossing)
    if not passes:
        raise SystemExit("No Zimbabwe crossings found.")
    args.output.write_text(json.dumps({
        "boundary": [[round(lon, 5), round(lat, 5)] for lon, lat in ring],
        "passes": sorted(passes, key=lambda crossing: crossing["entry"]),
    }, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
