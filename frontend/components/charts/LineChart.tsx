"use client";
import { ChartDateRangeContext, utcDayBounds, utcDaySampleIndices } from "./ChartDateRange";
import { useContext } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LogarithmicScale,
  LineElement,
  PointElement,
  Title,
  Tooltip,
} from "chart.js";
import { Line } from "react-chartjs-2";
import type { Chart as ChartInstance } from "chart.js";
import { chartRenderBudget, downsampleIndexes } from "@/lib/chartPerf";
import { reportPlotAreaPlugin, type PlotAreaReporter } from "@/lib/chartPlotArea";

ChartJS.register(CategoryScale, LinearScale, LogarithmicScale, PointElement, LineElement, Title, Tooltip, Legend, Filler);
// Space Weather dark UI — never fall back to Chart.js default grey (#666).
ChartJS.defaults.color = "#ffffff";
ChartJS.defaults.animation = false;
ChartJS.defaults.borderColor = "rgba(148, 163, 184, 0.28)";

interface PointMeta {
  error?: number | null;
  confidence?: number | null;
}

interface Dataset {
  /** Sparse native cadence on a shared grid; use numeric spanGaps to limit connections. */
  omitMissingPoints?: boolean;
  label: string;
  data: (number | null)[];
  color?: string;
  fill?: boolean;
  dashed?: boolean;
  /** Override Chart.js borderDash (takes precedence over `dashed`). */
  borderDash?: number[];
  borderWidth?: number;
  meta?: (PointMeta | null)[];
  /** Chart.js y-axis id — use "y2"/"y3"/"y4" for additional scales. */
  yAxisId?: "y" | "y2" | "y3" | "y4";
  /** Set false for PRN arcs where nulls mark real observation gaps. */
  spanGaps?: boolean | number;
  /** Straight segments for counts. A curve between sparse samples invents a peak. */
  tension?: number;
  /** Stroke each segment with the colour for that sample (e.g. flare class). */
  valueColor?: (value: number) => string;
}

interface ThresholdLine {
  value: number;
  label: string;
  color?: string;
  /** Shade the band above this line (e.g. fast-stream region ≥ 500 km/s). */
  fillAbove?: boolean;
  fillBelow?: boolean;
}

interface Props {
  /** Selected readings displayed immediately above the time marker. */
  markerReadout?: { x: number; lines: string[] };
  /** Viewport plot bounds, used to align an overlay across stacked charts. */
  onPlotAreaChange?: PlotAreaReporter;
  /** Fix left-axis width so stacked time panels share the same plot boundary. */
  yAxisWidth?: number;
  /** Click or drag within a numeric time axis to move a persistent analysis marker. */
  onPickTime?: (ms: number) => void;
  /** UTC/numeric x positions for independently timed event markers. */
  verticalMarkers?: { x: number; label: string; color?: string; highlighted?: boolean }[];
  pointCallout?: { x: number; y: number; label: string; color: string };
  highlightedWindow?: { start: number; end: number };
  /** Scientific source series: retain all samples and do not smooth curves. */
  preserveSamples?: boolean;
  labels: string[];
  datasets: Dataset[];
  yLabel?: string;
  height?: number | string;
  threshold?: ThresholdLine;
  /** Multiple horizontal reference lines (e.g. Moderate/High/Extreme bands). */
  thresholds?: ThresholdLine[];
  highlightDates?: string[];
  tooltipDetails?: (string | null)[];
  tooltipDetailLabel?: string;
  /** Smaller charts — larger points and nearest-point hover for report mini charts. */
  compact?: boolean;
  /** Right-hand Y-axis label when any dataset uses yAxisId "y2". */
  secondaryYLabel?: string;
  /** Extra right-hand axis for a third scale (e.g. proton temperature in K). */
  tertiaryYLabel?: string;
  /** Extra right-hand axis for a fourth scale. */
  quaternaryYLabel?: string;
  /** Checkbox legend — show/hide individual series. */
  toggleableLegend?: boolean;
  /** Draw ±meta.error at measured points; null errors have no bar. */
  errorBars?: boolean;
  /**
   * Numeric x-values parallel to `labels`/each dataset's `data`. When set,
   * the x-axis switches from the default category scale (ticks at
   * evenly-spaced array indices) to a linear numeric scale (ticks at
   * evenly-spaced real values) — for irregularly-sampled series (e.g. real
   * GPS epochs across a day) the category scale's index-based ticks land on
   * odd values instead of round hours.
   */
  xValues?: number[];
  /** X-axis title, e.g. "UT (hrs)". Only used together with `xValues`. */
  xLabel?: string;
  xMin?: number;
  xMax?: number;
  xStepSize?: number;
  /** Format numeric x-axis tick labels (used with `xValues`). */
  formatXTick?: (value: number) => string;
  /** Format left Y-axis tick labels (avoids float noise like 2.9000000000000004). */
  formatYTick?: (value: number) => string;
  /**
   * When set with hourly `xStepSize`, only these hours get strong grid lines;
   * other hourly ticks stay as faint demarcations (KNMI-style).
   */
  xMajorStepMs?: number;
  /** Epoch milliseconds parallel to labels — enables shared crosshair sync. */
  epochMs?: (number | null)[];
  /** Shared hover time (epoch ms) drawn as a vertical cursor across synced charts. */
  syncHoverMs?: number | null;
  /** Report hover time so sibling charts can draw the same vertical cursor. */
  onSyncHoverMs?: (ms: number | null) => void;
  /** Keep a visible marker when the series is long. Sparse multi-day TEC is unreadable at radius 0. */
  pointRadius?: number;
  /** Logarithmic primary Y axis (GOES X-ray flux). */
  yLogScale?: boolean;
  /** Hard / suggested primary Y bounds (e.g. solar-wind speed to show Fast stream). */
  yMin?: number;
  yMax?: number;
  ySuggestedMin?: number;
  ySuggestedMax?: number;
}

