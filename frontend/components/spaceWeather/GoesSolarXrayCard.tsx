"use client";
import type { PlotAreaReporter } from "@/lib/chartPlotArea";
import { ChartDateRangeContext, utcDayBounds } from "@/components/charts/ChartDateRange";

import type { CSSProperties, KeyboardEvent } from "react";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { getGoesXrayArchive, getSolarBrief, type SolarBriefResponse } from "@/lib/api";
import { startVisiblePolling } from "@/lib/visiblePolling";
import { FLARE_SCALE, xrayFluxColor } from "@/lib/solarEventColors";
import type { ChartAnalysisBlock } from "@/lib/multiSourceChartAnalysis";
import { analyzeGoesXrayExplanation } from "@/lib/heliosphericChartAnalysis";
import type { GoesXrayTimelinePoint } from "@/lib/types";
import { nearestReading, OBSERVATION_READOUT_TOLERANCE_MS, type AnalysisPoint } from "@/lib/stormAnalysis";
import { loadLineChart } from "@/lib/loadLineChart";
import { useAutoOpenOnView } from "@/lib/useAutoOpenOnView";
import {
  ONE_H_MS,
  parseTimelineEpoch,
  startOfUtcDay,
  utcTimeAxisProps,
} from "@/lib/chartTimeAxis";

/** Shared Chart.js line chunk — one download for all Space Weather graphs. */
const LineChart = dynamic(() => loadLineChart().then((m) => m.default), {
  ssr: false,
  loading: () => (
    <div className="banner banner-info" role="status">
      Loading chart…
    </div>
  ),
});
const ChartAnalysisBox = dynamic(() => import("@/components/dashboard/ChartAnalysisBox"), {
  ssr: false,
});

export type GoesXrayRange = "6H" | "1D" | "3D" | "7D" | "30D";

const RANGE_HOURS: Record<GoesXrayRange, number> = {
  "6H": 6,
  "1D": 24,
  "3D": 72,
  "7D": 168,
  "30D": 720,
};

const UTC_DAY_MS = 24 * ONE_H_MS;

// NOAA Space Weather Scales — Radio Blackouts (R) map to GOES 0.1–0.8 nm peak flux:
// R1 = M1 (1e-5), R2 = M5 (5e-5), R3 = X1 (1e-4). Source: spaceweather.gov/noaa-scales-explanation
const FLARE_THRESHOLDS = [
  { value: 1e-8, label: "A", color: "#94a3b8" },
  { value: 1e-7, label: "B", color: "#38bdf8" },
  { value: 1e-6, label: "C", color: "#f97316" },
  { value: 1e-5, label: "R1 radio blackout threshold (M1)", color: "#ef4444" },
  { value: 5e-5, label: "R2 (M5)", color: "#fb7185" },
  { value: 1e-4, label: "R3 / X1", color: "#a855f7" },
];

function fluxClass(flux: number | null | undefined): string {
  if (flux == null || !Number.isFinite(flux) || flux <= 0) return "—";
  if (flux >= 1e-4) return `X${(flux / 1e-4).toFixed(1)}`;
  if (flux >= 1e-5) return `M${(flux / 1e-5).toFixed(1)}`;
  if (flux >= 1e-6) return `C${(flux / 1e-6).toFixed(1)}`;
  if (flux >= 1e-7) return `B${(flux / 1e-7).toFixed(1)}`;
  return `A${Math.max(flux / 1e-8, 0.1).toFixed(1)}`;
}

function formatFlux(flux: number | null | undefined): string {
  if (flux == null || !Number.isFinite(flux) || flux <= 0) return "N/A";
  return `${flux.toExponential(2)} W/m² · class ${fluxClass(flux)}`;
}

function flareYTick(value: number): string {
  const decades: Array<[number, string]> = [
    [1e-8, "A"],
    [1e-7, "B"],
    [1e-6, "C"],
    [1e-5, "M"],
    [1e-4, "X"],
    [1e-3, "X+"],
  ];
  for (const [mark, label] of decades) {
    const ratio = value / mark;
    if (ratio > 0.85 && ratio < 1.15) return label;
  }
  return "";
}

