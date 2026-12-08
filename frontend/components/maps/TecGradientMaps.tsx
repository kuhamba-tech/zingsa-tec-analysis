"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import ChartAnalysisBox from "@/components/dashboard/ChartAnalysisBox";
import { formatHarare } from "@/lib/advisoryShare";
import { getTecGradients } from "@/lib/api";
import { ELEVATION_MIN_DEG } from "@/lib/elevationMask";
import { loadOpenLayers } from "@/lib/loadOpenLayers";
import type { TecGradientMapsResponse } from "@/lib/types";
import { useAutoOpenOnView } from "@/lib/useAutoOpenOnView";
import {
  cellIntersectsZimbabwe,
  isInlandZimbabweReading,
  ZIMBABWE_LAND,
} from "@/lib/zimbabweBoundary";
import { gradientContourSegments, sampleGradient } from "@/lib/tecGradientContours";

/** OpenStreetMap street tiles — city/area names readable at Zimbabwe country zoom. */
const STREET_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const STREET_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
/** Country-scale panels never need deep zoom; lower maxZoom cuts tile fan-out. */
const STREET_MAX_ZOOM = 11;

const EMPTY_GRID: Array<Array<number | null>> = [];
/** Shared XYZ sources so all TEC panels reuse one tile cache / in-flight loads. */
const sharedTileSources = new Map<string, InstanceType<Awaited<ReturnType<typeof loadOpenLayers>>["XYZ"]>>();
let lastCompletedMaps: TecGradientMapsResponse | null = null;

/** Instant empty-state outline — no street tiles, no OpenLayers. */
function ZimbabweOutlinePlaceholder() {
  const lons = ZIMBABWE_LAND.map(([lon]) => lon);
  const lats = ZIMBABWE_LAND.map(([, lat]) => lat);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const pad = 0.45;
  const points = ZIMBABWE_LAND.map(([lon, lat]) => `${lon},${-lat}`).join(" ");
  return (
    <svg
      className="tec-gradient-placeholder"
      viewBox={`${minLon - pad} ${-(maxLat + pad)} ${maxLon - minLon + 2 * pad} ${maxLat - minLat + 2 * pad}`}
      aria-hidden="true"
      preserveAspectRatio="xMidYMid meet"
    >
      <rect
        x={minLon - pad}
        y={-(maxLat + pad)}
        width={maxLon - minLon + 2 * pad}
        height={maxLat - minLat + 2 * pad}
        fill="#07111c"
      />
      <polygon points={points} fill="rgba(36, 77, 115, 0.4)" stroke="#ff6464" strokeWidth={0.07} />
    </svg>
  );
}
const recent = (maps: TecGradientMapsResponse) => {
  const age = Date.now() - Date.parse(maps.window_end);
  return age >= 0 && age < 5 * 60_000;
};

function mix(t: number, a: [number, number, number], b: [number, number, number]): string {
  const u = Math.max(0, Math.min(1, t));
  const channel = (index: 0 | 1 | 2) => Math.round(a[index] + (b[index] - a[index]) * u);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

function spatialColor(value: number, limit: number): string {
  const t = limit <= 0 ? 0 : Math.max(0, Math.min(1, value / limit));
  if (t < 0.25) return mix(t * 4, [8, 20, 160], [0, 180, 255]);
  if (t < 0.5) return mix((t - 0.25) * 4, [0, 180, 255], [35, 220, 140]);
  if (t < 0.75) return mix((t - 0.5) * 4, [35, 220, 140], [255, 230, 30]);
  return mix((t - 0.75) * 4, [255, 230, 30], [200, 20, 25]);
}

function temporalColor(value: number, limit: number): string {
  const t = limit <= 0 ? 0 : Math.max(-1, Math.min(1, value / limit));
  if (t < 0) return mix(-t, [230, 240, 250], [30, 100, 210]);
  return mix(t, [230, 240, 250], [210, 45, 35]);
}

function formatNumber(value: number | null, digits = 3): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return value.toFixed(digits);
}

type MapReadingLabel = { text: string; x: number; y: number };