function epochGapPoints(
  values: (number | null)[],
  xValues: (number | null)[],
  maxGapMs: number,
) {
  const points: { x: number; y: number | null }[] = [];
  let previousX: number | null = null;
  values.forEach((value, index) => {
    const x = xValues[index];
    if (x == null || !Number.isFinite(x) || value == null || !Number.isFinite(value)) return;
    if (previousX != null && x - previousX > maxGapMs) {
      points.push({ x: previousX + (x - previousX) / 2, y: null });
    }
    points.push({ x, y: value });
    previousX = x;
  });
  return points;
}

function DatasetToggleLegend({
  datasets,
  visible,
  onToggle,
  colors,
}: {
  datasets: Dataset[];
  visible: boolean[];
  onToggle: (index: number) => void;
  colors: string[];
}) {
  return (
    <div
      role="group"
      aria-label="Chart series visibility"
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "0.65rem 1rem",
        marginBottom: "0.65rem",
      }}
    >
      {datasets.map((ds, i) => {
        const color = ds.color ?? colors[i % colors.length];
        const on = visible[i] ?? true;
        return (
          <label
            key={`${ds.label}-${i}`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.4rem",
              fontSize: "0.78rem",
              color: on ? "#fff" : "var(--text-muted)",
              cursor: "pointer",
              userSelect: "none",
            }}
          >
            <input
              type="checkbox"
              checked={on}
              onChange={() => onToggle(i)}
              style={{ width: 14, height: 14, accentColor: color, cursor: "pointer" }}
            />
            <span
              aria-hidden="true"
              style={{
                display: "inline-block",
                width: 18,
                height: 0,
                borderTop: `2px ${
                  ds.borderDash
                    ? "dotted"
                    : ds.dashed
                      ? "dashed"
                      : "solid"
                } ${color}`,
                opacity: on ? 1 : 0.35,
              }}
            />
            <span style={{ textDecoration: on ? "none" : "line-through", opacity: on ? 1 : 0.65 }}>
              {ds.label}
            </span>
          </label>
        );
      })}
    </div>
  );
}