/**
 * NOAA SWPC-style GOES X-ray flux card for Live Metric Timelines and Solar Activity.
 * Log scale with A–X class bands, long + short wavelength, timed samples.
 */
export default function GoesSolarXrayCard({
  title = "GOES X-ray flux",
  timeline,
  fallbackSeries,
  fallbackUpdated,
  xrayRange,
  onRangeChange,
  explanationOpen,
  onToggle,
  analysis,
  analysisDomain,
  selectedTime,
  hideHighlights = false,
  onPlotAreaChange,
  onPickTime,
}: {
  title?: string;
  timeline?: GoesXrayTimelinePoint[] | null;
  /** Legacy untimed long-band samples (W/m²), used only if timeline is empty. */
  fallbackSeries?: number[] | null;
  fallbackUpdated?: string | null;
  xrayRange?: GoesXrayRange;
  onRangeChange?: (range: GoesXrayRange) => void;
  explanationOpen?: boolean;
  onToggle?: () => void;
  analysis?: ChartAnalysisBlock;
  analysisDomain?: { min: number; max: number };
  selectedTime?: number;
  hideHighlights?: boolean;
  onPlotAreaChange?: PlotAreaReporter;
  onPickTime?: (time: number) => void;
}) {
  const calendar=useContext(ChartDateRangeContext);
  const [localRange, setLocalRange] = useState<GoesXrayRange>(xrayRange ?? "1D");
  const range = onRangeChange != null ? (xrayRange ?? localRange) : localRange;
  const setRange = onRangeChange ?? setLocalRange;

  const todayEnd = startOfUtcDay(Date.now()) + UTC_DAY_MS;
  const windowDays = analysisDomain
    ? Math.ceil((analysisDomain.max - analysisDomain.min) / UTC_DAY_MS)
    : range === "30D" ? 30 : 0;
  const monthly = windowDays > 7;
  const archiveEnd = monthly ? (analysisDomain?.max ?? todayEnd) : null;
  const archiveStart = archiveEnd == null ? null : archiveEnd - windowDays * UTC_DAY_MS;
  const [archive, setArchive] = useState<{ end: number; points: GoesXrayTimelinePoint[] } | null>(null);
  const [solarBrief, setSolarBrief] = useState<SolarBriefResponse | null>(null);

  useEffect(() => {
    let active = true;
    const loadBrief = () => {
      getSolarBrief()
        .then((payload) => {
          if (!active) return;
          setSolarBrief((current) => {
            if (
              (current?.c_percent != null || (current?.monitor_regions?.length ?? 0) > 0) &&
              payload.mode === "unavailable"
            ) {
              return current;
            }
            return payload;
          });
        })
        .catch(() => {
          /* Keep last good brief; analysis states unavailable when null. */
        });
    };
    loadBrief();
    const timer = window.setInterval(loadBrief, 5 * 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (archiveStart == null || archiveEnd == null) return;
    let active = true;
    const stop = startVisiblePolling(async () => {
      const chunks: { start: Date; end: Date }[] = [];
      let chunkStart = archiveStart;
      while (chunkStart < archiveEnd) {
        const chunkEnd = Math.min(chunkStart + 30 * UTC_DAY_MS, archiveEnd);
        chunks.push({
          start: new Date(chunkStart),
          end: new Date(chunkEnd - 1),
        });
        chunkStart = chunkEnd;
      }
      const points: GoesXrayTimelinePoint[] = [];
      for (let index = 0; index < chunks.length; index += 4) {
        const batch = chunks.slice(index, index + 4);
        const batchPoints = await Promise.all(batch.map(async chunk => (
          getGoesXrayArchive(
            chunk.start.toISOString().slice(0, 10),
            chunk.end.toISOString().slice(0, 10),
          ).catch(() => [])
        )));
        if (!active) return;
        points.push(...batchPoints.flat());
      }
      points.sort((a, b) => parseTimelineEpoch(a.t)! - parseTimelineEpoch(b.t)!);
      if (!active) return;
      setArchive(previous => points.length || previous?.end !== archiveEnd ? { end: archiveEnd, points } : previous);
    }, 5 * 60_000);
    return () => { active = false; stop(); };
  }, [archiveStart, archiveEnd]);

  const chart = useMemo(() => {
    const hours = windowDays > 7
      ? windowDays * 24
      : analysisDomain
        ? (analysisDomain.max - analysisDomain.min) / ONE_H_MS
        : calendar?.day ? 24 : RANGE_HOURS[range];
    const byMinute = new Map<number, GoesXrayTimelinePoint>();
    const archived = monthly && archive?.end === archiveEnd ? archive.points : [];
    const points = [...archived, ...(timeline ?? [])].filter(point => point?.t);
    if (monthly) {
      for (const point of points) {
        const ms = parseTimelineEpoch(point.t);
        if (ms == null) continue;
        const minute = Math.floor(ms / 60_000);
        const previous = byMinute.get(minute);
        const long = point.long ?? previous?.long ?? null;
        const short = point.short ?? previous?.short ?? null;
        if (long != null || short != null) byMinute.set(minute, { t: point.t, long, short });
      }
    }
    const observations = monthly
      ? [...byMinute.entries()].sort(([a], [b]) => a - b).map(([, point]) => point)
      : points;
    let epochs: number[] = [];
    let longBand: (number | null)[] = [];
    let shortBand: (number | null)[] = [];
    let labels: string[] = [];

    if (observations.length) {
      const parsed = observations
        .map((p) => {
          const ms = parseTimelineEpoch(p.t);
          return ms == null
            ? null
            : {
                ms,
                t: p.t,
                long: p.long != null && p.long > 0 ? p.long : null,
                short: p.short != null && p.short > 0 ? p.short : null,
              };
        })
        .filter((p): p is NonNullable<typeof p> => p != null);
      const       endMs =
        archiveEnd ??
        analysisDomain?.max ??
        (calendar?.day ? utcDayBounds(calendar.day).max : parsed[parsed.length - 1]?.ms ?? Date.now());
      const startMs =
        archiveStart ??
        analysisDomain?.min ??
        (calendar?.day ? utcDayBounds(calendar.day).min : endMs - hours * ONE_H_MS);
      const sliced = parsed.filter((p) => p.ms >= startMs && (monthly ? p.ms < endMs : p.ms <= endMs));
      epochs = sliced.map((p) => p.ms);
      longBand = sliced.map((p) => p.long);
      shortBand = sliced.map((p) => p.short);
      labels = sliced.map((p) => p.t);
    } else if (!monthly && fallbackSeries?.length) {
      const endMs = calendar?.day ? utcDayBounds(calendar.day).max : parseTimelineEpoch(fallbackUpdated ?? "") ?? Date.now();
      const step = Math.max(60_000, Math.floor((hours * ONE_H_MS) / Math.max(fallbackSeries.length - 1, 1)));
      const all = fallbackSeries.map((v, i) => ({
        ms: endMs - (fallbackSeries.length - 1 - i) * step,
        v: v > 0 ? v : null,
      }));
      const startMs = calendar?.day ? utcDayBounds(calendar.day).min : endMs - hours * ONE_H_MS;
      const sliced = all.filter((p) => p.ms >= (analysisDomain?.min ?? startMs) && p.ms <= (analysisDomain?.max ?? endMs));
      epochs = sliced.map((p) => p.ms);
      longBand = sliced.map((p) => p.v);
      shortBand = sliced.map(() => null);
      labels = epochs.map((ms) => new Date(ms).toISOString());
    }

    if (!epochs.length && !analysisDomain && !monthly) return null;
    const endMs =
      archiveEnd ??
      analysisDomain?.max ??
      (calendar?.day ? utcDayBounds(calendar.day).max : epochs[epochs.length - 1]);
    const startMs =
      archiveStart ??
      analysisDomain?.min ??
      (calendar?.day ? utcDayBounds(calendar.day).min : endMs - hours * ONE_H_MS);
    const domain = { min: startMs, max: endMs };
    const axis = utcTimeAxisProps(domain, {
      rangeHours: hours,
      majorHours: analysisDomain ? undefined : hours <= 6 ? 1 : hours <= 24 ? 4 : hours <= 72 ? 12 : 24,
    });
    const classDetails = longBand.map((v) => (v != null ? fluxClass(v) : null));
    return { labels, epochs, longBand, shortBand, axis, classDetails, startMs, endMs, observedDays: monthly ? new Set(epochs.map(startOfUtcDay)).size : 0 };
  }, [timeline, fallbackSeries, fallbackUpdated, range, calendar?.day, analysisDomain, monthly, archive, archiveStart, archiveEnd]);
  const flarePeaks = useMemo(() => {
    if (!chart) return [] as { time: number; flux: number }[];
    // Local maxima that reach M-class (≥1e-5) or X-class (≥1e-4) long-band flux.
    const M_THRESHOLD = 1e-5;
    const samples = chart.epochs
      .map((time, index) => {
        const flux = chart.longBand[index];
        return flux != null && Number.isFinite(flux) && flux > 0 ? { time, flux } : null;
      })
      .filter((sample): sample is { time: number; flux: number } => sample != null);
    if (samples.length < 3) return [];

    const peaks: { time: number; flux: number }[] = [];
    for (let index = 1; index < samples.length - 1; index += 1) {
      const prev = samples[index - 1];
      const curr = samples[index];
      const next = samples[index + 1];
      if (curr.flux < M_THRESHOLD) continue;
      if (curr.flux < prev.flux || curr.flux < next.flux) continue;
      // Keep the highest sample inside a ±2 h neighbourhood (one flare event).
      const nearby = samples.filter(
        sample => Math.abs(sample.time - curr.time) <= 2 * 60 * 60 * 1000,
      );
      const peak = nearby.reduce((best, sample) => (sample.flux > best.flux ? sample : best), curr);
      if (peaks.some(existing => Math.abs(existing.time - peak.time) < 3 * 60 * 60 * 1000)) continue;
      peaks.push(peak);
    }
    // Also catch an M+ flare that sits on the first/last sample of the window.
    for (const edge of [samples[0], samples[samples.length - 1]]) {
      if (edge.flux < M_THRESHOLD) continue;
      if (peaks.some(existing => Math.abs(existing.time - edge.time) < 3 * 60 * 60 * 1000)) continue;
      peaks.push(edge);
    }
    peaks.sort((a, b) => a.time - b.time);
    return peaks;
  }, [chart]);
  const flareMarkers = useMemo(() => {
    if (!chart || !flarePeaks.length) return [];
    const spanDays = (chart.endMs - chart.startMs) / (24 * 60 * 60 * 1000);
    return flarePeaks.map(peak => {
      const cls = fluxClass(peak.flux);
      const stamp = new Date(peak.time);
      const dayLabel = stamp.toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      });
      const isX = peak.flux >= 1e-4;
      return {
        x: peak.time,
        // e.g. "M5.2 · 5 Nov" on 30-day view so each M/X flare is easy to spot.
        label: spanDays > 3 ? `${cls} · ${dayLabel}` : cls,
        color: isX ? "#a855f7" : "#ef4444",
        highlighted: true,
      };
    });
  }, [chart, flarePeaks]);
  const selectedReadings = useMemo(() => {
    if (!chart || selectedTime == null) return null;
    const read = (values: (number | null)[]) => nearestReading(
      chart.epochs.map((time, index): AnalysisPoint => ({ time, value: values[index] ?? null })),
      selectedTime,
      OBSERVATION_READOUT_TOLERANCE_MS,
    );
    return { long: read(chart.longBand), short: read(chart.shortBand) };
  }, [chart, selectedTime]);

  const chartAnalysis = useMemo<ChartAnalysisBlock | undefined>(() => {
    if (!chart) return analysis;
    const longs = chart.longBand.filter((value): value is number => value != null && Number.isFinite(value) && value > 0);
    const latest = longs.at(-1) ?? null;
    const peak = longs.length ? Math.max(...longs) : null;
    const spanDays = (chart.endMs - chart.startMs) / (24 * 60 * 60 * 1000);
    const peaksForAnalysis = flarePeaks.map((row) => {
      const cls = fluxClass(row.flux);
      const dayLabel = new Date(row.time).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      });
      return {
        time: row.time,
        flux: row.flux,
        label: spanDays > 3 ? `${cls} · ${dayLabel}` : cls,
      };
    });
    const fromChart = analyzeGoesXrayExplanation({
      sampleCount: longs.length || undefined,
      latest,
      peak,
      peaks: peaksForAnalysis,
      epochs: chart.epochs,
      longBand: chart.longBand,
      brief: solarBrief,
    });
    if (!analysis) return fromChart;
    return {
      lead: fromChart.lead || analysis.lead,
      insights: [
        ...(fromChart.insights ?? []),
        ...(analysis.insights ?? []).filter(
          (insight) => !(fromChart.insights ?? []).includes(insight),
        ),
      ],
      bullets: [
        ...fromChart.bullets,
        ...analysis.bullets.filter((bullet) => !fromChart.bullets.includes(bullet)),
      ],
      sections: fromChart.sections ?? analysis.sections,
      confidence: fromChart.confidence ?? analysis.confidence,
    };
  }, [analysis, chart, flarePeaks, solarBrief]);
  const analysisKey = chartAnalysis
    ? `${chart?.epochs[0] ?? ""}:${chart?.epochs.at(-1) ?? ""}:${chartAnalysis.lead}:${(chartAnalysis.insights ?? []).join("|")}:${chartAnalysis.bullets.join("|")}`
    : "none";

  const hasData = Boolean(chart);
  const interactive = Boolean(hasData && (chartAnalysis || onToggle));
  const cardRef = useRef<HTMLDivElement>(null);
  const [localOpen, setLocalOpen] = useState(false);
  const explainOpen = Boolean(explanationOpen) || localOpen;
  const setExplainFromView = useCallback((next: boolean) => {
    setLocalOpen(next);
    if (!next && explanationOpen) onToggle?.();
  }, [explanationOpen, onToggle]);
  useAutoOpenOnView(cardRef, explainOpen, setExplainFromView, { enabled: interactive });
  const toggle = () => {
    if (!interactive) return;
    setLocalOpen((value) => !value);
    onToggle?.();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (interactive && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      toggle();
    }
  };

  return (
    <div
      ref={cardRef}
      className="card"
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-expanded={interactive ? explainOpen : undefined}
      aria-label={hasData ? "GOES X-ray flux graph" : undefined}
      onClick={() => toggle()}
      onKeyDown={onKeyDown}
      style={{ cursor: interactive ? "pointer" : "default", ...(analysisDomain ? { padding: "1rem 0", border: 0 } : {}) } satisfies CSSProperties}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "0.7rem",
          flexWrap: "wrap",
          gap: "0.5rem",
        }}
      >
        <div className="metric-label">{title}</div>
        {!analysisDomain && <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }} role="group" aria-label="GOES X-ray zoom">
          {(["6H", "1D", "3D", "7D", "30D"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setRange(r);
              }}
              style={{
                padding: "0.2rem 0.65rem",
                fontSize: "0.78rem",
                fontWeight: 700,
                borderRadius: "5px",
                border: `1px solid ${range === r ? "var(--accent)" : "var(--border)"}`,
                background: range === r ? "var(--accent)" : "var(--surface)",
                color: "#fff",
                cursor: "pointer",
              }}
            >
              {r === "6H" ? "6 Hour" : r === "1D" ? "1 Day" : r === "3D" ? "3 Day" : r === "7D" ? "7 Day" : "30 Day"}
            </button>
          ))}
        </div>}
      </div>

      {monthly && <p role="status">{archive?.end !== archiveEnd
        ? "Loading archived GOES X-ray measurements..."
        : `GOES X-ray observations from NOAA SWPC and NCEI on ${chart?.observedDays ?? 0} of ${windowDays} UTC days.`}</p>}
      {chart ? (
        <>
          {selectedReadings && selectedTime != null && !hideHighlights && <p aria-live="polite" style={{ fontSize: ".8rem", margin: "0 0 .45rem" }}>
            Selected marker · Long: {selectedReadings.long ? `${formatFlux(selectedReadings.long.value)} at ${new Date(selectedReadings.long.time).toISOString().slice(11, 16)} UTC` : "N/A"}
            {" · "}Short: {selectedReadings.short ? `${formatFlux(selectedReadings.short.value)} at ${new Date(selectedReadings.short.time).toISOString().slice(11, 16)} UTC` : "N/A"}
          </p>}
          <LineChart
            preserveSamples
            yAxisWidth={analysisDomain ? 80 : undefined}
            onPlotAreaChange={onPlotAreaChange}
            onPickTime={onPickTime}
            markerReadout={!hideHighlights && selectedTime != null && selectedReadings ? { x: selectedTime, lines: [
              `${new Date(selectedTime).toISOString().slice(11, 16)} UTC`,
              `Long: ${selectedReadings.long ? `${formatFlux(selectedReadings.long.value)} at ${new Date(selectedReadings.long.time).toISOString().slice(11, 16)} UTC` : "N/A"}`,
              `Short: ${selectedReadings.short ? `${formatFlux(selectedReadings.short.value)} at ${new Date(selectedReadings.short.time).toISOString().slice(11, 16)} UTC` : "N/A"}`,
            ] } : undefined}
            verticalMarkers={flareMarkers.length ? flareMarkers : undefined}
            labels={chart.labels}
            toggleableLegend
            datasets={[
              {
                label: "0.1–0.8 nm (long)",
                data: chart.longBand,
                omitMissingPoints: monthly,
                spanGaps: monthly ? 5 * 60_000 : undefined,
                color: "#f59e0b",
                valueColor: xrayFluxColor,
                borderWidth: 2,
              },
              {
                label: "0.05–0.4 nm (short)",
                data: chart.shortBand,
                omitMissingPoints: monthly,
                spanGaps: monthly ? 5 * 60_000 : undefined,
                color: "#a78bfa",
                borderWidth: 1.5,
              },
            ]}
            yLabel="X-ray flux (W/m²)"
            height={selectedTime != null ? 400 : 380}
            yLogScale
            yMin={1e-10}
            yMax={1e-3}
            formatYTick={flareYTick}
            thresholds={FLARE_THRESHOLDS}
            tooltipDetails={chart.classDetails}
            tooltipDetailLabel="GOES class"
            xValues={chart.epochs}
            epochMs={chart.epochs}
            {...chart.axis}
          />
          <div
            style={{
              display: "flex",
              gap: "1.1rem",
              flexWrap: "wrap",
              marginTop: "0.55rem",
              fontSize: "0.82rem",
            }}
          >
            {FLARE_SCALE.map((f) => (
              <span
                key={f.cls}
                title={`${f.label}: ${f.desc} (${f.flux})`}
                style={{ display: "flex", alignItems: "center", gap: "3px" }}
              >
                <span
                  style={{
                    display: "inline-block",
                    width: "10px",
                    height: "3px",
                    background: f.color,
                    borderRadius: "2px",
                  }}
                />
                {f.cls} · {f.desc}
              </span>
            ))}
          </div>
          <p className="sw-supporting-text" style={{ margin: "0.55rem 0 0" }}>
            NOAA SWPC GOES style: logarithmic flux with A–X class bands. Long band (0.1–0.8 nm)
            defines the operational flare class and the NOAA Radio Blackout (R) scale: R1 begins at
            M1 (10⁻⁵ W/m²), R2 at M5, R3 at X1. The red line marks the R1 radio blackout threshold.
            M-class and X-class peaks are labelled when they occur.
            {flareMarkers.length
              ? ` Marked flares: ${flareMarkers.map(marker => marker.label).join(", ")}.`
              : ""}
            {chart.longBand.length
              ? ` Latest long-band ${formatFlux(chart.longBand[chart.longBand.length - 1])}.`
              : ""}
          </p>
          {interactive ? (
            <div style={{ fontSize: "0.72rem", color: "var(--accent)", marginTop: "0.45rem", fontWeight: 700 }}>
              {explainOpen ? "Hide explanation" : "What does this graph mean?"}
            </div>
          ) : null}
          {explainOpen && chartAnalysis ? (
            <ChartAnalysisBox
              key={analysisKey}
              block={chartAnalysis}
              title="What does this graph mean?"
              afterLeadTitle="Scientific interpretation · Zimbabwe impact"
            />
          ) : null}
        </>
      ) : (
        <div className="banner banner-info">
          GOES X-ray flux data unavailable — NOAA SWPC feed offline or rate-limited.
        </div>
      )}
    </div>
  );
}