/** Always place ≥5 measured readings across painted cells whose centres lie inside Zimbabwe. */
function distributedGridReadings(
  masked: ReadonlyArray<ReadonlyArray<number | null>>,
  lat0: number,
  lon0: number,
  pixel: (lon: number, lat: number) => [number, number],
  formatReading: (value: number) => string,
  minCount = 5,
): MapReadingLabel[] {
  const samples: Array<{ value: number; x: number; y: number; i: number; j: number }> = [];
  for (let i = 0; i < masked.length; i += 1) {
    const row = masked[i];
    if (!row) continue;
    for (let j = 0; j < row.length; j += 1) {
      const value = row[j];
      if (value == null || !Number.isFinite(value)) continue;
      const lon = lon0 + j + 0.5;
      const lat = lat0 + i + 0.5;
      // Keep readings inland so text cannot spill across the red border.
      if (!isInlandZimbabweReading(lon, lat)) continue;
      const [x, y] = pixel(lon, lat);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      samples.push({ value, x, y, i, j });
    }
  }
  if (!samples.length) return [];

  const minLatIdx = Math.min(...samples.map(sample => sample.i));
  const maxLatIdx = Math.max(...samples.map(sample => sample.i));
  const minLonIdx = Math.min(...samples.map(sample => sample.j));
  const maxLonIdx = Math.max(...samples.map(sample => sample.j));
  const latSpan = Math.max(1, maxLatIdx - minLatIdx);
  const lonSpan = Math.max(1, maxLonIdx - minLonIdx);
  const anchors: Array<readonly [number, number]> = [
    [0.15, 0.20], // north-west
    [0.15, 0.80], // north-east
    [0.50, 0.50], // centre
    [0.85, 0.20], // south-west
    [0.85, 0.80], // south-east
    [0.35, 0.50],
    [0.65, 0.50],
    [0.50, 0.25],
    [0.50, 0.75],
  ];

  const labels: MapReadingLabel[] = [];
  const gapFor = (count: number) => (count < minCount ? 18 : 34);
  const push = (sample: (typeof samples)[number], minGap: number) => {
    if (labels.some(label => Math.hypot(label.x - sample.x, label.y - sample.y) < minGap)) return false;
    labels.push({ text: formatReading(sample.value), x: sample.x, y: sample.y });
    return true;
  };

  for (const [latFrac, lonFrac] of anchors) {
    if (labels.length >= Math.max(minCount, 7)) break;
    const targetI = minLatIdx + latFrac * latSpan;
    const targetJ = minLonIdx + lonFrac * lonSpan;
    let best: (typeof samples)[number] | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const sample of samples) {
      const dist = Math.hypot(sample.i - targetI, sample.j - targetJ);
      if (dist < bestDist) {
        best = sample;
        bestDist = dist;
      }
    }
    if (best) push(best, gapFor(labels.length));
  }

  if (labels.length < minCount) {
    const ordered = [...samples].sort((left, right) => (left.i - right.i) || (left.j - right.j));
    for (const sample of ordered) {
      if (labels.length >= minCount) break;
      push(sample, 14);
    }
  }
  return labels;
}

function colorScaleTicks(limit: number, diverging: boolean): { value: number; position: number; label: string }[] {
  const min = diverging ? -limit : 0;
  const max = limit;
  const range = max - min;
  if (!Number.isFinite(range) || range <= 0) return [];

  const roughStep = range / 9;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const normalized = roughStep / magnitude;
  const niceSteps = [1, 2, 2.5, 4, 5, 10];
  const step = niceSteps.reduce((best, candidate) =>
    Math.abs(Math.log(candidate / normalized)) < Math.abs(Math.log(best / normalized))
      ? candidate
      : best,
  ) * magnitude;
  const [coefficient, exponentText] = step.toString().split("e");
  const stepDecimals = (coefficient.split(".")[1] ?? "").length - Number(exponentText ?? 0);
  const decimals = Math.min(6, Math.max(0, stepDecimals));
  const epsilon = step * 1e-8;
  const values = [min];
  for (let value = Math.ceil((min - epsilon) / step) * step; value < max - epsilon; value += step) {
    if (value - min > step * 0.25 && max - value > step * 0.25) values.push(value);
  }
  values.push(max);

  return values.map(value => ({
    value,
    position: ((max - value) / range) * 100,
    label: Math.abs(value - min) < epsilon || Math.abs(value - max) < epsilon
      ? value.toFixed(limit < 0.01 ? 3 : 2)
      : value.toFixed(decimals),
  }));
}

function windowPhrase(maps: TecGradientMapsResponse): string {
  return `${formatHarare(maps.window_start)} to ${formatHarare(maps.window_end)}`;
}

/** Northern is north of −18.2°, central is north of −20.2°, matching the regional TEC bands. */
function zimbabweSide(lat: number, lon: number): string {
  const northSouth = lat > -18.2 ? "north" : lat > -20.2 ? "central" : "south";
  const eastWest = lon < 28.5 ? "west" : lon > 30.5 ? "east" : "";
  if (!eastWest) return northSouth === "central" ? "the middle of Zimbabwe" : `${northSouth}ern Zimbabwe`;
  if (northSouth === "central") return `the ${eastWest} of central Zimbabwe`;
  return `the ${northSouth}${eastWest} of Zimbabwe`;
}