export default function LineChart({
  markerReadout,
  onPlotAreaChange,
  yAxisWidth,
  onPickTime,
  verticalMarkers,
  pointCallout,
  highlightedWindow,
  preserveSamples = false,
  labels,
  datasets,
  yLabel = "VTEC (TECU)",
  height = 300,
  threshold,
  thresholds,
  highlightDates,
  tooltipDetails,
  tooltipDetailLabel = "Geomagnetic condition",
  compact = false,
  secondaryYLabel,
  tertiaryYLabel,
  quaternaryYLabel,
  toggleableLegend = false,
  errorBars = false,
  xValues,
  xLabel,
  xMin,
  xMax,
  xStepSize,
  formatXTick,
  formatYTick,
  xMajorStepMs,
  epochMs,
  syncHoverMs = null,
  onSyncHoverMs,
  pointRadius: pointRadiusOverride,
  yLogScale = false,
  yMin,
  yMax,
  ySuggestedMin,
  ySuggestedMax,
}: Props) {
  const calendar = useContext(ChartDateRangeContext);
  const selectedBounds = calendar?.day ? utcDayBounds(calendar.day) : null;
  if (selectedBounds && xValues?.some(v=>v>1e11)) { xMin=selectedBounds.min; xMax=selectedBounds.max; }
  const COLORS = ["#168bd2", "#ff8c00", "#00ff88", "#ff4444", "#a78bfa", "#34d399"];
  const budget = useMemo(() => chartRenderBudget(), []);
  // Cap drawn points so large VTEC / driver timelines stay interactive.
  const drawIdx = useMemo(
    () => {
      const indices = utcDaySampleIndices(calendar?.day ?? "", labels, epochMs, xValues);
      return preserveSamples ? indices : downsampleIndexes(indices.length,budget.maxPoints).map(i=>indices[i]);
    },
    [labels, epochMs, xValues, budget.maxPoints, preserveSamples, calendar?.day],
  );
  const drawLabels = useMemo(() => drawIdx.map((i) => labels[i]), [drawIdx, labels]);
  const drawXValues = useMemo(
    () => (xValues ? drawIdx.map((i) => xValues[i] ?? null) : undefined),
    [drawIdx, xValues],
  );
  const drawEpochMs = useMemo(
    () => (epochMs ? drawIdx.map((i) => epochMs[i] ?? null) : undefined),
    [drawIdx, epochMs],
  );
  const drawTooltipDetails = useMemo(
    () => (tooltipDetails ? drawIdx.map((i) => tooltipDetails[i] ?? null) : undefined),
    [drawIdx, tooltipDetails],
  );
  const drawDatasets = useMemo(
    () =>
      datasets.map((ds) => ({
        ...ds,
        data: drawIdx.map((i) => (i < ds.data.length ? ds.data[i] : null)),
        meta: ds.meta ? drawIdx.map((i) => ds.meta![i] ?? null) : undefined,
      })),
    [datasets, drawIdx],
  );
  const useNumericX = !!drawXValues && drawXValues.length === drawLabels.length;
  const useSecondary = drawDatasets.some((ds) => ds.yAxisId === "y2");
  const useTertiary = drawDatasets.some((ds) => ds.yAxisId === "y3");
  const useQuaternary = drawDatasets.some((ds) => ds.yAxisId === "y4");
  const datasetKey = useMemo(() => drawDatasets.map((d) => d.label).join("\0"), [drawDatasets]);
  const [visible, setVisible] = useState<boolean[]>(() => drawDatasets.map(() => true));
  const chartRef = useRef<ChartInstance<"line"> | null>(null);
  const verticalMarkersRef = useRef(verticalMarkers);
  const pointCalloutRef = useRef(pointCallout);
  const highlightedWindowRef = useRef(highlightedWindow);

  useEffect(() => {
    verticalMarkersRef.current = verticalMarkers;
    chartRef.current?.update("none");
  }, [verticalMarkers]);

  useEffect(() => {
    pointCalloutRef.current = pointCallout;
    highlightedWindowRef.current = highlightedWindow;
    chartRef.current?.draw();
  }, [pointCallout, highlightedWindow]);

  useEffect(() => {
    setVisible((prev) => {
      if (prev.length === drawDatasets.length) return prev;
      return drawDatasets.map((_, i) => prev[i] ?? true);
    });
  }, [datasetKey, drawDatasets.length]);

  // Sibling charts share syncHoverMs — force a redraw so the crosshair plugin re-runs.
  useEffect(() => {
    chartRef.current?.update("none");
  }, [syncHoverMs]);

  const toggleDataset = (index: number) => {
    setVisible((prev) => prev.map((on, i) => (i === index ? !on : on)));
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const plugins: any[] = [];
  plugins.push({
    id: "pointCallout",
    beforeDatasetsDraw(chart: ChartInstance<"line">) {
      const window = highlightedWindowRef.current;
      const { ctx, chartArea, scales: { x } } = chart;
      if (!window || !chartArea || !x) return;
      const left = Math.max(chartArea.left, x.getPixelForValue(window.start));
      const right = Math.min(chartArea.right, x.getPixelForValue(window.end));
      if (right <= left) return;
      ctx.save();
      ctx.fillStyle = "#3ad8ae30";
      ctx.fillRect(left, chartArea.top, right - left, chartArea.height);
      ctx.strokeStyle = "#70f0ca";
      ctx.strokeRect(left, chartArea.top, right - left, chartArea.height);
      ctx.restore();
    },
    afterDraw(chart: ChartInstance<"line">) {
      const callout = pointCalloutRef.current;
      const { ctx, chartArea, scales: { x, y } } = chart;
      if (!callout || !chartArea || !x || !y || !chart.isDatasetVisible(0)) return;
      const px = x.getPixelForValue(callout.x);
      const py = y.getPixelForValue(callout.y);
      const { left, right, top, bottom } = chartArea;
      if (px < left || px > right || py < top || py > bottom) return;

      ctx.save();
      ctx.font = "bold 12px sans-serif";
      const width = Math.min(right - left - 8, ctx.measureText(callout.label).width + 16);
      if (width <= 16) { ctx.restore(); return; }
      const boxX = Math.max(left + 4, Math.min(right - width - 4, px - width / 2));
      const above = py - top >= bottom - py;
      const boxY = above ? top + 5 : bottom - 28;
      const fromY = above ? boxY + 23 : boxY;
      const fromX = Math.max(boxX + 8, Math.min(boxX + width - 8, px));
      const angle = Math.atan2(py - fromY, px - fromX);

      ctx.strokeStyle = callout.color;
      ctx.fillStyle = callout.color;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(fromX, fromY); ctx.lineTo(px, py); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px - 8 * Math.cos(angle - .48), py - 8 * Math.sin(angle - .48));
      ctx.lineTo(px - 8 * Math.cos(angle + .48), py - 8 * Math.sin(angle + .48));
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#091526";
      ctx.fillRect(boxX, boxY, width, 23);
      ctx.strokeRect(boxX, boxY, width, 23);
      ctx.fillStyle = callout.color;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(callout.label, boxX + width / 2, boxY + 11.5, width - 12);
      ctx.restore();
    },
  });
  if (markerReadout) plugins.push({
    id: "selectedMarkerReadout",
    afterDraw(chart: ChartInstance<"line">) {
      const { ctx, chartArea, scales: { x } } = chart;
      if (!x || !chartArea || markerReadout.x < x.min || markerReadout.x > x.max) return;
      ctx.save(); ctx.font = "bold 12px sans-serif";
      const width = Math.min(chartArea.width, Math.max(...markerReadout.lines.map(line => ctx.measureText(line).width)) + 24);
      const height = markerReadout.lines.length * 17 + 10;
      const px = x.getPixelForValue(markerReadout.x);
      const left = Math.max(chartArea.left, Math.min(px - width / 2, chartArea.right - width));
      const top = chartArea.top - height - 6;
      ctx.fillStyle = "#0b1220"; ctx.fillRect(left, top, width, height);
      ctx.strokeStyle = "#ff00d4"; ctx.strokeRect(left, top, width, height);
      ctx.fillStyle = "#ffffff"; ctx.textAlign = "center"; ctx.textBaseline = "top";
      markerReadout.lines.forEach((line, index) => ctx.fillText(line, left + width / 2, top + 5 + index * 17, width - 12));
      ctx.restore();
    },
  });
  if (onPlotAreaChange) plugins.push(reportPlotAreaPlugin<"line">(onPlotAreaChange));
  const picking = useRef(false);
  const pickPointer = (event: { clientX: number; currentTarget: HTMLCanvasElement }) => {
    const chart = chartRef.current;
    if (!onPickTime || !chart) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const pixel = (event.clientX - rect.left) * chart.width / rect.width;
    const value = chart.scales.x.getValueForPixel(Math.max(chart.chartArea.left, Math.min(chart.chartArea.right, pixel)));
    if (typeof value === "number" && Number.isFinite(value)) onPickTime(value);
  };
  plugins.push({
    id: "timedEventMarkers",
    afterDraw(chart: ChartInstance<"line">) {
      const { ctx, chartArea, scales: { x } } = chart;
      const markers = verticalMarkersRef.current;
      if (!x || !chartArea || !markers?.length) return;
      ctx.save();
      ctx.beginPath(); ctx.rect(chartArea.left, chartArea.top, chartArea.width, chartArea.height); ctx.clip();
      let labelIndex = 0;
      for (const marker of markers) {
        if (!Number.isFinite(marker.x) || marker.x < x.min || marker.x > x.max) continue;
        const px = x.getPixelForValue(marker.x);
        ctx.strokeStyle = marker.color ?? "#f87171";
        ctx.lineWidth = marker.highlighted ? 2 : 1;
        ctx.setLineDash(marker.highlighted ? [] : [4, 3]);
        ctx.beginPath(); ctx.moveTo(px, chartArea.top); ctx.lineTo(px, chartArea.bottom); ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = marker.highlighted ? "bold 12px sans-serif" : "11px sans-serif";
        const width = ctx.measureText(marker.label).width;
        const left = Math.max(chartArea.left + 5, Math.min(px + 5, chartArea.right - width - 5));
        const baseline = chartArea.top + 14 + (labelIndex++ % 4) * 16;
        if (marker.highlighted) {
          ctx.fillStyle = marker.color ?? "#be123c";
          ctx.fillRect(left - 4, baseline - 12, width + 8, 16);
          ctx.fillStyle = "#ffffff";
          ctx.fillText(marker.label, left, baseline);
        } else {
          ctx.fillStyle = marker.color ?? "#f87171";
          ctx.fillText(marker.label, left, baseline);
        }
      }
      ctx.restore();
    },
  });
  if (errorBars) plugins.push({
    id: "measurementErrorBars",
    afterDatasetsDraw(chart: ChartInstance<"line">) {
      const { ctx, chartArea } = chart;
      ctx.save();
      ctx.beginPath();
      ctx.rect(chartArea.left, chartArea.top, chartArea.width, chartArea.height);
      ctx.clip();
      drawDatasets.forEach((dataset, datasetIndex) => {
        if (!chart.isDatasetVisible(datasetIndex)) return;
        const scale = chart.scales[dataset.yAxisId ?? "y"];
        if (!scale) return;
        ctx.strokeStyle = dataset.color ?? COLORS[datasetIndex % COLORS.length];
        ctx.lineWidth = 1.25;
        chart.getDatasetMeta(datasetIndex).data.forEach((element, index) => {
          const value = dataset.data[index], error = dataset.meta?.[index]?.error;
          if (value == null || error == null || !Number.isFinite(error) || error <= 0) return;
          const top = scale.getPixelForValue(value + error), bottom = scale.getPixelForValue(value - error);
          ctx.beginPath();
          ctx.moveTo(element.x, top); ctx.lineTo(element.x, bottom);
          ctx.moveTo(element.x - 4, top); ctx.lineTo(element.x + 4, top);
          ctx.moveTo(element.x - 4, bottom); ctx.lineTo(element.x + 4, bottom);
          ctx.stroke();
        });
      });
      ctx.restore();
    },
  });
  const thresholdLines: ThresholdLine[] = [
    ...(threshold ? [threshold] : []),
    ...(thresholds ?? []),
  ];
  if (thresholdLines.length > 0) {
    plugins.push({
      id: "threshold",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      afterDraw(chart: any) {
        const { ctx, chartArea, scales: { y } } = chart;
        if (!y || !chartArea) return;
        ctx.save();
        for (const line of thresholdLines) {
          if (line.value < y.min || line.value > y.max) continue;
          const yPx = y.getPixelForValue(line.value);
          const color = line.color ?? "#ff8c00";
          if (line.fillAbove) {
            ctx.fillStyle = `${color}22`;
            ctx.fillRect(
              chartArea.left,
              chartArea.top,
              chartArea.right - chartArea.left,
              Math.max(0, yPx - chartArea.top),
            );
          }
          if (line.fillBelow) {
            ctx.fillStyle = `${color}22`;
            ctx.fillRect(chartArea.left, yPx, chartArea.width, chartArea.bottom - yPx);
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([6, 3]);
          ctx.beginPath();
          ctx.moveTo(chartArea.left, yPx);
          ctx.lineTo(chartArea.right, yPx);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = color;
          ctx.font = "11px sans-serif";
          ctx.fillText(line.label, chartArea.left + 4, yPx - 4);
        }
        ctx.restore();
      },
    });
  }
  if (highlightDates?.length) {
    const dates = highlightDates;
    plugins.push({
      id: "stormHighlight",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      beforeDatasetsDraw(chart: any) {
        const { ctx, chartArea, scales } = chart;
        const x = scales.x;
        if (!x || !chartArea) return;
        ctx.save();
        ctx.fillStyle = "rgba(255, 68, 68, 0.14)";
        for (const d of dates) {
          let x0: number;
          let x1: number;
          if (useNumericX && drawXValues?.some(value => value != null && value > 1e11)) {
            // Shade the whole UTC day, independently of sampling cadence or data gaps.
            const start = Date.parse(`${d}T00:00:00Z`);
            if (!Number.isFinite(start)) continue;
            x0 = x.getPixelForValue(start);
            x1 = x.getPixelForValue(start + 86400000);
          } else {
            const idx = drawLabels.indexOf(d);
            if (idx < 0) continue;
            x0 = x.getPixelForValue(idx - 0.5);
            x1 = x.getPixelForValue(idx + 0.5);
          }
          x0 = Math.max(chartArea.left, x0);
          x1 = Math.min(chartArea.right, x1);
          if (x1 > x0) ctx.fillRect(x0, chartArea.top, x1 - x0, chartArea.bottom - chartArea.top);
        }
        ctx.restore();
      },
    });
  }

  if (drawEpochMs && drawEpochMs.length === drawLabels.length) {
    plugins.push({
      id: "syncCrosshair",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      afterEvent(chart: any, args: any) {
        if (!onSyncHoverMs) return;
        const event = args.event;
        if (!event || args.inChartArea === false) {
          if (event?.type === "mouseout") onSyncHoverMs(null);
          return;
        }
        if (event.type !== "mousemove" && event.type !== "click") return;
        const points = chart.getElementsAtEventForMode(event, "index", { intersect: false }, true);
        const idx = points?.[0]?.index;
        if (idx == null) return;
        const ms = drawEpochMs[idx];
        onSyncHoverMs(ms == null ? null : ms);
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      afterDraw(chart: any) {
        if (syncHoverMs == null || !drawEpochMs.length) return;
        const xScale = chart.scales.x;
        const { ctx, chartArea } = chart;
        if (!xScale || !chartArea) return;

        let xPx: number;
        if (useNumericX) {
          // Shared UTC cursor in absolute time — aligns across differently sampled panels.
          xPx = xScale.getPixelForValue(syncHoverMs);
        } else {
          let bestIdx = -1;
          let bestDelta = Number.POSITIVE_INFINITY;
          for (let i = 0; i < drawEpochMs.length; i++) {
            const ms = drawEpochMs[i];
            if (ms == null) continue;
            const delta = Math.abs(ms - syncHoverMs);
            if (delta < bestDelta) {
              bestDelta = delta;
              bestIdx = i;
            }
          }
          if (bestIdx < 0) return;
          xPx = xScale.getPixelForValue(bestIdx);
        }
        if (xPx < chartArea.left || xPx > chartArea.right) return;
        ctx.save();
        ctx.strokeStyle = "rgba(56, 189, 248, 0.95)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(xPx, chartArea.top);
        ctx.lineTo(xPx, chartArea.bottom);
        ctx.stroke();
        ctx.restore();
      },
    });
  }

  return (
    <div>
      {selectedBounds && !drawIdx.length && <p role="status">No loaded observations for {calendar?.day} UTC.</p>}
      {toggleableLegend && (
        <DatasetToggleLegend
          datasets={drawDatasets}
          visible={visible}
          onToggle={toggleDataset}
          colors={COLORS}
        />
      )}
      <div className="line-chart-canvas sw-chart-shell" style={{ height, position: "relative" }}>
      <Line
        ref={chartRef}
        style={onPickTime ? { touchAction: "none", cursor: "crosshair" } : undefined}
        onPointerDown={event => { if (onPickTime) { picking.current = true; event.currentTarget.setPointerCapture(event.pointerId); pickPointer(event); } }}
        onPointerMove={event => { if (picking.current) pickPointer(event); }}
        onPointerUp={event => { picking.current = false; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
        onLostPointerCapture={() => { picking.current = false; }}
        data={{
          labels: useNumericX ? undefined : drawLabels,
          datasets: drawDatasets.map((ds, i) => {
            const fallback = ds.color ?? COLORS[i % COLORS.length];
            let legendColor = fallback;
            if (ds.valueColor) {
              for (let k = ds.data.length - 1; k >= 0; k -= 1) {
                const sample = ds.data[k];
                if (typeof sample === "number" && Number.isFinite(sample)) {
                  legendColor = ds.valueColor(sample);
                  break;
                }
              }
            }
            const maxGapMs = useNumericX && typeof ds.spanGaps === "number" ? ds.spanGaps : null;
            return {
            label: ds.label,
            data: useNumericX && maxGapMs != null
              ? epochGapPoints(ds.data, drawXValues!, maxGapMs)
              : useNumericX
              ? ds.data.map((v, idx) => ({ x: drawXValues![idx], y: v })).filter(point => !ds.omitMissingPoints || point.y != null)
              : ds.data,
            hidden: !(visible[i] ?? true),
            borderColor: legendColor,
            backgroundColor: ds.fill ? `${legendColor}22` : "transparent",
            fill: ds.fill ?? false,
            borderWidth: ds.borderWidth ?? 2,
            borderDash: ds.borderDash ?? (ds.dashed ? [6, 4] : undefined),
            segment: ds.valueColor
              ? {
                  borderColor: (ctx: { p1?: { parsed?: { y?: number | null } } }) => {
                    const y = ctx?.p1?.parsed?.y;
                    if (typeof y !== "number" || !Number.isFinite(y)) return legendColor;
                    return ds.valueColor!(y);
                  },
                }
              : undefined,
            pointRadius:
              pointRadiusOverride != null
                ? pointRadiusOverride
                : budget.pointRadius === 0 || drawLabels.length > 80
                  ? 0
                  : compact
                    ? 2
                    : drawLabels.length > 200
                      ? 0
                      : budget.pointRadius,
            pointHoverRadius: compact ? 5 : 4,
            tension: ds.tension ?? (preserveSamples ? 0 : budget.tension),
            spanGaps: maxGapMs != null ? false : (ds.spanGaps ?? true),
            yAxisID: ds.yAxisId ?? "y",
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            meta: ds.meta as any,
          };
          }),
        }}
        options={{
          events: onPickTime ? ["mousemove", "mouseout", "click", "mousedown", "mouseup", "touchstart", "touchmove", "touchend"] : undefined,
          responsive: true,
          // Chart.js does not cancel delayed resize updates on destroy.
          resizeDelay: 0,
          devicePixelRatio: typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 2),
          maintainAspectRatio: false,
          color: "#ffffff",
          animation: budget.animation,
          layout: formatXTick || markerReadout
            ? { padding: { bottom: formatXTick ? 22 : 0, top: markerReadout ? markerReadout.lines.length * 17 + 22 : 0 } }
            : undefined,
          interaction: {
            mode: compact ? "nearest" : "index",
            intersect: compact,
            axis: "x",
          },
          plugins: {
            legend: {
              display: !toggleableLegend,
              labels: { color: "#fff", boxWidth: 12 },
            },
            tooltip: {
              mode: compact ? "nearest" : "index",
              intersect: compact,
              callbacks: {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                title: (items: any[]) => {
                  if (!items?.length) return "";
                  if (formatXTick && useNumericX) {
                    const x = items[0]?.parsed?.x;
                    if (typeof x === "number" && Number.isFinite(x)) {
                      const d = new Date(x);
                      return d.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
                    }
                  }
                  if (drawEpochMs?.length) {
                    const idx = items[0]?.dataIndex;
                    const ms = idx != null ? drawEpochMs[idx] : null;
                    if (ms != null) {
                      const d = new Date(ms);
                      return d.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
                    }
                  }
                  return items[0]?.label ?? "";
                },
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                label: (ctx: any) => {
                  const val = ctx.parsed.y;
                  let rendered: string;
                  if (typeof val !== "number" || !Number.isFinite(val)) {
                    rendered = "N/A";
                  } else if (yLogScale || (Math.abs(val) > 0 && Math.abs(val) < 1e-3)) {
                    rendered = val.toExponential(2);
                  } else if (formatYTick) {
                    rendered = formatYTick(val) || String(val);
                  } else {
                    rendered = String(val);
                  }
                  let line = `${ctx.dataset.label}: ${rendered}`;
                  // Extra detail (flare class, geomagnetic condition, downtime) goes in afterBody.
                  const meta = ctx.dataset.meta?.[ctx.dataIndex];
                  if (meta) {
                    if (meta.error != null) line += ` · error ${meta.error.toFixed(2)}`;
                    if (meta.confidence != null) line += ` · confidence ${meta.confidence.toFixed(0)}%`;
                  }
                  return line;
                },
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                afterBody: (items: any[]) => {
                  if (compact) return [];
                  const index = items[0]?.dataIndex;
                  const detail = index === undefined ? null : drawTooltipDetails?.[index];
                  return detail ? [`${tooltipDetailLabel}: ${detail}`] : [];
                },
              },
            },
          },
          scales: {
            x: useNumericX
              ? {
                  type: "linear" as const,
                  min: xMin,
                  max: xMax,
                  title: xLabel ? { display: true, text: xLabel, color: "#ffffff" } : undefined,
                  // Force ticks onto exact step boundaries (epoch ms). Chart.js "nice"
                  // rounding on large timestamps otherwise lands off :00 and every
                  // formatXTick returns "" — blank UTC axes on Solar Drivers charts.
                  afterBuildTicks:
                    xStepSize && xMin != null && xMax != null
                      ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        (axis: any) => {
                          const step = xStepSize;
                          const lo = Math.ceil(xMin / step) * step;
                          const ticks: { value: number }[] = [];
                          for (let v = lo; v <= xMax + step * 0.001; v += step) {
                            ticks.push({ value: v });
                          }
                          if (ticks.length === 0 || ticks[0].value > xMin) {
                            ticks.unshift({ value: xMin });
                          }
                          if (ticks[ticks.length - 1].value < xMax) {
                            ticks.push({ value: xMax });
                          }
                          axis.ticks = ticks;
                        }
                      : undefined,
                  ticks: {
                    color: "#ffffff",
                    stepSize: xStepSize,
                    maxRotation: 0,
                    minRotation: 0,
                    autoSkip: false,
                    includeBounds: true,
                    font: { size: 10 },
                    callback: formatXTick
                      ? function (value) {
                          const time = Number(value);
                          const label = formatXTick(time);
                          if (label && xMajorStepMs && xMin != null && xMax != null && this.chart.width < 520 && !label.includes("\n")) {
                            const availableLabels = Math.max(2, Math.floor((this.chart.width - 100) / 65));
                            const stride = Math.max(1, Math.ceil((xMax - xMin) / xMajorStepMs / availableLabels));
                            if (Math.round(time / xMajorStepMs) % stride !== 0) return "";
                          }
                          // Multi-line ticks: `00:00` then `18 Sep 2026` underneath.
                          if (label.includes("\n")) return label.split("\n");
                          return label;
                        }
                      : undefined,
                  },
                  grid: {
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    color: (ctx: any) => {
                      const raw = ctx?.tick?.value;
                      if (typeof raw !== "number" || !Number.isFinite(raw)) return "#244d73";
                      if (!xMajorStepMs || !xStepSize) return "#244d73";
                      // Stronger line on major (e.g. 6h) ticks; faint hourly demarcations.
                      const rem = ((raw % xMajorStepMs) + xMajorStepMs) % xMajorStepMs;
                      const onMajor = rem < 1 || rem > xMajorStepMs - 1;
                      return onMajor ? "rgba(148, 163, 184, 0.45)" : "rgba(36, 77, 115, 0.35)";
                    },
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    lineWidth: (ctx: any) => {
                      const raw = ctx?.tick?.value;
                      if (typeof raw !== "number" || !xMajorStepMs) return 1;
                      const rem = ((raw % xMajorStepMs) + xMajorStepMs) % xMajorStepMs;
                      const onMajor = rem < 1 || rem > xMajorStepMs - 1;
                      return onMajor ? 1.25 : 0.75;
                    },
                  },
                }
              : { ticks: { color: "#ffffff", maxTicksLimit: 8 }, grid: { color: "#244d73" } },
            y: {
              afterFit: yAxisWidth ? (axis) => { axis.width = yAxisWidth; } : undefined,
              position: "left",
              type: yLogScale ? ("logarithmic" as const) : undefined,
              min: yMin,
              max: yMax,
              suggestedMin: ySuggestedMin,
              suggestedMax: ySuggestedMax,
              title: { display: true, text: yLabel, color: "#ffffff" },
              ticks: {
                color: "#ffffff",
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                callback: (value: any) => {
                  const n = typeof value === "number" ? value : Number(value);
                  if (!Number.isFinite(n)) return "";
                  if (formatYTick) return formatYTick(n);
                  // Strip binary float noise (2.9000000000000004 → 2.9)
                  const abs = Math.abs(n);
                  if (abs === 0) return "0";
                  if (abs >= 100) return String(Math.round(n));
                  if (abs >= 10) return String(Math.round(n * 10) / 10);
                  if (abs >= 1) return String(Math.round(n * 100) / 100);
                  return String(Math.round(n * 1000) / 1000);
                },
              },
              grid: { color: "#244d73" },
            },
            ...(useSecondary
              ? {
                  y2: {
                    position: "right" as const,
                    title: { display: true, text: secondaryYLabel ?? "", color: "#ffffff" },
                    ticks: { color: "#ffffff" },
                    grid: { drawOnChartArea: false },
                  },
                }
              : {}),
            ...(useTertiary
              ? {
                  y3: {
                    position: "right" as const,
                    offset: true,
                    title: { display: true, text: tertiaryYLabel ?? "", color: "#ffffff" },
                    ticks: {
                      color: "#ffffff",
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      callback: (value: any) => {
                        const n = typeof value === "number" ? value : Number(value);
                        if (!Number.isFinite(n)) return "";
                        return n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n));
                      },
                    },
                    grid: { drawOnChartArea: false },
                  },
                }
              : {}),
            ...(useQuaternary
              ? {
                  y4: {
                    position: "right" as const,
                    offset: true,
                    title: { display: true, text: quaternaryYLabel ?? "", color: "#ffffff" },
                    ticks: {
                      color: "#ffffff",
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      callback: (value: any) => {
                        const n = typeof value === "number" ? value : Number(value);
                        if (!Number.isFinite(n)) return "";
                        return n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n));
                      },
                    },
                    grid: { drawOnChartArea: false },
                  },
                }
              : {}),
          },
        }}
        plugins={plugins as never}
      />
      </div>
    </div>
  );
}