type PaintedCell = { value: number; lat: number; lon: number };

function paintedCells(
  grid: Array<Array<number | null>> | null | undefined,
  lat0: number,
  lon0: number,
): PaintedCell[] {
  if (!grid) return [];
  const cells: PaintedCell[] = [];
  grid.forEach((row, i) => {
    row.forEach((cell, j) => {
      const lat = lat0 + i;
      const lon = lon0 + j;
      if (cell == null || !Number.isFinite(cell) || !cellIntersectsZimbabwe(lat, lon)) return;
      cells.push({ value: cell, lat: lat + 0.5, lon: lon + 0.5 });
    });
  });
  return cells;
}

function meanOf(cells: PaintedCell[]): number | null {
  if (!cells.length) return null;
  return cells.reduce((sum, cell) => sum + cell.value, 0) / cells.length;
}

export function GradientHybridMap({
  title,
  unit,
  grid,
  lat0,
  lon0,
  diverging,
  emptyMessage,
  scaleMax,
  measurementStart,
  measurementEnd,
  updatedAt,
  dataStatus,
}: {
  title: string;
  unit: string;
  grid: Array<Array<number | null>>;
  lat0: number;
  lon0: number;
  diverging: boolean;
  emptyMessage?: string;
  scaleMax?: number | null;
  measurementStart?: string;
  measurementEnd?: string;
  updatedAt?: string;
  dataStatus?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const masked = useMemo(() => grid.map((row, i) =>
    row.map((cell, j) =>
      cell != null && Number.isFinite(cell) && cellIntersectsZimbabwe(lat0 + i, lon0 + j) ? cell : null,
    ),
  ), [grid, lat0, lon0]);
  const values = masked.flat().filter((cell): cell is number => cell != null && Number.isFinite(cell));
  const ownLimit = diverging
    ? Math.max(...values.map((value) => Math.abs(value)), 0)
    : Math.max(...values, 0);
  const limit = scaleMax != null && Number.isFinite(scaleMax) && scaleMax > 0
    ? Math.max(scaleMax, ownLimit)
    : ownLimit;
  const hasPaint = values.length > 0;
  const nlat = masked.length;
  const nlon = masked[0]?.length ?? 0;
  // Extra isolines give more labelled readings across Zimbabwe when the field varies.
  const contourLevels = limit > 0
    ? Array.from({ length: diverging ? 9 : 7 }, (_, i) =>
        diverging ? -limit + (i + 1) * limit / 5 : (i + 1) * limit / 8)
    : [];
  const scaleColors = diverging
    ? [temporalColor(limit, limit), temporalColor(0, limit), temporalColor(-limit, limit)]
    : [1, 0.75, 0.5, 0.25, 0].map((fraction) => spatialColor(limit * fraction, limit));
  const scaleTicks = hasPaint && limit > 0 ? colorScaleTicks(limit, diverging) : [];

  const contours = useMemo(
    () => (hasPaint ? contourLevels.map((level) => ({ level, segments: gradientContourSegments(masked, level) })) : []),
    [masked, limit, diverging, hasPaint],
  );
  const renderState = useRef({ masked, limit, lat0, lon0, nlat, nlon, contours });
  renderState.current = { masked, limit, lat0, lon0, nlat, nlon, contours };
  const sourceRef = useRef<{ changed: () => void } | null>(null);
  const [nearViewport, setNearViewport] = useState(false);
  useEffect(() => { sourceRef.current?.changed(); }, [masked, limit, lat0, lon0, contours]);

  // Mount OpenLayers only when this panel is near the viewport — empty panels stay SVG-only.
  useEffect(() => {
    if (!hasPaint) {
      setNearViewport(false);
      return;
    }
    const host = hostRef.current;
    if (!host) return;
    if (typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    let armed = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (armed) return;
        if (entries.some((entry) => entry.isIntersecting)) {
          armed = true;
          io.disconnect();
          setNearViewport(true);
        }
      },
      { root: null, rootMargin: "160px 0px", threshold: 0.01 },
    );
    io.observe(host);
    return () => io.disconnect();
  }, [hasPaint]);

  useEffect(() => {
    if (!hasPaint || !nearViewport) return;
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let map: { setTarget: (target?: HTMLElement) => void; dispose: () => void } | null = null;
    let resizeObserver: ResizeObserver | null = null;

    void (async () => {
      const ol = await loadOpenLayers();
      if (disposed || !hostRef.current) return;
      const { Map, View, TileLayer, XYZ, ImageLayer, ImageCanvas, fromLonLat } = ol;
      const tileSource = (url: string, attributions: string) => {
        let source = sharedTileSources.get(url);
        if (!source) {
          source = new XYZ({
            url,
            attributions,
            maxZoom: STREET_MAX_ZOOM,
            crossOrigin: "anonymous",
            transition: 0,
          });
          sharedTileSources.set(url, source);
        }
        return source;
      };
      const project = (lon: number, lat: number): [number, number] => {
        const projected = fromLonLat([lon, lat]);
        return [projected[0] ?? 0, projected[1] ?? 0];
      };
      const imageSource = new ImageCanvas({
          ratio: 1,
          projection: "EPSG:3857",
          canvasFunction: (extent: number[], _resolution: number, _pixelRatio: number, size: number[]) => {
            const { masked, limit, lat0, lon0, nlat, nlon, contours } = renderState.current;
            const paint = (value: number) => diverging ? temporalColor(value, limit) : spatialColor(value, limit);
            const canvas = document.createElement("canvas");
            const width = size[0] ?? 0;
            const height = size[1] ?? 0;
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            if (!ctx || width === 0 || height === 0) return canvas;
            const [minX, minY, maxX, maxY] = extent as [number, number, number, number];
            const spanX = maxX - minX;
            const spanY = maxY - minY;
            if (spanX === 0 || spanY === 0) return canvas;
            const pixel = (lon: number, lat: number): [number, number] => {
              const [x, y] = project(lon, lat);
              return [((x - minX) / spanX) * width, ((maxY - y) / spanY) * height];
            };
            const MIN_MAP_READINGS = 5;
            const MIN_LABEL_GAP = Math.max(32, Math.min(width, height) * 0.1);
            const formatReading = (value: number) => value.toFixed(limit < 0.1 ? 3 : 2);
            // Seed NW / NE / centre / SW / SE measured values first so every panel
            // (including Current TEC) keeps ≥5 readings even when isolines cluster.
            const contourLabels: MapReadingLabel[] = distributedGridReadings(
              masked,
              lat0,
              lon0,
              pixel,
              formatReading,
              MIN_MAP_READINGS,
            );
            const farEnough = (x: number, y: number) =>
              contourLabels.every(label => Math.hypot(label.x - x, label.y - y) >= MIN_LABEL_GAP);
            const tryPushLabel = (text: string, x: number, y: number) => {
              if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
              if (!farEnough(x, y)) return false;
              contourLabels.push({ text, x, y });
              return true;
            };
            ctx.save();
            ctx.beginPath();
            ZIMBABWE_LAND.forEach(([lon, lat], index) => {
              const [x, y] = project(lon, lat);
              const px = ((x - minX) / spanX) * width;
              const py = ((maxY - y) / spanY) * height;
              if (index === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            });
            ctx.closePath();
            ctx.clip();
            ctx.beginPath();
            masked.forEach((row, i) => row.forEach((value, j) => {
              if (value == null) return;
              const [ax, ay] = pixel(lon0 + j, lat0 + i);
              const [bx, by] = pixel(lon0 + j + 1, lat0 + i + 1);
              ctx.rect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
            }));
            ctx.clip();
            for (let i = 0; i < nlat; i += 1) {
              for (let j = 0; j < nlon; j += 1) {
                const value = masked[i]?.[j];
                if (value == null || !Number.isFinite(value)) continue;
                const [x0, y0] = project(lon0 + j, lat0 + i);
                const [x1, y1] = project(lon0 + j + 1, lat0 + i + 1);
                const px0 = ((x0 - minX) / spanX) * width;
                const px1 = ((x1 - minX) / spanX) * width;
                const py0 = ((maxY - y0) / spanY) * height;
                const py1 = ((maxY - y1) / spanY) * height;
                const cellW = Math.abs(px1 - px0);
                const cellH = Math.abs(py1 - py0);
                // Cap sub-cell sampling — these panels are ~1° science grids, not print-quality.
                const steps = Math.max(1, Math.min(4, Math.ceil(Math.max(cellW, cellH) / 12)));
                for (let sy = 0; sy < steps; sy++) {
                  for (let sx = 0; sx < steps; sx++) {
                    const sample = sampleGradient(masked, j + (sx + 0.5) / steps - 0.5, i + (sy + 0.5) / steps - 0.5);
                    if (sample == null) continue;
                    const [ax, ay] = pixel(lon0 + j + sx / steps, lat0 + i + sy / steps);
                    const [bx, by] = pixel(lon0 + j + (sx + 1) / steps, lat0 + i + (sy + 1) / steps);
                    ctx.fillStyle = paint(sample);
                    ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax) + 0.5, Math.abs(by - ay) + 0.5);
                  }
                }
              }
            }
            // Keep the street network visible through the TEC fill while drawing labels at full strength.
            ctx.globalCompositeOperation = "destination-in";
            ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
            ctx.fillRect(0, 0, width, height);
            ctx.globalCompositeOperation = "source-over";
            // Labelled isolines, as in Matamba & Danskin Figure 3. Missing
            // corners never participate, so contours cannot bridge data gaps.
            for (const { level, segments } of contours) {
              const candidates: Array<{ x: number; y: number; length: number }> = [];
              ctx.beginPath();
              for (const [a, b] of segments) {
                const lonA = lon0 + a[0] + 0.5;
                const latA = lat0 + a[1] + 0.5;
                const lonB = lon0 + b[0] + 0.5;
                const latB = lat0 + b[1] + 0.5;
                const [ax, ay] = pixel(lonA, latA);
                const [bx, by] = pixel(lonB, latB);
                ctx.moveTo(ax, ay);
                ctx.lineTo(bx, by);
                const length = Math.hypot(bx - ax, by - ay);
                const midLon = (lonA + lonB) / 2;
                const midLat = (latA + latB) / 2;
                if (length > 12 && isInlandZimbabweReading(midLon, midLat)) {
                  candidates.push({ x: (ax + bx) / 2, y: (ay + by) / 2, length });
                }
              }
              ctx.strokeStyle = "rgba(255,255,255,0.65)";
              ctx.lineWidth = 1;
              ctx.stroke();
              candidates
                .sort((left, right) => right.length - left.length)
                .forEach(candidate => {
                  tryPushLabel(formatReading(level), candidate.x, candidate.y);
                });
            }
            ctx.restore();
            const landPath = () => {
              ctx.beginPath();
              ZIMBABWE_LAND.forEach(([lon, lat], index) => {
                const [x, y] = pixel(lon, lat);
                if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
              });
              ctx.closePath();
            };
            landPath();
            ctx.strokeStyle = "#ff6464";
            ctx.lineWidth = 2;
            ctx.stroke();
            // Draw readings only when the whole text box stays inside the red outline.
            ctx.font = "bold 11px system-ui";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.lineJoin = "round";
            const labelFitsInside = (x: number, y: number, text: string) => {
              const halfWidth = ctx.measureText(text).width / 2 + 3;
              const halfHeight = 8;
              landPath();
              return [
                [x, y],
                [x - halfWidth, y - halfHeight],
                [x + halfWidth, y - halfHeight],
                [x - halfWidth, y + halfHeight],
                [x + halfWidth, y + halfHeight],
              ].every(([px, py]) => ctx.isPointInPath(px, py));
            };
            ctx.save();
            landPath();
            ctx.clip();
            for (const label of contourLabels) {
              const x = label.x;
              const y = label.y;
              if (!labelFitsInside(x, y, label.text)) continue;
              ctx.lineWidth = 4;
              ctx.strokeStyle = "rgba(0,0,0,0.9)";
              ctx.strokeText(label.text, x, y);
              ctx.fillStyle = "#fff";
              ctx.fillText(label.text, x, y);
            }
            ctx.restore();
            return canvas;
          },
        });
      sourceRef.current = imageSource;
      const overlay = new ImageLayer({ source: imageSource });

      const landLons = ZIMBABWE_LAND.map(([lon]) => lon);
      const landLats = ZIMBABWE_LAND.map(([, lat]) => lat);
      const southWest = project(Math.min(...landLons), Math.min(...landLats));
      const northEast = project(Math.max(...landLons), Math.max(...landLats));
      const view = new View({
        center: project(
          (Math.min(...landLons) + Math.max(...landLons)) / 2,
          (Math.min(...landLats) + Math.max(...landLats)) / 2,
        ),
        zoom: 7,
        maxZoom: 11,
        minZoom: 5.5,
      });
      const created = new Map({
        // Cap at 1 — four retina maps were downloading 4–9× the tile pixels needed.
        pixelRatio: 1,
        layers: [
          new TileLayer({
            source: tileSource(STREET_URL, STREET_ATTRIBUTION),
            preload: 0,
          }),
          overlay,
        ],
        view,
      });
      const fitToZimbabwe = () => {
        const frame = hostRef.current;
        const width = frame?.clientWidth || 640;
        const height = frame?.clientHeight || 420;
        if (created.getTarget()) created.updateSize();
        view.fit([southWest[0], southWest[1], northEast[0], northEast[1]], {
          padding: [16, 96, 16, 16],
          maxZoom: 8.5,
          size: [width, height],
        });
      };
      // Fit before the map is attached so the first request is the final zoom.
      fitToZimbabwe();
      created.setTarget(hostRef.current);
      if (disposed) {
        created.setTarget(undefined);
        created.dispose();
        return;
      }
      map = created;
      resizeObserver = new ResizeObserver(fitToZimbabwe);
      resizeObserver.observe(host);
    })().catch(() => {
      /* Section copy already covers gradient / feed failure. */
    });

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      map?.setTarget(undefined);
      map?.dispose();
      sourceRef.current = null;
    };
  }, [diverging, hasPaint, nearViewport]);

  return (
    <figure className="tec-gradient-map">
      <figcaption>
        {title} ({unit})
        <small className="tec-gradient-time-range">
          {measurementStart && measurementEnd
            ? `Measurement window: ${formatHarare(measurementStart)} – ${formatHarare(measurementEnd)}`
            : hasPaint ? "Measurement window timestamp unavailable" : "No measurements available for this map"}
        </small>
      </figcaption>
      <div className="tec-gradient-frame">
        <div
          ref={hostRef}
          className="tec-gradient-hybrid"
          aria-label={`${title} on the street map, ${unit}`}
        >
          {!hasPaint && <ZimbabweOutlinePlaceholder />}
        </div>
        {hasPaint && (
          <div
            className="tec-gradient-inset-scale"
            role="img"
            aria-label={`Colour scale in ${unit}, from ${scaleTicks[scaleTicks.length - 1]?.label ?? "0"} to ${scaleTicks[0]?.label ?? limit.toFixed(2)}`}
          >
            <strong>{unit}</strong>
            <div className="tec-gradient-scale-body">
              <div className="tec-gradient-scale-ticks" aria-hidden="true">
                {scaleTicks.map(tick => (
                  <span key={tick.value} style={{ top: `${tick.position}%` }}>{tick.label}</span>
                ))}
              </div>
              <i style={{ background: `linear-gradient(180deg, ${scaleColors.join(", ")})` }} />
            </div>
          </div>
        )}
        {!hasPaint && (
          <div className="tec-gradient-map-empty" role="status">
            <strong>Awaiting measured TEC</strong>
            <span>{emptyMessage || "No supported gradient cells in this window."}</span>
            <small>Automatic retry is active. Unavailable observations are never replaced with synthetic values.</small>
          </div>
        )}
        <div className="tec-gradient-map-key">OpenStreetMap streets · Red outline: Zimbabwe · Clear: outside Zimbabwe</div>
      </div>
      <small className="tec-gradient-updated" aria-live="polite">
        {dataStatus}
        {dataStatus && updatedAt && " · "}
        {updatedAt && <>Snapshot generated <time dateTime={updatedAt}>{formatHarare(updatedAt)}</time></>}
      </small>
    </figure>
  );
}

export default function TecGradientMaps() {
  const [maps, setMaps] = useState<TecGradientMapsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [pendingMessage, setPendingMessage] = useState("");
  const [explainOpen, setExplainOpen] = useState(false);
  const panelRef = useRef<HTMLElement | null>(null);
  useAutoOpenOnView(panelRef, explainOpen, setExplainOpen, {
    enabled: Boolean(maps?.available),
  });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // OpenLayers loads when each map panel intersects the viewport — do not
    // preload the chunk here ahead of those observers.
    if (lastCompletedMaps && recent(lastCompletedMaps)) setMaps({ ...lastCompletedMaps, cached: true });
    const load = async () => {
      let delay = 10_000;
      try {
        const payload = await getTecGradients();
        if (cancelled) return;
        if (payload.available) {
          setPendingMessage("");
          lastCompletedMaps = payload;
          setMaps(previous => previous?.available && previous.generated_at === payload.generated_at &&
            previous.cached === payload.cached ? previous : payload);
        } else {
          setPendingMessage(payload.message || "The next measured window is being prepared.");
          setMaps(previous => previous?.available && recent(previous) ? previous : payload);
        }
        setFailed(false);
        delay = payload.available
          ? 30_000
          : /background|ephemeris|Retrying|calculated/i.test(payload.message || "")
            ? 3_000
            : 8_000;
      } catch { if (!cancelled) setFailed(true); }
      if (!cancelled) timer = setTimeout(load, delay);
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [retry]);

  const analysis = useMemo(() => {
    if (!maps?.available || maps.lat0 == null || maps.lon0 == null) {
      return { lead: "", bullets: [] as string[] };
    }
    const when = windowPhrase(maps);
    const spatialCells = paintedCells(maps.spatial, maps.lat0, maps.lon0);
    const steepest = spatialCells.reduce<PaintedCell | null>(
      (best, cell) => (!best || cell.value > best.value ? cell : best),
      null,
    );
    const west = meanOf(spatialCells.filter((cell) => cell.lon < 29));
    const east = meanOf(spatialCells.filter((cell) => cell.lon > 31));
    const eastWest = maps.spatial_east_max_tecu_per_deg;
    const northSouth = maps.spatial_north_max_tecu_per_deg;
    const stronger = eastWest != null && northSouth != null
      ? (eastWest >= northSouth ? "east–west" : "north–south")
      : null;
    const lead = `The left map is how fast TEC changes from place to place across Zimbabwe in the ${maps.window_minutes}-minute window ${when}. Blue is a smooth ionosphere and red is a steep change, in TECU per degree. The right map is the change from the first ${maps.half_minutes} minutes of that window to the second, in TECU per minute: red is TEC rising, blue is TEC falling, and pale is little change. Colour stops at the red Zimbabwe outline.`;
    const bullets: string[] = [];
    bullets.push(
      `This window has ${maps.ipp_count} pierce points, ${maps.ipp_count_first_half} in the first half and ${maps.ipp_count_second_half} in the second. Each point is kept only at elevation ${ELEVATION_MIN_DEG}° or higher. The spatial colour is the Scharr magnitude on the 1° grid after every cell inside the outline takes the nearest measured bin and a ${maps.median_filter_size}-cell median. That is the gradient used by Matamba and Danskin (2022).`,
    );
    if (steepest && maps.spatial_max_tecu_per_deg != null && maps.spatial_mean_tecu_per_deg != null) {
      const direction = stronger
        ? ` The larger component is ${stronger}: the east–west peak is ${formatNumber(eastWest)} TECU/deg and the north–south peak is ${formatNumber(northSouth)} TECU/deg.`
        : "";
      const sides = west != null && east != null
        ? ` Cells west of 29°E average ${west.toFixed(3)} TECU/deg, and cells east of 31°E average ${east.toFixed(3)} TECU/deg.`
        : "";
      bullets.push(
        `The steepest cell is ${formatNumber(maps.spatial_max_tecu_per_deg)} TECU/deg in ${zimbabweSide(steepest.lat, steepest.lon)} (about ${Math.abs(steepest.lat).toFixed(1)}°S, ${steepest.lon.toFixed(1)}°E). The mean of the coloured cells is ${formatNumber(maps.spatial_mean_tecu_per_deg)} TECU/deg.${direction}${sides} A steep cell means nearby receivers see different ionospheric delay.`,
      );
    }
    if (maps.temporal_available && maps.temporal_min_tecu_per_min != null && maps.temporal_max_tecu_per_min != null) {
      const temporalCells = paintedCells(maps.temporal, maps.lat0, maps.lon0);
      const rising = temporalCells.filter((cell) => cell.value > 0).length;
      const falling = temporalCells.filter((cell) => cell.value < 0).length;
      const extreme = temporalCells.reduce<PaintedCell | null>(
        (best, cell) => (!best || Math.abs(cell.value) > Math.abs(best.value) ? cell : best),
        null,
      );
      const meanBit = maps.temporal_mean_tecu_per_min != null
        ? `, and the coloured cells average ${formatNumber(maps.temporal_mean_tecu_per_min)} TECU/min`
        : "";
      const extremeBit = extreme
        ? ` The largest time change is ${extreme.value >= 0 ? "a rise" : "a fall"} of ${Math.abs(extreme.value).toFixed(3)} TECU/min in ${zimbabweSide(extreme.lat, extreme.lon)}.`
        : "";
      bullets.push(
        `The time-change map runs from ${formatNumber(maps.temporal_min_tecu_per_min)} to ${formatNumber(maps.temporal_max_tecu_per_min)} TECU/min${meanBit}. ${rising} coloured cells are rising and ${falling} are falling.${extremeBit} Electron content often rises after sunrise. An assessment of local disturbance also needs same-time reference data and supporting observations.`,
      );
    } else {
      bullets.push(
        maps.temporal_message
          ? `The time-change map is omitted for this window. ${maps.temporal_message}`
          : "The time-change map is omitted for this window because one half does not have enough pierce points.",
      );
    }
    bullets.push(
      "Live code TEC can still carry a receiver bias. A station that stays high or low against its neighbours steepens the spatial map while the ionosphere itself is smooth. The median filter reduces a single-bin spike. A bias that lasts through the window remains in the colour.",
    );
    return { lead, bullets };
  }, [maps]);

  const mapStatus = maps?.available
    ? pendingMessage || failed || maps.cached ? "Cached measurement window" : "Measured window"
    : undefined;

  return (
    <section ref={panelRef} className="tec-gradient-maps" aria-label="TEC spatial and temporal gradients">
      <h2>TEC spatial and temporal gradients</h2>
      <p>
        Following <a href="https://doi.org/10.1029/2021SW003013" target="_blank" rel="noreferrer">Matamba and Danskin (2022), Figures 3–4</a>,
        spatial gradients use the Scharr magnitude (TECU/deg); temporal gradients are the
        second half minus the first half of the same 15-minute window, divided by 7.5 minutes (TECU/min).
        Filled colours and labelled contours sit inside the red Zimbabwe boundary.
        The source grid remains 1°. A cell inside the outline with no pierce point
        of its own takes the nearest measured bin before the median filter and the
        Scharr gradient. Cells outside the outline stay clear. The temporal map
        uses that same fill when both halves of the window have pierce points.
        Live code TEC can retain receiver bias, so gradients may include station offsets.
      </p>
      {failed && <p role="status">Gradient maps could not be loaded. The TEC database may be temporarily unavailable.
        {" "}<button className="btn" onClick={() => setRetry((value) => value + 1)}>Retry gradient maps</button>
      </p>}
      {!failed && maps == null && <p>Placing pierce points for the Scharr and temporal maps.</p>}
      {maps && !maps.available && <p>{maps.message}</p>}
      {maps?.available && pendingMessage && <p role="status">Showing the previous labelled window while the next is prepared. {pendingMessage}</p>}
      {(
        <>
          <div className="tec-gradient-map-row">
            <GradientHybridMap
              title="Spatial gradient"
              unit="TECU/deg"
              measurementStart={maps?.window_start}
              measurementEnd={maps?.window_end}
              updatedAt={maps?.generated_at}
              dataStatus={mapStatus}
              grid={maps?.spatial ?? EMPTY_GRID}
              lat0={maps?.lat0 ?? -23}
              lon0={maps?.lon0 ?? 25}
              diverging={false}
              emptyMessage={maps?.message || "Loading the latest measured spatial gradient…"}
            />
              <GradientHybridMap
                title="Temporal gradient"
                unit="TECU/min"
                measurementStart={maps?.window_start}
                measurementEnd={maps?.window_end}
                updatedAt={maps?.generated_at}
                dataStatus={maps?.temporal_available ? mapStatus : undefined}
                grid={maps?.temporal_available ? maps.temporal ?? EMPTY_GRID : EMPTY_GRID}
                lat0={maps?.lat0 ?? -23}
                lon0={maps?.lon0 ?? 25}
                diverging
                emptyMessage={maps?.temporal_message || "Awaiting measured coverage in both halves of the window."}
              />
          </div>
          {maps?.available && <div className="tec-map-diagnostic-grid">
            <div>
              <span>Spatial max</span>
              <strong>{formatNumber(maps.spatial_max_tecu_per_deg)} TECU/deg</strong>
            </div>
            <div>
              <span>Spatial mean</span>
              <strong>{formatNumber(maps.spatial_mean_tecu_per_deg)} TECU/deg</strong>
            </div>
            <div>
              <span>East-west max</span>
              <strong>{formatNumber(maps.spatial_east_max_tecu_per_deg)} TECU/deg</strong>
            </div>
            <div>
              <span>North-south max</span>
              <strong>{formatNumber(maps.spatial_north_max_tecu_per_deg)} TECU/deg</strong>
            </div>
            <div>
              <span>Temporal range</span>
              <strong>
                {maps.temporal_available
                  ? `${formatNumber(maps.temporal_min_tecu_per_min)} to ${formatNumber(maps.temporal_max_tecu_per_min)} TECU/min`
                  : "Awaiting both halves"}
              </strong>
            </div>
            <div>
              <span>Pierce points</span>
              <strong>{maps.ipp_count}</strong>
              <small>
                {maps.ipp_count_first_half} then {maps.ipp_count_second_half}
              </small>
            </div>
          </div>}
          {maps?.available && (
            <>
              <button
                type="button"
                onClick={() => setExplainOpen((open) => !open)}
                aria-expanded={explainOpen}
                style={{
                  marginTop: "0.55rem",
                  background: "transparent",
                  border: 0,
                  padding: 0,
                  color: "var(--accent)",
                  fontSize: "0.72rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                {explainOpen ? "Hide explanation" : "What does this graph mean?"}
              </button>
              {explainOpen && (
                <ChartAnalysisBox
                  key={`${maps.generated_at ?? ""}:${maps.ipp_count}:${analysis.lead.slice(0, 48)}`}
                  block={analysis}
                  title="What does this graph mean?"
                  afterLeadTitle="Scientific interpretation · Zimbabwe impact"
                />
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
