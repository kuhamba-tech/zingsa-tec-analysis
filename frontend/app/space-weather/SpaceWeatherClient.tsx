"use client";
import ChartDateRange, { ChartDateRangeContext } from "@/components/charts/ChartDateRange";

import Link from "next/link";
import SolarActivityLevels from "@/components/spaceWeather/SolarActivityLevels";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent } from "react";
import { useAutoOpenOnView } from "@/lib/useAutoOpenOnView";
import { SOLAR_FLUX_GUIDES } from "@/lib/solarFluxGuides";
import { getSpaceWeather, getSolarActivity, getTimelines, refreshSpaceWeather, getStations, getEkfStatus, getHeliosphericMonitor, getCorsConnected } from "@/lib/api";
import { peekSpaceWeather, publishSpaceWeather, subscribeSpaceWeather } from "@/lib/spaceWeatherStore";
import { absorbInlineBootPayload, bootSpaceWeather } from "@/lib/bootSpaceWeather";
import { bootSolarActivity } from "@/lib/bootSolarActivity";
import {
  peekSolarActivity,
  publishSolarActivity,
  subscribeSolarActivity,
  absorbInlineSolarBootPayload,
} from "@/lib/solarActivityStore";
import { peekStations, subscribeStations } from "@/lib/stationsStore";
import { peekHeliosphericMonitor } from "@/lib/heliosphericStore";
import { imfSeriesPoints } from "@/lib/imfBzWatch";
import ClickableMetricGrid from "@/components/spaceWeather/ClickableMetricGrid";
import { useObservatorySnapshot } from "@/components/spaceWeather/observatory/useObservatorySnapshot";
import DeferredMount from "@/components/spaceWeather/DeferredMount";
import SwSectionBanner from "@/components/spaceWeather/SwSectionBanner";
const StormAnalysis = dynamic(() => import("@/components/spaceWeather/StormAnalysis"), { ssr: false });
const SpaceWeatherNews = dynamic(() => import("@/components/spaceWeather/SpaceWeatherNews"), { ssr: false });
const EquatorialElectricFieldChart = dynamic(
  () => import("@/components/spaceWeather/EquatorialElectricFieldChart"),
  { ssr: false, loading: () => sectionFallback },
);
import { monitoringFreshness, observationTime } from "@/lib/monitoringStatus";
import { useSpaceWeatherAudience } from "@/lib/spaceWeatherAudience";
import SpaceWeatherAlertStack from "@/components/spaceWeather/SpaceWeatherAlertStack";
import SpaceWeatherStatusStrip from "@/components/spaceWeather/SpaceWeatherStatusStrip";
import {
  afterNextPaint,
  getInitialLoadProfile,
  getLoadProfile,
  isDocumentVisible,
  scheduleSecondary,
  type LoadProfile,
} from "@/lib/loadBudget";
import type { ChartAnalysisBlock } from "@/lib/multiSourceChartAnalysis";
import {
  analyzeF107Timeline,
  analyzeStationsOnlineTimeline,
} from "@/lib/dashboardChartAnalysis";
import { analyzeGoesXrayExplanation } from "@/lib/heliosphericChartAnalysis";
import {
  analyzeCmeCatalogue,
  analyzeFlareCatalogue,
  analyzeOperationalImpact,
  analyzeRadioBurstTable,
  analyzeSolarActivityLevels,
} from "@/lib/solarActivityChartAnalysis";
import {
  FLARE_BEAT,
  WIND_BEAT,
  ZIMBABWE_TRANSLATION,
} from "@/lib/scientistBulletin";
import AnalysisExplainPanel from "@/components/spaceWeather/AnalysisExplainPanel";
import {
  ONE_H_MS,
  SIX_H_MS,
  alignTimeDomain,
  chronologicalPoints,
  formatUtcAxisTick,
  parseTimelineEpoch,
  sharedTimeDomain,
} from "@/lib/chartTimeAxis";
import { alignEkfToPoints } from "@/lib/ekfAlign";
import { useFeedFreshness, type FeedStatus } from "@/lib/feedStatus";
import { connectedStreamCount, countSpiderLiveStationStatuses, zingsaOnlineCountPoints, ZINGSA_STATION_TOTAL, type LiveStationCounts } from "@/lib/liveStationStatus";
import type { EkfPoint, EkfStatus, SpaceWeatherCurrent, SolarActivityFull, SpaceWeatherTimelines, TimelinePoint } from "@/lib/types";
import { DashboardHeaderClocks } from "@/components/dashboard/DashboardClocks";
import SpaceWeatherTitleIcon from "@/components/spaceWeather/SpaceWeatherTitleIcon";
/** Quiet placeholder — avoid a wall of "Loading section…" on first paint. */
const sectionFallback = (
  <div
    className="sw-deferred-block"
    role="status"
    aria-label="Loading charts"
    style={{ minHeight: 8, margin: "0.35rem 0" }}
  />
);

const EarthsideSolarNews = dynamic(
  () => import("@/components/spaceWeather/EarthsideSolarNews"),
  { ssr: false, loading: () => sectionFallback },
);
const ScientificSpaceWeatherUpdates = dynamic(
  () => import("@/components/spaceWeather/ScientificSpaceWeatherUpdates"),
  { ssr: false, loading: () => sectionFallback },
);
const CauseEffectTimelineStack = dynamic(
  () =>
    import("@/lib/loadCauseEffectTimeline").then(({ loadCauseEffectTimelineStack }) =>
      loadCauseEffectTimelineStack().then((m) => m.default),
    ),
  { ssr: false, loading: () => sectionFallback },
);
const HeliosphericMonitorStack = dynamic(
  () => import("@/components/spaceWeather/HeliosphericMonitorStack"),
  { ssr: false, loading: () => sectionFallback },
);
const GoesSolarXrayCard = dynamic(
  () =>
    import("@/lib/loadGoesSolarXrayCard").then(({ loadGoesSolarXrayCard }) =>
      loadGoesSolarXrayCard().then((m) => m.default),
    ),
  { ssr: false, loading: () => sectionFallback },
);
const SolarCycleFullRecordCharts = dynamic(
  () => import("@/components/spaceWeather/SolarCycleFullRecordCharts"),
  { ssr: false, loading: () => sectionFallback },
);
const ZimbabweTecTeachingLab = dynamic(
  () => import("@/components/spaceWeather/ZimbabweTecTeachingLab"),
  { ssr: false, loading: () => sectionFallback },
);
const TecMethodComparisonLab = dynamic(
  () => import("@/components/spaceWeather/TecMethodComparisonLab"),
  { ssr: false, loading: () => sectionFallback },
);
const ZimbabweIonoResponseFigures = dynamic(
  () => import("@/components/spaceWeather/ZimbabweIonoResponseFigures"),
  { ssr: false, loading: () => sectionFallback },
);
const TecMapRmseChart = dynamic(
  () => import("@/components/spaceWeather/TecMapRmseChart"),
  { ssr: false, loading: () => sectionFallback },
);
const TecGradientMaps = dynamic(
  () => import("@/components/maps/TecGradientMaps"),
  { ssr: false, loading: () => sectionFallback },
);
const LiveTecMultiDayChart = dynamic(
  () => import("@/components/charts/LiveTecMultiDayChart"),
  { ssr: false, loading: () => sectionFallback },
);
const ZimbabweMeanDiurnalTec = dynamic(
  () => import("@/components/charts/ZimbabweMeanDiurnalTec"),
  { ssr: false, loading: () => sectionFallback },
);
const ReceiverBiasCharts = dynamic(
  () => import("@/components/spaceWeather/ReceiverBiasCharts"),
  { ssr: false, loading: () => sectionFallback },
);
const ZimbabweScientificTecPlots = dynamic(
  () => import("@/components/spaceWeather/ZimbabweScientificTecPlots"),
  { ssr: false, loading: () => sectionFallback },
);
const NorthSouthTecResearchLab = dynamic(
  () => import("@/components/spaceWeather/NorthSouthTecResearchLab"),
  { ssr: false, loading: () => sectionFallback },
);
const TecMethodUnderstandingPanel = dynamic(
  () => import("@/components/spaceWeather/TecMethodUnderstandingPanel"),
  { ssr: false, loading: () => sectionFallback },
);
const IndexScaleReference = dynamic(
  () => import("@/components/spaceWeather/IndexScaleReference"),
  { ssr: false, loading: () => null },
);
const AdvancedScientificIndices = dynamic(
  () => import("@/components/spaceWeather/AdvancedScientificIndices"),
  { ssr: false, loading: () => sectionFallback },
);
const LineChart = dynamic(() => import("@/components/charts/LineChart"), {
  ssr: false,
  loading: () => <div className="banner banner-info" role="status">Loading chart…</div>,
});
const ChartAnalysisBox = dynamic(() => import("@/components/dashboard/ChartAnalysisBox"), {
  ssr: false,
});
// ── Solar Cycle 25 reference ──────────────────────────────────────────────────
const SC25_START = new Date("2019-12-01").getTime();
const SC25_END_EST = new Date("2031-03-01").getTime();
function getSC25Progress(atMs: number): number {
  const t = Number.isFinite(atMs) && atMs > 0 ? atMs : SC25_START;
  return Math.min(100, Math.max(0, Math.round(((t - SC25_START) / (SC25_END_EST - SC25_START)) * 100)));
}

// ── Flare class scale (colours from solarEventColors) ───────────────────────────
function displayText(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function displayFlux(flux: unknown): string | null {
  const n = typeof flux === "number" ? flux : Number(flux);
  if (!Number.isFinite(n)) return null;
  return `${n.toExponential(2)} W/m²`;
}

// Interprets a live GOES flare-class reading (e.g. "B4.3") in plain language:
// the letter is the logarithmic X-ray class (each step ~10x flux), not a
// geomagnetic or GNSS impact rating. Operational radio blackout uses NOAA R-scale separately.
function interpretFlareClass(cls: string): string | null {
  const match = /^([ABCMX])([\d.]+)$/i.exec((cls || "").trim());
  if (!match) return null;
  const letter = match[1].toUpperCase();
  const multiplier = parseFloat(match[2]);
  const band: Record<string, string> = {
    A: "10⁻⁸–10⁻⁷ W/m²",
    B: "10⁻⁷–10⁻⁶ W/m²",
    C: "10⁻⁶–10⁻⁵ W/m²",
    M: "10⁻⁵–10⁻⁴ W/m²",
    X: "≥10⁻⁴ W/m²",
  };
  const range = band[letter];
  if (!range) return null;
  return `Right now: ${cls.toUpperCase()} is the GOES 0.1–0.8 nm class (${range}), multiplier ${multiplier} inside that letter. The class is not a geomagnetic storm.`;
}

function safePoints(points: TimelinePoint[] | undefined) {
  return Array.isArray(points) ? points : [];
}

function currentPoint(value: number | null | undefined, timestamp: string | null | undefined): TimelinePoint[] {
  return value == null || !Number.isFinite(value)
    ? []
    : [{ t: timestamp ?? new Date().toISOString(), v: value }];
}

function riskScore(risk: string | null | undefined): number | null {
  const key = (risk ?? "").toLowerCase();
  if (key === "low") return 0;
  if (key === "moderate") return 1;
  if (key === "high") return 2;
  if (key === "critical") return 3;
  return null;
}

function withCurrentFallback(points: TimelinePoint[], fallback: TimelinePoint[]) {
  return points.length > 0 ? points : fallback;
}

function snapshotTimelines(sw: SpaceWeatherCurrent): SpaceWeatherTimelines {
  const t = sw.updated_utc ?? new Date().toISOString();
  return {
    kp: currentPoint(sw.kp, t),
    dst: currentPoint(sw.dst, t),
    f107: currentPoint(sw.f107, t),
    solar_wind: currentPoint(sw.plasma_speed, t),
    s4: currentPoint(sw.s4, t),
    gnss_risk: currentPoint(riskScore(sw.gnss_risk), t),
    stations_online: currentPoint(sw.stations_online, t),
    mean_vtec: currentPoint(sw.mean_vtec, t),
    gic: [],
  };
}

// ── KP scale bands ────────────────────────────────────────────────────────────

type SolarInfoKey =
  | "summary"
  | "flare"
  | "xray"
  | "wind"
  | "alerts"
  | "flareEvents"
  | "cme"
  | "storms"
  | "impact";

type SolarInfo = {
  title: string;
  summary: string;
  detail: string;
};

// ── GNSS Impact ───────────────────────────────────────────────────────────────
function getGnssImpact(kp: number | null, s4: number | null, flare: string) {
  const hasKp = kp !== null && Number.isFinite(kp);
  const hasS4 = s4 !== null && Number.isFinite(s4);
  const hasFlare = /^[ABCMX]\d/i.test(flare);
  return {
    rtk: "Local accuracy not verified",
    ppp: "Convergence not measured",
    iono: "Compare local VTEC with a quiet reference",
    scint: hasS4 ? `S4 ${s4.toFixed(2)} — check observation time` : "S4 unavailable",
    hf: !hasFlare ? "Flare data unavailable" : /^[MX]/i.test(flare) ? "Dayside disruption possible — check NOAA alerts" : "Check NOAA radio-blackout alerts",
    cors: !hasKp ? "Geomagnetic data unavailable; local impact unverified" : kp >= 5
      ? "Global storm conditions — verify local receiver performance"
      : "Below global storm threshold; local accuracy remains unverified",
  };
}

function TimelineCard({
  graphId, title, pts, color, yLabel, threshold, thresholds, source, analysis, expanded, onToggle, emptyMsg, ekfPoints, ekfColor,
  syncHoverMs = null, onSyncHoverMs, timeDomain, yMin, yMax,
}: {
  graphId: string; title: string; pts: TimelinePoint[]; color: string; yLabel: string;
  threshold?: { value: number; label: string; color?: string; fillAbove?: boolean }; source: string;
  thresholds?: ComponentProps<typeof LineChart>["thresholds"];
  analysis: ChartAnalysisBlock; expanded: boolean; onToggle: (graphId: string) => void; emptyMsg?: string;
  ekfPoints?: EkfPoint[];
  ekfColor?: string;
  syncHoverMs?: number | null;
  onSyncHoverMs?: (ms: number | null) => void;
  timeDomain?: { min: number; max: number } | null;
  yMin?: number;
  yMax?: number;
}) {
  const chronoAll = chronologicalPoints(pts);
  const chrono = timeDomain
    ? chronoAll.filter((p) => p.ms >= timeDomain.min && p.ms <= timeDomain.max)
    : chronoAll;
  const useLowCadenceContext = graphId === "f107" && chrono.length < 2 && chronoAll.length > 1;
  const contextEnd = timeDomain?.max ?? chronoAll.at(-1)?.ms;
  const lowCadencePlot = useLowCadenceContext && contextEnd != null
    ? chronoAll
        .filter((point) => point.ms <= contextEnd && point.ms >= contextEnd - 72 * ONE_H_MS)
        .slice(-12)
    : [];
  const showLowCadenceContext = lowCadencePlot.length >= 2;
  // If a shared domain clipped everything (e.g. timelines still loading), fall
  // back to the raw series so we never flash "feed unavailable" with live points.
  const plot = showLowCadenceContext
    ? lowCadencePlot
    : chrono.length > 0
      ? chrono
      : chronoAll;
  const labels = plot.map((p) => p.t);
  const epochs = plot.map((p) => p.ms);
  const data = plot.map((p) => p.v);
  const ekf = alignEkfToPoints(
    plot.map((p) => ({ t: p.t, v: p.v })),
    ekfPoints,
  );
  const hasEkf = ekf.data.some((v) => v !== null);
  // A dashed line sitting on 0 while stations are online is not a computed
  // forecast (the filter was fit to the old 25-site catalog). Omit it.
  const observedOnline = data.some((v) => v != null && v > 0);
  const ekfFlatZero = ekf.data.every((v) => v == null || v === 0);
  const showEkf = hasEkf && !(graphId.startsWith("cors-online") && observedOnline && ekfFlatZero);
  const domain =
    (!showLowCadenceContext && chrono.length > 0 ? timeDomain : null) ??
    sharedTimeDomain([epochs]) ??
    (epochs.length
      ? alignTimeDomain(epochs[0] - ONE_H_MS, epochs[epochs.length - 1] + ONE_H_MS)
      : null);
  const speedScale = graphId === "solar-wind"
    ? (() => {
        const vals = data.filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
        const dMin = vals.length ? Math.min(...vals) : 400;
        const dMax = vals.length ? Math.max(...vals) : 550;
        return {
          ySuggestedMin: Math.max(200, Math.floor(Math.min(dMin, 400) / 20) * 20 - 20),
          ySuggestedMax: Math.ceil(Math.max(dMax, 600, 500) / 20) * 20,
        };
      })()
    : {};
  const spanHours = domain ? (domain.max - domain.min) / ONE_H_MS : 6;
  // A 6-hour or 24-hour window labels every hour. Longer windows keep 6-hour marks.
  const hourMarks = spanHours <= 26;
  const cardRef = useRef<HTMLDivElement>(null);
  const [localOpen, setLocalOpen] = useState(false);
  const explainOpen = expanded || localOpen;
  const setExplainFromView = useCallback((next: boolean) => {
    setLocalOpen(next);
    if (!next && expanded) onToggle(graphId);
  }, [expanded, graphId, onToggle]);
  useAutoOpenOnView(cardRef, explainOpen, setExplainFromView, { enabled: pts.length > 0 });
  const toggle = () => {
    if (pts.length === 0) return;
    setLocalOpen((value) => !value);
    onToggle(graphId);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle();
    }
  };
  return (
    <div
      ref={cardRef}
      className="card"
      role={pts.length > 0 ? "button" : undefined}
      tabIndex={pts.length > 0 ? 0 : undefined}
      aria-expanded={pts.length > 0 ? explainOpen : undefined}
      aria-label={pts.length > 0 ? title : undefined}
      onClick={toggle}
      onKeyDown={onKeyDown}
      style={{ cursor: pts.length > 0 ? "pointer" : "default" }}
    >
      <div className="metric-label" style={{ marginBottom: "0.6rem" }}>{title}</div>
      {plot.length > 0 && domain ? (
        <>
          <LineChart
            labels={labels}
            datasets={[
              { label: "Observed", data, color, ...(graphId.startsWith("cors-online") ? { spanGaps: false as const, tension: 0 } : {}) },
              ...(showEkf
                ? [{
                    label: "EKF Predicted",
                    data: ekf.data,
                    color: ekfColor ?? "#ffffff",
                    dashed: true,
                    spanGaps: false,
                    meta: ekf.meta,
                  }]
                : []),
            ]}
            yLabel={yLabel}
            height={220}
            threshold={threshold}
            thresholds={thresholds}
            xValues={epochs}
            epochMs={epochs}
            xMin={domain.min}
            xMax={domain.max}
            xStepSize={ONE_H_MS}
            xMajorStepMs={hourMarks ? ONE_H_MS : SIX_H_MS}
            formatXTick={(ms) => formatUtcAxisTick(ms, { majorHours: hourMarks ? 1 : 6 })}
            xLabel="UTC"
            syncHoverMs={syncHoverMs}
            onSyncHoverMs={onSyncHoverMs}
            yMin={yMin}
            yMax={yMax}
            {...speedScale}
          />
          <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginTop: "0.5rem" }}>
            {source} · {plot.length} points{showEkf ? " · EKF overlay" : ""} · synced UTC axis.
            {showLowCadenceContext && " F10.7 is sampled less frequently, so the chart includes up to 72 hours of earlier observations."}
          </div>
          <div style={{ fontSize: "0.72rem", color: "var(--accent)", marginTop: "0.45rem", fontWeight: 700 }}>
            {explainOpen ? "Hide explanation" : "What does this graph mean?"}
          </div>
          {explainOpen && (
            <ChartAnalysisBox
              key={`${graphId}:${plot.length}:${plot[0]?.t ?? ""}:${plot.at(-1)?.t ?? ""}:${analysis.lead.slice(0, 40)}`}
              block={analysis}
              title="What does this graph mean?"
              afterLeadTitle="Scientific interpretation · Zimbabwe impact"
            />
          )}
        </>
      ) : (
        <div className="banner banner-warn">{emptyMsg ?? "Live data unavailable."}</div>
      )}
    </div>
  );
}

function applyStationsSnapshot(
  stations: Parameters<typeof countSpiderLiveStationStatuses>[0],
  setLiveStationCounts: (c: LiveStationCounts | null) => void,
) {
  const counts = countSpiderLiveStationStatuses(stations);
  if (counts && counts.online + counts.offline > 0) setLiveStationCounts(counts);
}

function DataTable({ headers, rows, emptyMsg }: { headers: string[]; rows: string[][]; emptyMsg?: string }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
        <thead>
          <tr style={{ borderBottom: "1px solid var(--border)" }}>
            {headers.map((h) => (
              <th key={h} style={{ padding: "0.4rem 0.6rem", textAlign: "left", color: "var(--text-muted)", fontWeight: 700, fontSize: "0.85rem", textTransform: "uppercase", letterSpacing: "0.05em" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length > 0 ? rows.map((row, i) => (
            <tr key={i} style={{ borderBottom: "1px solid #1a2a3a" }}>
              {row.map((cell, j) => (
                <td key={j} style={{ padding: "0.35rem 0.6rem", verticalAlign: "top" }}>{cell}</td>
              ))}
            </tr>
          )) : (
            <tr>
              <td colSpan={headers.length} style={{ padding: "0.8rem 0.6rem", color: "var(--text-muted)", fontStyle: "italic" }}>
                {emptyMsg ?? "No data."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function solarEventFeedLabel(source: string | undefined): string {
  switch (source) {
    case "noaa_swpc":
      return "NOAA SWPC";
    case "nasa_donki":
      return "NASA DONKI";
    case "mixed":
      return "NASA DONKI + NOAA SWPC";
    default:
      return "Solar event feed";
  }
}

// ── Main page ─────────────────────────────────────────────────────────────────
type SpaceWeatherClientProps = {
  initialSw?: SpaceWeatherCurrent | null;
  initialSa?: SolarActivityFull | null;
};

export default function SpaceWeatherClient({
  initialSw = null,
  initialSa = null,
}: SpaceWeatherClientProps) {
  const [sw, setSw] = useState<SpaceWeatherCurrent | null>(initialSw);
  const [sa, setSa] = useState<SolarActivityFull | null>(initialSa);
  const [saError, setSaError] = useState<string | null>(null);
  const [saLoading, setSaLoading] = useState(!initialSa);
  const [tl, setTl]         = useState<SpaceWeatherTimelines | null>(() =>
    initialSw ? snapshotTimelines(initialSw) : null,
  );
  const [ekf, setEkf]       = useState<EkfStatus | null>(null);
  const [imfPoints, setImfPoints] = useState<TimelinePoint[] | null>(null);
  // Always start at 0 so SSR HTML matches the first client paint; URL ?tab= is applied in useEffect.
  const [tab, setTab] = useState(0);
  const observatory = useObservatorySnapshot();
  const [xrayRange, setXrayRange] = useState<"6H" | "1D" | "3D" | "7D" | "30D">("1D");
  const { audience, setAudience, isEngineer, isPublic } = useSpaceWeatherAudience();

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = (params.get("tab") || "").toLowerCase();
      if (raw === "news") {
        setTab(4);
        return;
      }
      if (raw === "analysis" || raw === "4") {
        setTab(3);
        return;
      }
      // Zimbabwe is tab index 2, after Solar Activity.
      // Accept legacy ?tab=3 bookmarks that previously pointed here.
      if (raw === "2" || raw === "3" || raw === "zimbabwe" || raw === "ionosphere" || raw === "iono" || raw === "local") {
        setTab(2);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const [refreshing, setRefreshing] = useState(false);
  // Seed from boot snapshot times (identical on server + first client paint).
  // Never use Date.now() here — that flips LIVE/DELAYED badges and breaks hydration.
  // Real wall-clock updates start in the mount effect below.
  const [now, setNow] = useState(() => {
    const candidates = [initialSw?.updated_utc, initialSa?.updated]
      .map((t) => (t ? Date.parse(/Z|[+-]\d{2}:?\d{2}$/i.test(t) ? t : `${t}Z`) : NaN))
      .filter((n) => Number.isFinite(n) && n > 0);
    return candidates.length ? Math.max(...candidates) : 0;
  });
  const [lastFetched, setLastFetched] = useState<string | null>(
    () => initialSw?.updated_utc ?? null,
  );
  const [feedStatus, setFeedStatus] = useState<FeedStatus>(() =>
    initialSw ? "stale" : "pending",
  );
  const [liveStationCounts, setLiveStationCounts] = useState<LiveStationCounts | null>(null);
  const [liveMeanVtec, setLiveMeanVtec] = useState<number | null>(null);
  const [selectedSolarInfo, setSelectedSolarInfo] = useState<SolarInfoKey>("summary");
  const [conditionNoteOpen, setConditionNoteOpen] = useState(true);
  const conditionNoteRef = useRef<HTMLDivElement | null>(null);
  const [timelineDay, setTimelineDay] = useState("");
  const [selectedGraph, setSelectedGraph] = useState<string | null>(null);
  const [timelineSyncMs, setTimelineSyncMs] = useState<number | null>(null);
  const toggleGraph = (graphId: string) => setSelectedGraph((current) => current === graphId ? null : graphId);

  useEffect(() => {
    let node: HTMLElement | null = conditionNoteRef.current?.parentElement ?? document.body;
    let scroller: HTMLElement | null = null;
    while (node) {
      const style = getComputedStyle(node);
      if ((style.overflowY === "auto" || style.overflowY === "scroll") && node.scrollHeight > node.clientHeight + 8) {
        scroller = node;
        break;
      }
      node = node.parentElement;
    }
    const target: HTMLElement | Window = scroller ?? window;
    const read = () => (scroller ? scroller.scrollTop : window.scrollY);
    let last = read();
    const onScroll = () => {
      const y = read();
      if (y > last + 16) setConditionNoteOpen(false);
      else if (y <= 12) setConditionNoteOpen(true);
      last = y;
    };
    target.addEventListener("scroll", onScroll, { passive: true });
    return () => target.removeEventListener("scroll", onScroll);
  }, []);

  // Seed stores during render so later effects never see an empty peek and
  // flash Connecting/Updating over SSR-painted cards.
  if (typeof window !== "undefined") {
    if (initialSw && !peekSpaceWeather()) publishSpaceWeather(initialSw);
    if (initialSa && !peekSolarActivity()) publishSolarActivity(initialSa);
  }

  useEffect(() => {
    if (initialSw) publishSpaceWeather(initialSw);
    if (initialSa) publishSolarActivity(initialSa);

    const cached = absorbInlineBootPayload() ?? peekSpaceWeather() ?? initialSw;
    if (cached) {
      setSw(cached);
      setTl((prev) => prev ?? snapshotTimelines(cached));
      setFeedStatus((prev) => (prev === "pending" ? "stale" : prev));
    }
    const cachedSa = absorbInlineSolarBootPayload() ?? peekSolarActivity() ?? initialSa;
    if (cachedSa) {
      setSa(cachedSa);
      setSaLoading(false);
    }
    const cachedStations = peekStations();
    if (cachedStations.length) {
      applyStationsSnapshot(cachedStations, setLiveStationCounts);
    }
    // Layout boot may finish after first paint — pull into React state.
    const bootPoll = window.setInterval(() => {
      const swBoot = absorbInlineBootPayload();
      if (swBoot) {
        setSw(swBoot);
        setTl((prev) => prev ?? snapshotTimelines(swBoot));
        setFeedStatus((prev) => (prev === "pending" ? "stale" : prev));
      }
      const saBoot = absorbInlineSolarBootPayload();
      if (saBoot) {
        setSa(saBoot);
        setSaLoading(false);
      }
      if (peekSpaceWeather() && peekSolarActivity()) {
        window.clearInterval(bootPoll);
      }
    }, 150);
    const bootStop = window.setTimeout(() => window.clearInterval(bootPoll), 6_000);
    return () => {
      window.clearInterval(bootPoll);
      window.clearTimeout(bootStop);
    };
  }, [initialSw, initialSa]);

  useEffect(() => subscribeSpaceWeather((next) => {
    setSw(next);
    setTl((prev) => prev ?? snapshotTimelines(next));
    setFeedStatus("ok");
    setLastFetched(new Date().toISOString());
  }), []);

  useEffect(() => subscribeSolarActivity((next) => {
    setSa(next);
    setSaLoading(false);
    setSaError(next?.error ?? null);
  }), []);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, []);

  const fetchAll = useCallback((background = false) => {
    if (background && !isDocumentVisible()) return;

    const profile = getLoadProfile();
    // Keep SSR/boot values on screen — never flip to Connecting/Updating while a
    // snapshot is already painted (peek OR React state from initialSw/initialSa).
    const alreadyHaveSw = Boolean(peekSpaceWeather());
    const alreadyHaveSa = Boolean(peekSolarActivity());
    if (!background && !alreadyHaveSw) {
      setFeedStatus((prev) => (prev === "ok" || prev === "stale" ? prev : "pending"));
    }

    // Phase 1 — refresh current indices. When SSR/boot already painted cards,
    // defer the duplicate hit on every device so first paint stays free.
    const refreshCurrent = () => {
      getSpaceWeather(false)
        .then((s) => {
          const merged = peekSpaceWeather() ?? s;
          setSw(merged);
          setTl((prev) => prev ?? snapshotTimelines(merged));
          setFeedStatus("ok");
          setLastFetched(new Date().toISOString());
        })
        .catch(() => {
          const cached = peekSpaceWeather();
          if (cached) {
            setSw(cached);
            setTl((prev) => prev ?? snapshotTimelines(cached));
            setFeedStatus("stale");
          } else {
            setFeedStatus((prev) => (prev === "stale" || prev === "ok" ? "stale" : "down"));
          }
        });
    };
    if (!background && alreadyHaveSw) {
      scheduleSecondary(refreshCurrent, profile);
    } else {
      refreshCurrent();
    }

    // Do not force saLoading=true when SSR/boot already supplied solar cards.
    if (!background && !alreadyHaveSa) {
      setSaLoading((prev) => prev || true);
    }
    const refreshSolar = () => {
      getSolarActivity(false, false)
        .then((payload) => {
          setSa(payload);
          setSaError(payload?.error ?? null);
        })
        .catch((error: unknown) => {
          setSaError(error instanceof Error ? error.message : "Solar monitor API unreachable");
        })
        .finally(() => setSaLoading(false));
    };
    if (!background && alreadyHaveSa) {
      scheduleSecondary(refreshSolar, profile);
    } else {
      refreshSolar();
    }

    // Warm heliospheric cache immediately (deduped); stacks read from store.
    // First paint: skip — Live Metric / Solar tabs warm on demand.
    if (!profile.deferSecondaryApis) {
      void getHeliosphericMonitor(false, false).catch(() => null);
    }

    // Phase 2 — charts / stations / EKF after paint.
    const runSecondary = () => {
      if (!profile.deferSecondaryApis) {
        getTimelines(profile.timelineMaxPoints)
          .then(setTl)
          .catch(() => null);
      }
      if (!profile.deferSecondaryApis) {
        getEkfStatus()
          .then(setEkf)
          .catch(() => null);
      }
    };

    const runStations = () => {
      getStations(false)
        .then((stations) => applyStationsSnapshot(stations, setLiveStationCounts))
        .catch(() => null);
    };

    if (background) {
      runSecondary();
      runStations();
      return;
    }

    scheduleSecondary(runSecondary, profile);
    // Station catalog is heavy JSON — wait longer on phones so metric cards win.
    window.setTimeout(runStations, profile.stationsDeferMs);
  }, []);

  useEffect(() => {
    const profile = getLoadProfile();
    void bootSpaceWeather().then((boot) => {
      if (!boot) return;
      setSw(boot);
      setTl((prev) => prev ?? snapshotTimelines(boot));
      setFeedStatus("ok");
      setLastFetched(new Date().toISOString());
    });
    void bootSolarActivity().then((boot) => {
      if (!boot) return;
      setSa(boot);
      setSaLoading(false);
    });
    fetchAll(false);
    const id = window.setInterval(() => fetchAll(true), profile.pollIntervalMs);
    const onVisibility = () => {
      if (isDocumentVisible()) fetchAll(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    const watchdogMs = profile.tv ? 3_500 : 7_000;
    const watchdog = window.setTimeout(() => {
      setFeedStatus((prev) => {
        if (prev !== "pending") return prev;
        return peekSpaceWeather() ? "stale" : "down";
      });
      setSaLoading(false);
    }, watchdogMs);
    const bootStillRunning = () => Boolean(window.__ZGIIS_SW_BOOT_PROMISE);
    const retry1 = window.setTimeout(() => {
      if (!peekSpaceWeather() && !bootStillRunning()) fetchAll(false);
    }, 2_500);
    const retry2 = window.setTimeout(() => {
      if (!peekSpaceWeather() && !bootStillRunning()) fetchAll(false);
    }, 5_500);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(watchdog);
      window.clearTimeout(retry1);
      window.clearTimeout(retry2);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [fetchAll]);

  useEffect(() => subscribeStations((next) => {
    if (next.length) applyStationsSnapshot(next, setLiveStationCounts);
  }), []);

  useEffect(() => {
    let cancelled = false;
    const applyCount = (online: number, total: number) => {
      if (cancelled || online <= 0 || total <= 0) return;
      // Never replace a healthier Spider/map count with a smaller TEC-only tally.
      setLiveStationCounts((prev) => {
        if (prev && prev.online > online) return prev;
        return {
          online,
          offline: Math.max(0, total - online),
          unavailable: 0,
          total,
        };
      });
    };
    const loadConnected = async () => {
      for (let attempt = 0; attempt < 4 && !cancelled; attempt += 1) {
        try {
          const row = await getCorsConnected();
          if (cancelled) return;
          if (row) {
            // Keep live station TEC separate from the bulletin-hour average.
            const mean = row.mean_vtec;
            setLiveMeanVtec(mean != null && Number.isFinite(mean) && mean > 0 ? mean : null);
            if (row.online > 0) {
              applyCount(row.online, row.total);
              return;
            }
          }
        } catch {
          /* The first paint often races the API. Try again before leaving the cards blank. */
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1500));
      }
    };
    void loadConnected();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadConnected();
    }, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const freshnessMsg = useFeedFreshness("space-weather", feedStatus);
  // Never claim “figures show N/A” while we already have live/cached values on screen.
  const showUnavailableBanner = Boolean(freshnessMsg) && !sw;
  const [loadProfile, setLoadProfile] = useState<LoadProfile>(getInitialLoadProfile);
  useEffect(() => {
    const apply = () => setLoadProfile(getLoadProfile());
    apply();
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 768px)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  // Heavy Zimbabwe labs: phones keep the explicit load button; desktop enables
  // after idle so the first Zimbabwe paint is not blocked by research charts.
  const [mobileHeavyLabs, setMobileHeavyLabs] = useState(false);
  useEffect(() => {
    if (getLoadProfile().lightPayload) return;
    return afterNextPaint(() => setMobileHeavyLabs(true), 1800);
  }, []);

  useEffect(() => {
    const points = imfSeriesPoints(peekHeliosphericMonitor()?.imf);
    if (points.length) setImfPoints(points);
  }, []);

  // Public mode: leave engineer-only tabs (Solar / Analysis).
  useEffect(() => {
    if (!isPublic) return;
    if (tab === 1 || tab === 3) setTab(0);
  }, [isPublic, tab]);

  // EKF status for the unified alert stack — light, independent of chart tabs.
  useEffect(() => {
    return scheduleSecondary(() => {
      getEkfStatus().then(setEkf).catch(() => null);
    }, loadProfile);
  }, [loadProfile]);

  // Warm chart APIs only for the active chart tab after paint.
  useEffect(() => {
    if (!loadProfile.deferSecondaryApis) return;
    if (tab !== 0 && tab !== 1 && tab !== 2) return;
    return scheduleSecondary(() => {
      if (tab === 0 || tab === 1) {
        void getHeliosphericMonitor(false, false)
          .then((data) => {
            const points = imfSeriesPoints(data?.imf);
            if (points.length) setImfPoints(points);
          })
          .catch(() => null);
      }
      if (tab === 0 || tab === 2) {
        getTimelines(loadProfile.timelineMaxPoints).then(setTl).catch(() => null);
      }
    }, loadProfile);
  }, [tab, loadProfile]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try { await refreshSpaceWeather(); } catch { /* ignore */ }
    fetchAll();
    setRefreshing(false);
  };

  // ── Derived values ────────────────────────────────────────────────────────
  const kp    = sw?.kp ?? null;
  const f107  = sw?.f107 ?? null;
  const s4    = sw?.s4 ?? null;
  const risk  = sw?.gnss_risk ?? null;
  const currentTimestamp = sw?.updated_utc ?? null;

  const f107Points = withCurrentFallback(safePoints(tl?.f107), currentPoint(f107, currentTimestamp));
  const streamCount = liveStationCounts
    ? connectedStreamCount(liveStationCounts)
    : sw?.stations_online ?? null;
  const currentStationPoints = currentPoint(streamCount, lastFetched ?? currentTimestamp);
  const stationsOnlinePoints = zingsaOnlineCountPoints([
    ...safePoints(tl?.stations_online).filter((point) => point.t !== currentStationPoints[0]?.t),
    ...currentStationPoints,
  ], streamCount);

  const timelineAnalyses = useMemo(() => {
    const mxFlares = (sa?.xray_timeline ?? [])
      .map((point) => {
        const time = Date.parse(point.t);
        const flux = point.long;
        return Number.isFinite(time) && flux != null && Number.isFinite(flux) && flux >= 1e-5
          ? { time, flux }
          : null;
      })
      .filter((row): row is { time: number; flux: number } => row != null)
      .slice(-8);
    const cross = {
      flares: mxFlares,
      windPeakKms: sa?.solar_wind?.speed ?? sw?.plasma_speed ?? null,
      windLatestKms: sa?.solar_wind?.speed ?? sw?.plasma_speed ?? null,
      bzMinNtt: sa?.solar_wind?.bz ?? null,
      bzLatestNtt: sa?.solar_wind?.bz ?? null,
      peakKp: kp,
      s4Peak: s4,
      f107LatestSfu: f107,
    };
    return {
      f107: analyzeF107Timeline(f107Points, cross),
      stations: analyzeStationsOnlineTimeline(stationsOnlinePoints),
    };
  }, [f107Points, stationsOnlinePoints, sa, sw?.plasma_speed, kp, s4, f107]);

  /** Shared UTC span for secondary Live Metric cards (driver/local stack has its own sync). */
  const liveMetricTimeDomain = useMemo(() => {
    const lists = [f107Points, stationsOnlinePoints]
      .map((pts) => chronologicalPoints(pts).map((p) => p.ms))
      .filter((epochs) => epochs.length > 0);
    return sharedTimeDomain(lists);
  }, [f107Points, stationsOnlinePoints]);

  const liveMetricSync = {
    syncHoverMs: timelineSyncMs,
    onSyncHoverMs: setTimelineSyncMs,
    timeDomain: liveMetricTimeDomain,
  };

  const snapshotStatus = monitoringFreshness(sw?.updated_utc, now, Boolean(sw), feedStatus === "down");
  const solarStatus = monitoringFreshness(
    sa?.updated,
    now,
    Boolean(sa && sa.mode !== "unavailable"),
    Boolean(saError) || sa?.mode === "unavailable",
  );
  const overallStatus = snapshotStatus === "LIVE" && solarStatus === "LIVE" ? "LIVE"
    : snapshotStatus === "UNAVAILABLE" && solarStatus === "UNAVAILABLE" ? "UNAVAILABLE" : "DELAYED";
  const hasSolarPayload = Boolean(sa && (sa.xray_series?.length || sa.flare_class || sa.solar_wind));
  const solarFeedLive = solarStatus === "LIVE" || (hasSolarPayload && !saError && sa?.mode !== "unavailable");
  const solarFeedLabel = saLoading && !sa
    ? "Loading solar data…"
    : solarFeedLive
      ? "Live Data"
      : sa?.mode === "stale"
        ? "Cached — live refresh failed"
        : sa?.mode === "partial"
          ? "Partial feeds"
      : saError
        ? "Connection issue"
        : hasSolarPayload
          ? "Partial feeds"
          : "Feed unavailable";
  const flareClassRaw = sa?.flare_class?.trim();
  const flareClass = saLoading && !sa
    ? "Loading…"
    : !flareClassRaw || flareClassRaw.toUpperCase() === "N/A"
      ? "Unavailable"
      : flareClassRaw;
  const actLabel     = sa?.activity_label ?? "Unavailable";
  const alerts       = Array.isArray(sa?.alerts) ? sa.alerts : [];
  const donkiFlares  = Array.isArray(sa?.donki_flares) ? sa.donki_flares : [];
  const donkiCmes    = Array.isArray(sa?.donki_cmes) ? sa.donki_cmes : [];
  const donkiStorms  = Array.isArray(sa?.donki_storms) ? sa.donki_storms : [];
  const alertCount   = alerts.length;
  const donkiLive = sa?.donki_status === "live";
  const eventFeedSource = sa?.event_feed_source;
  const eventFeedName = solarEventFeedLabel(eventFeedSource);
  const eventFeedUnavailableMsg =
    sa?.donki_note || saError || `${eventFeedName} unavailable. Retrying automatically.`;

  const conditionLabel   = kp === null ? "Geomagnetic data unavailable" : kp >= 5 ? "Storm Active" : kp !== null && kp >= 3 ? "Disturbed" : "Quiet";
  const conditionVariant = kp !== null && kp >= 5 ? "alert" : kp !== null && kp >= 3 ? "warn" : "info";

  // ── X-Ray series for charts (timed W/m² timeline; NOAA-style log card) ────
  const xrayTimeline = sa?.xray_timeline ?? [];
  const xrayAnalysis = useMemo<ChartAnalysisBlock>(() => {
    const samples = xrayTimeline
      .map((point) => {
        const time = Date.parse(point.t);
        const flux = point.long;
        return Number.isFinite(time) && flux != null && Number.isFinite(flux) && flux > 0
          ? { time, flux }
          : null;
      })
      .filter((row): row is { time: number; flux: number } => row != null);
    if (!samples.length) {
      return analyzeGoesXrayExplanation({ flareClass });
    }
    const longVals = samples.map((row) => row.flux);
    const peak = Math.max(...longVals);
    const latest = longVals[longVals.length - 1];
    const peaks: { time: number; flux: number }[] = [];
    if (samples.length >= 3) {
      for (let index = 1; index < samples.length - 1; index += 1) {
        const prev = samples[index - 1]!;
        const curr = samples[index]!;
        const next = samples[index + 1]!;
        if (curr.flux < 1e-5) continue;
        if (curr.flux < prev.flux || curr.flux < next.flux) continue;
        const nearby = samples.filter(
          (sample) => Math.abs(sample.time - curr.time) <= 2 * 60 * 60 * 1000,
        );
        const localPeak = nearby.reduce(
          (best, sample) => (sample.flux > best.flux ? sample : best),
          curr,
        );
        if (peaks.some((existing) => Math.abs(existing.time - localPeak.time) < 3 * 60 * 60 * 1000)) {
          continue;
        }
        peaks.push(localPeak);
      }
      peaks.sort((a, b) => a.time - b.time);
    }
    return analyzeGoesXrayExplanation({
      flareClass,
      sampleCount: longVals.length,
      latest,
      peak,
      peaks,
      epochs: samples.map((row) => row.time),
      longBand: longVals,
    });
  }, [xrayTimeline, flareClass]);
  const xrayExplanationOpen = selectedGraph === "xray";

  // ── GNSS Impact ───────────────────────────────────────────────────────────
  const impact = getGnssImpact(kp, s4, flareClass);

  // ── Solar Cycle 25 ────────────────────────────────────────────────────────
  const sc25Progress = getSC25Progress(
    now > 0 ? now : Date.parse(sw?.updated_utc ?? "") || 0,
  );

  // ── Pre-processed table rows ──────────────────────────────────────────────
  const activeRegionRows = (Array.isArray(sa?.active_regions) ? sa.active_regions : []).map((r) => [
    String(r.id ?? "—"), String(r.cls ?? "—"), String(r.mag ?? "—"), String(r.spots ?? "0"),
  ]);
  const cmeTableRows = (Array.isArray(sa?.cme_rows) ? sa.cme_rows : []).map((r) => [
    String(r.date ?? "—"), String(r.speed ?? "—"), String(r.width ?? "—"),
    String(r.halo ?? "—"), String(r.impact ?? "—"),
  ]);
  const radioBurstRows = (Array.isArray(sa?.radio_burst_rows) ? sa.radio_burst_rows : []).map((r) => [
    String(r.time ?? "—"), String(r.type ?? "—"), String(r.freq ?? "—"),
    String(r.intensity ?? "—"), String(r.loc ?? "—"),
  ]);

  const dateRange = sa?.donki_date_start && sa?.donki_date_end
    ? `${sa.donki_date_start} – ${sa.donki_date_end}`
    : "";

  // ── Alert text ────────────────────────────────────────────────────────────
  const latestAlert = alerts[0] as Record<string, unknown> | undefined;
  const alertMsg =
    displayText(latestAlert?.message) ??
    displayText(latestAlert?.product_id) ??
    null;
  const fluxLabel = displayFlux(sa?.flux);
  const solarInfo: Record<SolarInfoKey, SolarInfo> = {
    summary: {
      title: "Solar Activity",
      summary: `Current solar activity level: ${actLabel}. Current flare class: ${flareClass}. SWPC bulletins: ${sa?.feed_status?.swpc_alerts?.reachable ? alertCount : "unavailable"}.`,
      detail: [
        `Earth-facing level is "${actLabel}", GOES class ${flareClass}${alertCount > 0 ? `, ${alertCount} SWPC bulletin(s)` : ""}.`,
        "Separate the instantaneous GOES class from the maximum in a stated observation window. Use coronagraph/model guidance for CME trajectory and arrival, and observed indices for geospace conditions. A catalogue count is not an activity classification or local-impact assessment.",
        "Against Solar Cycle 25, 2020 was the quiet minimum, 2024 the X-flare and G5 maximum (10–11 May), and M-class flares with G1–G2 intervals are still ordinary through October 2026. For Zimbabwe, confirm TEC and scintillation on the CORS network.",
      ].join(" "),
    },
    flare: {
      title: "Solar Flare - GOES X-Ray",
      summary: `Current flare class: ${flareClass}${fluxLabel ? `, flux ${fluxLabel}` : ""}.`,
      detail: [
        FLARE_BEAT,
        "Each letter step is about ten times the peak X-ray flux of the one before it. The number after the letter is the multiplier inside that class, so B4.3 sits part-way through the B range and is still background.",
        interpretFlareClass(flareClass),
      ].filter(Boolean).join(" "),
    },
    xray: {
      title: "GOES X-Ray Flux",
      summary: xrayTimeline.length > 0
        ? `${xrayTimeline.length} timed GOES X-ray samples are loaded (long + short bands).`
        : "X-ray flux data is unavailable.",
      detail: `${FLARE_BEAT} The NOAA-style chart plots 0.1–0.8 nm (long) and 0.05–0.4 nm (short) flux on a log scale with A–X class bands. Hover a point for UTC time, flux in W/m², and flare class.`,
    },
    wind: {
      title: "Solar Wind",
      summary: `Speed: ${sa?.solar_wind?.speed != null ? `${sa.solar_wind.speed.toFixed(0)} km/s` : "feed unavailable"}; IMF Bz: ${sa?.solar_wind?.bz != null ? `${sa.solar_wind.bz.toFixed(1)} nT` : "feed unavailable"}.`,
      detail: [
        WIND_BEAT,
        ZIMBABWE_TRANSLATION,
        sa?.solar_wind?.speed != null && sa?.solar_wind?.bz != null
          ? `Right now: ${sa.solar_wind.speed.toFixed(0)} km/s (${sa.solar_wind.speed >= 500 ? "fast stream" : "quiet to moderate stream"}), Bz ${sa.solar_wind.bz.toFixed(1)} nT (${sa.solar_wind.bz < 0 ? "southward" : "northward or near zero"}).`
          : null,
      ].filter(Boolean).join(" "),
    },
    alerts: {
      title: "NOAA Alerts / Watches / Warnings",
      summary: alertMsg ? `Latest alert: ${alertMsg.length > 120 ? `${alertMsg.slice(0, 120)}...` : alertMsg}` : sa?.feed_status?.swpc_alerts?.reachable ? "No bulletins returned by NOAA." : "NOAA alert status unavailable.",
      detail: "SWPC bulletins use three separate scales, each from 1 to 5: R for the flare radio blackout, S for the proton radiation storm, and G for the geomagnetic storm. Keep them in different sentences. An electron-flux bulletin is a radiation-belt note, not a confirmed G-scale storm. G levels describe global geomagnetic activity and possible system effects; Zimbabwe impacts require local evidence.",
    },
    flareEvents: {
      title: "Solar Flares",
      summary: `${donkiFlares.length} flare event(s) in the selected 7-day window.`,
      detail: `DONKI flare count for the past 7 days. Each flare needs a class and UTC peak; any associated CME needs its own trajectory analysis. ${donkiFlares.length === 0 ? "Zero means no cataloged flares in this window." : "A higher count is a more active disk, not yet a storm at Earth."}`,
    },
    cme: {
      title: "Coronal Mass Ejections",
      summary: `${donkiCmes.length} CME event(s) in the selected 7-day window.`,
      detail: `Sort each CME as Earth-directed, a glancing edge, or directed away from the limb or the farside. Earth-directed plasma can arrive in 1–3 days and, if Bz turns south, can raise Kp. ${donkiCmes.length === 0 ? "Zero means no cataloged eruption in this window." : "A count alone does not say the cloud is geoeffective."}`,
    },
    storms: {
      title: "Geomagnetic Storms",
      summary: `${donkiStorms.length} geomagnetic storm event(s) in the selected 7-day window.`,
      detail: `These are Earth-side storms. Write Kp, Dst and the sign of Bz, then look at Zimbabwe TEC and S4. ${donkiStorms.length === 0 ? "Zero means no cataloged geomagnetic storm in this window." : "A G1 or G2 interval is ordinary in the active years of this cycle and is not, by itself, a positioning failure over Zimbabwe."} ${ZIMBABWE_TRANSLATION}`,
    },
    impact: {
      title: "Estimated operational context (provisional)",
      summary: `GNSS/CORS: ${impact.rtk}; HF radio: ${impact.hf}.`,
      detail: "Space-weather indicators provide context for monitoring. RTK accuracy, PPP convergence, satellite operations and power-grid effects require local measurements. These estimates do not establish an outage or confirm normal service.",
    },
  };
  const selectedInfo = solarInfo[selectedSolarInfo];

  const solarCardClickProps = (key: SolarInfoKey, style: CSSProperties = {}) => ({
    role: "button",
    tabIndex: 0,
    onClick: () => {
      setSelectedSolarInfo(key);
      setConditionNoteOpen(true);
    },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setSelectedSolarInfo(key);
        setConditionNoteOpen(true);
      }
    },
    style: {
      cursor: "pointer",
      outline: selectedSolarInfo === key ? "2px solid var(--accent)" : "none",
      outlineOffset: "2px",
      ...style,
    },
  });

  return (
    <div className="page-stack space-weather-page">

      {/* ── Title ── */}
      <div className="dashboard-header" suppressHydrationWarning>
        <div className="dashboard-header-copy" suppressHydrationWarning>
          <h1 className="page-title" suppressHydrationWarning>
            <span className="sw-page-title-mark" aria-hidden suppressHydrationWarning>
              <SpaceWeatherTitleIcon />
            </span>
            <span className="sw-page-title-text" suppressHydrationWarning>Space Weather Monitoring</span>
          </h1>
          <p className="page-subtitle" suppressHydrationWarning>Real-time monitoring of solar, geomagnetic, ionospheric, and Zimbabwe CORS network conditions.</p>
        </div>
        <div className="dashboard-header-aside" suppressHydrationWarning>
          <div className="page-header-clocks" aria-label="Live clocks" suppressHydrationWarning>
            <DashboardHeaderClocks />
          </div>
          <button
            className="btn dashboard-refresh-btn"
            onClick={handleRefresh}
            disabled={refreshing}
            suppressHydrationWarning
          >
            {refreshing ? "Refreshing…" : "⟳ Refresh"}
          </button>
        </div>
      </div>

      <SpaceWeatherStatusStrip
        sw={sw}
        solar={sa}
        liveStationCounts={liveStationCounts}
        now={now}
        audience={audience}
        onAudienceChange={setAudience}
        onJumpTab={setTab}
      />

      <div className="sw-monitor-status" role="status">
        <span
          className={`sw-feed-state sw-feed-state-${!sw && !sa ? "unavailable" : overallStatus.toLowerCase()}`}
          suppressHydrationWarning
        >
          {feedStatus === "pending" && !sw && !sa
            ? "Connecting"
            : overallStatus === "LIVE"
              ? "Feeds current"
              : overallStatus === "DELAYED"
                ? "Partial feeds"
                : "Feeds unavailable"}
        </span>
        <span suppressHydrationWarning>
          Indices: {!sw ? "unavailable" : snapshotStatus === "DELAYED" ? "partial" : snapshotStatus.toLowerCase()}
          {" · "}
          Solar: {!sa ? "unavailable" : solarStatus === "DELAYED" ? "partial" : solarStatus.toLowerCase()}
        </span>
        <span suppressHydrationWarning>Snapshot: {!sw?.updated_utc ? "Time unavailable" : observationTime(sw.updated_utc)}</span>
        {lastFetched && <span>Last successful fetch: {observationTime(lastFetched)}</span>}
      </div>
      <p className="sw-supporting-text">Background checks pause while this tab is hidden and run less often on mobile or slow networks. Snapshot time is separate from each source’s observation time; check the timestamp on each reading.</p>
      {freshnessMsg && <div className="banner banner-warn">{freshnessMsg}</div>}
      {feedStatus === "down" && !sw && (
        <div className="banner banner-alert" role="alert">
          Live API is not reachable through <code>/backend</code>. Start FastAPI on port 8000
          (or wait for it to recover), then click Refresh.
          <div style={{ marginTop: "0.5rem" }}>
            <button type="button" className="btn" onClick={() => fetchAll(false)}>
              Retry connection
            </button>
          </div>
        </div>
      )}
      <SpaceWeatherAlertStack
        sw={sw}
        ekf={ekf}
        liveStationCounts={liveStationCounts}
        now={now}
        onJumpTab={setTab}
      />

      <ClickableMetricGrid
        sw={sw}
        updatedUtc={sw?.updated_utc}
        liveStationCounts={liveStationCounts}
        liveMeanVtec={liveMeanVtec}
        observatory={observatory.data}
        observatoryVtec={observatory.context?.zimbabwe_vtec ?? observatory.data?.zimbabwe_vtec}
        solar={sa}
        solarLoading={Boolean(saLoading && !sa)}
        now={now}
        refreshFailed={feedStatus === "down"}
        solarRefreshFailed={Boolean(saError)}
        loading={feedStatus === "pending" && !sw}
        corsPoints={stationsOnlinePoints}
        corsEkfPoints={ekf?.series.stations_online?.points}
        windPoints={tl?.solar_wind}
        imfPoints={imfPoints}
        dstPoints={tl?.dst}
        kpPoints={tl?.kp}
        gnssPoints={tl?.gnss_risk}
        audience={audience}
      />

      {/* ── Condition banner ── */}
      {conditionNoteOpen && <div ref={conditionNoteRef} className={`banner banner-${conditionVariant}`}>
        <strong>{selectedInfo.title}: {selectedInfo.summary}</strong>
        <div style={{ marginTop: "0.35rem", fontSize: "0.85rem", lineHeight: 1.45 }}>
          {selectedInfo.detail}
        </div>
        <div style={{ marginTop: "0.35rem", fontSize: "0.85rem", color: "var(--text-muted)" }}>
          Current condition: {conditionLabel}
        </div>
        {risk && risk !== "Low" && (
          <div style={{ marginTop: "0.25rem", fontSize: "0.85rem" }}>
            Estimated GNSS risk: {risk} (provisional). Local positioning impact has not been verified.
          </div>
        )}
        {!(liveStationCounts?.online || sw?.stations_online) && (
          <div style={{ marginTop: "0.25rem", fontSize: "0.85rem" }}>
            No live CORS connection count is available here. Check the station observations and network status before drawing conclusions about service availability.
          </div>
        )}
      </div>}

      {/* NOAA bulletins live on Alerts (/storm-watch); keep a short pointer here. */}
      <section className="card sw-noaa-shortcut" aria-label="NOAA alerts shortcut" suppressHydrationWarning>
        <SwSectionBanner
          icon="🔔"
          title="NOAA alerts, watches and warnings"
          meta={<Link href="/storm-watch/" prefetch={false} suppressHydrationWarning>Open Alerts →</Link>}
        />
        <p className="sw-supporting-text sw-hide-on-narrow" style={{ margin: "0.75rem 0 0" }}>
          Recent SWPC bulletins and feed status are listed on the Alerts page with storm watches.
        </p>
      </section>

      {/* Overview stacks only on Live Metric — never compete with Zimbabwe / Solar tabs. */}
      {tab === 0 && (
        <>
          <DeferredMount
            className="sw-deferred-block"
            minHeight={loadProfile.lightPayload ? 160 : 320}
            minDelayMs={loadProfile.tv ? Math.min(loadProfile.heavyMountDelayMs, 600) : loadProfile.heavyMountDelayMs}
            fallback={sectionFallback}
          >
            <CauseEffectTimelineStack variant="overview" />
          </DeferredMount>
          {isEngineer && (
            <DeferredMount
              className="sw-deferred-block"
              minHeight={loadProfile.lightPayload ? 72 : 120}
              rootMargin="40px 0px"
              minDelayMs={(loadProfile.tv ? Math.min(loadProfile.heavyMountDelayMs, 600) : loadProfile.heavyMountDelayMs) + 1200}
              fallback={sectionFallback}
            >
              <IndexScaleReference />
              <AdvancedScientificIndices sw={sw} solar={sa} />
            </DeferredMount>
          )}
        </>
      )}

      {/* ── Tabs ── */}
      <div className="tabs sw-space-tabs" role="tablist" aria-label="Space weather views" suppressHydrationWarning>
        {(
          [
            { i: 0, label: "Live Metric Timelines", public: true },
            { i: 1, label: "Solar Activity", public: false },
            { i: 2, label: "Zimbabwe Ionospheric Response", public: true },
            { i: 3, label: "Analysis", public: false },
            { i: 4, label: "Space Weather News", public: true },
          ] as const
        )
          .filter((t) => isEngineer || t.public)
          .map(({ i, label }) => (
            <button
              key={label}
              type="button"
              role="tab"
              aria-selected={tab === i}
              className={`tab${tab === i ? " active" : ""}`}
              suppressHydrationWarning
              onClick={() => {
                setTab(i);
                setSelectedGraph(null);
              }}
            >
              {label}
            </button>
          ))}
      </div>

      {tab === 4 && (
        <SpaceWeatherNews
          solar={sa}
          current={sw}
          liveMeanVtec={liveMeanVtec}
          observatory={observatory}
        />
      )}

      {/* ── Tab 0: Timelines ── */}
      {tab === 3 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <StormAnalysis
            solar={sa}
            xrayTimeline={xrayTimeline}
            flareEvents={sa?.donki_flares}
            fallbackXraySeries={sa?.xray_series}
            fallbackXrayUpdated={sa?.updated}
            xrayRange={xrayRange}
            onXrayRangeChange={setXrayRange}
          />
          {isEngineer ? (
            <>
              <EquatorialElectricFieldChart />
              <DeferredMount
                className="sw-deferred-block"
                minHeight={240}
                rootMargin="200px 0px"
                fallback={sectionFallback}
              >
                <SolarCycleFullRecordCharts />
              </DeferredMount>
              <div className="card">
                <div className="metric-label" style={{ marginBottom: "0.8rem" }}>Solar Cycle Progress</div>
                <div className="sw-double-grid sw-double-grid--center">
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem" }}>
                      <span style={{ color: "var(--text-muted)" }}>Solar Cycle</span>
                      <span style={{ fontWeight: 800 }}>25</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem" }}>
                      <span style={{ color: "var(--text-muted)" }}>Cycle Progress</span>
                      <span style={{ fontWeight: 800, color: "#f97316" }}>{sc25Progress}%</span>
                    </div>
                    <div style={{ height: "10px", background: "#1a2a3a", borderRadius: "5px", overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${sc25Progress}%`, background: "linear-gradient(90deg, #22c55e, #eab308, #f97316)", borderRadius: "5px", transition: "width 0.5s" }} />
                    </div>
                    <div style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>Estimated Peak: 2024–2026 (Cycle 25 maximum window)</div>
                  </div>
                  <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", lineHeight: 1.7 }}>
                    <div>Start: December 2019</div>
                    <div>Predicted end: ~2031</div>
                    <div style={{ marginTop: "0.4rem", fontStyle: "italic" }}>Reference cycle window; no synthetic observation values are displayed.</div>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="banner banner-info" role="status">
              Switch to <strong>Engineers</strong> in the status strip for equatorial electric field, solar-cycle records, and deeper analysis panels.
            </div>
          )}
        </div>
      )}
      {tab === 0 && (
        <ChartDateRangeContext.Provider value={{day:timelineDay,setDay:setTimelineDay}}>
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }} suppressHydrationWarning>
          <ChartDateRange />
          <p suppressHydrationWarning style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
            Chronological Sun→Earth→Zimbabwe order using the Solar Activity GOES X-ray and Heliospheric Monitor graphs, then local VTEC / CORS / GNSS
          </p>

          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.5rem 0.8rem", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "8px", fontSize: "0.85rem", fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase" }}>
            <span className={`dot ${solarFeedLive ? "dot-ok" : "dot-warn"}`} style={{ width: "7px", height: "7px" }} />
            <span>solar monitor-live data</span>
          </div>

          {/* Chart.js stays off the first download until this block nears the viewport. */}
            <>
              <DeferredMount
                className="sw-deferred-block"
                minHeight={420}
                minDelayMs={loadProfile.tv ? Math.min(loadProfile.heavyMountDelayMs, 600) : loadProfile.heavyMountDelayMs}
                fallback={sectionFallback}
              >
                <GoesSolarXrayCard
                  title="1 · GOES X-ray flux (NOAA SWPC)"
                  timeline={xrayTimeline}
                  fallbackSeries={sa?.xray_series}
                  fallbackUpdated={sa?.updated}
                  xrayRange={xrayRange}
                  onRangeChange={setXrayRange}
                  explanationOpen={xrayExplanationOpen}
                  onToggle={() => toggleGraph("xray")}
                  analysis={xrayAnalysis}
                />

                <TimelineCard
                  graphId="f107"
                  title="2 · Live NOAA F10.7 Solar Flux Timeline"
                  pts={f107Points}
                  color="#ffcc00"
                  yLabel="F10.7 (sfu)"
                  yMin={60}
                  yMax={220}
                  thresholds={SOLAR_FLUX_GUIDES}
                  source="NOAA SWPC F10.7 cm flux feed"
                  analysis={timelineAnalyses.f107}
                  expanded={selectedGraph === "f107"}
                  onToggle={toggleGraph}
                  ekfPoints={ekf?.series.f107?.points}
                  ekfColor="#fde68a"
                  emptyMsg="Live NOAA F10.7 feed unavailable."
                  {...liveMetricSync}
                />
              </DeferredMount>

              <DeferredMount
                className="sw-deferred-block"
                minHeight={280}
                rootMargin="80px 0px"
                minDelayMs={loadProfile.heavyMountDelayMs}
                fallback={sectionFallback}
              >
                <HeliosphericMonitorStack showWindBz />
              </DeferredMount>

              <DeferredMount
                className="sw-deferred-block"
                minHeight={320}
                rootMargin="60px 0px"
                minDelayMs={loadProfile.heavyMountDelayMs + 500}
                fallback={sectionFallback}
              >
                <CauseEffectTimelineStack
                  variant="local"
                  localStartNumber={4}
                  afterVtec={(sync) => (
                    <>
                      {stationsOnlinePoints.length > 0 ? (
                        <TimelineCard
                          graphId="cors-online"
                          title="5 · Live CORS Stations Online Timeline"
                          pts={stationsOnlinePoints}
                          color="#00ff88"
                          yLabel="Stations online"
                          yMin={0}
                          yMax={ZINGSA_STATION_TOTAL}
                          source="ZINGSA CORS network — 19 stations, Surveyor General sites excluded"
                          analysis={timelineAnalyses.stations}
                          expanded={selectedGraph === "cors-online"}
                          onToggle={toggleGraph}
                          ekfPoints={ekf?.series.stations_online?.points}
                          ekfColor="#86efac"
                          emptyMsg="Live CORS telemetry unavailable."
                          {...sync}
                        />
                      ) : (
                        <div className="card">
                          <div className="metric-label" style={{ marginBottom: "0.6rem" }}>5 · Live CORS Stations Online Timeline</div>
                          <div className="banner banner-info">Live CORS telemetry is unavailable — no station count timeline.</div>
                        </div>
                      )}
                      <DeferredMount
                        minHeight={180}
                        rootMargin="0px 0px"
                        minDelayMs={Math.max(loadProfile.heavyMountDelayMs, loadProfile.lightPayload ? 1400 : 700)}
                        fallback={sectionFallback}
                      >
                        <TecGradientMaps />
                      </DeferredMount>
                    </>
                  )}
                />
              </DeferredMount>
            </>
        </div>
        </ChartDateRangeContext.Provider>
      )}

      {/* ── Tab 1: Solar Activity (detailed) ── */}
      {tab === 1 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>

          <EarthsideSolarNews solar={sa} kp={sw?.kp ?? null} />

          <ScientificSpaceWeatherUpdates solar={sa} kp={kp} />

          {/* NOAA SWPC status bar */}
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.5rem 0.8rem", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "8px", fontSize: "0.85rem", fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase" }}>
            <span className={`dot ${solarFeedLive ? "dot-ok" : "dot-warn"}`} style={{ width: "7px", height: "7px" }} />
            <span>NOAA SWPC · {solarFeedLabel}</span>
          </div>

          <GoesSolarXrayCard
            title="GOES X-ray flux (NOAA SWPC)"
            timeline={xrayTimeline}
            fallbackSeries={sa?.xray_series}
            fallbackUpdated={sa?.updated}
            xrayRange={xrayRange}
            onRangeChange={setXrayRange}
            explanationOpen={xrayExplanationOpen}
            onToggle={() => toggleGraph("xray")}
            analysis={xrayAnalysis}
          />

          {/* KNMI-style heliospheric stack: protons, IMF, solar wind, Kp forecast */}
          <DeferredMount
            className="sw-deferred-block"
            minHeight={280}
            rootMargin="200px 0px"
            fallback={sectionFallback}
          >
            <HeliosphericMonitorStack showWindBz />
          </DeferredMount>

          <p style={{ fontSize: "0.82rem", color: "var(--text-muted)", margin: 0 }}>
            Geomagnetic Kp forecast bars belong with the Heliospheric Monitor above.
            Open the <strong>Zimbabwe Ionospheric Response</strong> tab for local CORS VTEC.
          </p>

          {isEngineer ? (
            <>
              <div className="sw-double-grid">
                <AnalysisExplainPanel
                  analysis={analyzeFlareCatalogue(sa, kp)}
                  label="Flare-associated sources catalogue"
                  revision={`flares:${sa?.updated ?? ""}:${activeRegionRows.length}:${donkiFlares.length}:${kp ?? "na"}`}
                >
                <div className="card">
                  <div style={{ display: "flex", gap: "0.7rem", alignItems: "center", marginBottom: "0.7rem" }}>
                    <svg viewBox="0 0 32 32" width="28" height="28" style={{ flexShrink: 0 }}>
                      {Array.from({ length: 8 }, (_, i) => {
                        const a = (i * 45 * Math.PI) / 180;
                        return <line key={i} x1={16 + 11 * Math.cos(a)} y1={16 + 11 * Math.sin(a)} x2={16 + 14 * Math.cos(a)} y2={16 + 14 * Math.sin(a)} stroke="#f97316" strokeWidth="1.5" strokeLinecap="round" />;
                      })}
                      <circle cx="16" cy="16" r="8" fill="#f97316" />
                    </svg>
                    <div className="metric-label">Flare-associated sources ? catalogue</div>
                  </div>
                  <DataTable
                    headers={["SOURCE / EVENT", "LARGEST FLARE", "MAG. CLASS", "CATALOGUED FLARES"]}
                    rows={activeRegionRows}
                    emptyMsg={donkiLive ? "No flare regions in the last 7 days." : eventFeedUnavailableMsg}
                  />
                  {sa?.donki_date_start && (
                    <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginTop: "0.5rem" }}>
                      {eventFeedName} flares · {dateRange}
                    </div>
                  )}
                </div>
                </AnalysisExplainPanel>

                <AnalysisExplainPanel
                  analysis={analyzeCmeCatalogue(sa, kp)}
                  label="Coronal Mass Ejections"
                  revision={`cme:${sa?.updated ?? ""}:${cmeTableRows.length}:${kp ?? "na"}`}
                >
                <div className="card">
                  <div className="metric-label" style={{ marginBottom: "0.7rem" }}>Coronal Mass Ejections (CME)</div>
                  <DataTable
                    headers={["DATE (UTC)", "SPEED (KM/S)", "CONE HALF-ANGLE", "HALO", "EARTH IMPACT"]}
                    rows={cmeTableRows}
                    emptyMsg={donkiLive ? "No CME events in the last 7 days." : eventFeedUnavailableMsg}
                  />
                  {sa?.donki_date_start && (
                    <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginTop: "0.5rem" }}>
                      {eventFeedName} CME · {dateRange}
                    </div>
                  )}
                </div>
                </AnalysisExplainPanel>
              </div>

              <AnalysisExplainPanel
                analysis={analyzeRadioBurstTable(radioBurstRows.length, flareClass)}
                label="Solar radio observations"
                revision={`radio:${sa?.updated ?? ""}:${radioBurstRows.length}:${flareClass}`}
              >
              <div className="card">
                <div className="metric-label" style={{ marginBottom: "0.7rem" }}>Solar radio observations</div>
                <DataTable
                  headers={["TIME (UTC)", "TYPE", "FREQUENCY", "INTENSITY", "LOCATION"]}
                  rows={radioBurstRows}
                  emptyMsg="A measured radio-burst feed is not connected. GOES flare classes do not establish radio-burst type, frequency or intensity."
                />
                <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginTop: "0.5rem" }}>
                  NOAA GOES X-ray · proxy from {donkiLive ? eventFeedName : "solar flare events"}
                </div>
              </div>
              </AnalysisExplainPanel>

              <AnalysisExplainPanel
                analysis={analyzeOperationalImpact({
                  flareClass,
                  kp,
                  s4,
                  rtk: impact.rtk,
                  scint: impact.scint,
                  windKms: sa?.solar_wind?.speed ?? sw?.plasma_speed ?? null,
                  bzNtt: sa?.solar_wind?.bz ?? null,
                })}
                label="Estimated operational context"
                revision={`impact:${flareClass}:${kp ?? "na"}:${s4 ?? "na"}:${impact.rtk}`}
              >
              <div className="card">
                <div className="metric-label" style={{ marginBottom: "0.8rem" }}>Estimated operational context — provisional</div>
                <div className="sw-triple-grid sw-triple-grid--tight">
                  {[
                    { label: "RTK Accuracy",        val: impact.rtk },
                    { label: "PPP Convergence",     val: impact.ppp },
                    { label: "Ionospheric Delay",   val: impact.iono },
                    { label: "Signal Scintillation",val: impact.scint },
                    { label: "HF Communication",    val: impact.hf },
                  ].map(({ label, val }) => (
                    <div key={label} style={{ background: "#0a1929", borderRadius: "7px", padding: "0.5rem 0.7rem" }}>
                      <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginBottom: "3px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</div>
                      <div style={{ fontSize: "0.85rem", fontWeight: 600 }}>{val}</div>
                    </div>
                  ))}
                </div>
                <div style={{ background: "#0a1929", borderRadius: "7px", padding: "0.5rem 0.7rem" }}>
                  <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginBottom: "3px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>Zimbabwe CORS — provisional context</div>
                  <div style={{ fontSize: "0.85rem", fontWeight: 600 }}>{impact.cors}</div>
                </div>
              </div>
              </AnalysisExplainPanel>

              <AnalysisExplainPanel
                analysis={analyzeSolarActivityLevels(flareClass, kp)}
                label="Solar activity levels"
                revision={`levels:${flareClass}:${kp ?? "na"}`}
              >
                <SolarActivityLevels />
              </AnalysisExplainPanel>
            </>
          ) : (
            <div className="banner banner-info" role="status">
              Flare/CME catalogues, radio bursts, and operational-impact panels are under <strong>Engineers</strong> mode.
            </div>
          )}

        </div>
      )}

      {/* ── Tab 2: Zimbabwe Ionospheric Response ── */}
      {tab === 2 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <p style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
            Zimbabwe-only ionosphere content: diurnal and seasonal GPS-TEC, Dst and Kp beside
            the RMSE of the TEC maps, live CORS VTEC, STEC/VTEC teaching, GOPI vs Gg = Cesaroni
            comparison, North–South spatial TEC research, and scintillation / GNSS risk context.
          </p>
          <LiveTecMultiDayChart />
          <DeferredMount
            className="sw-deferred-block"
            minHeight={loadProfile.lightPayload ? 160 : 240}
            rootMargin="120px 0px"
            minDelayMs={loadProfile.heavyMountDelayMs}
            fallback={sectionFallback}
          >
            <ZimbabweMeanDiurnalTec />
          </DeferredMount>
          <DeferredMount
            className="sw-deferred-block"
            minHeight={loadProfile.lightPayload ? 160 : 280}
            rootMargin="140px 0px"
            minDelayMs={loadProfile.heavyMountDelayMs + 200}
            fallback={sectionFallback}
          >
            <ZimbabweScientificTecPlots part="climatology" />
          </DeferredMount>
          <DeferredMount
            className="sw-deferred-block"
            minHeight={loadProfile.lightPayload ? 180 : 300}
            rootMargin="140px 0px"
            minDelayMs={loadProfile.heavyMountDelayMs + 350}
            fallback={sectionFallback}
          >
            <ZimbabweIonoResponseFigures />
          </DeferredMount>
          <DeferredMount
            className="sw-deferred-block"
            minHeight={loadProfile.lightPayload ? 160 : 260}
            rootMargin="160px 0px"
            minDelayMs={loadProfile.heavyMountDelayMs + 500}
            fallback={sectionFallback}
          >
            <TecMapRmseChart />
          </DeferredMount>
          <DeferredMount
            className="sw-deferred-block"
            minHeight={loadProfile.lightPayload ? 200 : 360}
            rootMargin="160px 0px"
            minDelayMs={loadProfile.heavyMountDelayMs + 650}
            fallback={sectionFallback}
          >
            <TecGradientMaps />
          </DeferredMount>
          <DeferredMount
            className="sw-deferred-block"
            minHeight={loadProfile.lightPayload ? 160 : 280}
            rootMargin="180px 0px"
            minDelayMs={loadProfile.heavyMountDelayMs + 800}
            fallback={sectionFallback}
          >
            <ReceiverBiasCharts />
          </DeferredMount>
          <DeferredMount
            className="sw-deferred-block"
            minHeight={loadProfile.lightPayload ? 160 : 280}
            minDelayMs={loadProfile.heavyMountDelayMs + 900}
            fallback={sectionFallback}
          >
            <CauseEffectTimelineStack
              variant="local"
              afterVtec={(sync) =>
                stationsOnlinePoints.length > 0 ? (
                  <TimelineCard
                    graphId="cors-online-zw"
                    title="2 · Live CORS Stations Online Timeline"
                    pts={stationsOnlinePoints}
                    color="#00ff88"
                    yLabel="Stations online"
                    yMin={0}
                    yMax={ZINGSA_STATION_TOTAL}
                    source="ZINGSA CORS network — 19 stations, Surveyor General sites excluded"
                    analysis={timelineAnalyses.stations}
                    expanded={selectedGraph === "cors-online-zw"}
                    onToggle={toggleGraph}
                    ekfPoints={ekf?.series.stations_online?.points}
                    ekfColor="#86efac"
                    emptyMsg="Live CORS telemetry unavailable."
                    {...sync}
                  />
                ) : (
                  <div className="card">
                    <div className="metric-label" style={{ marginBottom: "0.6rem" }}>2 · Live CORS Stations Online Timeline</div>
                    <div className="banner banner-info">Live CORS telemetry is unavailable — no station count timeline.</div>
                  </div>
                )
              }
            />
          </DeferredMount>
          <DeferredMount
            className="sw-deferred-block"
            minHeight={320}
            rootMargin="160px 0px"
            minDelayMs={loadProfile.heavyMountDelayMs + 500}
            fallback={sectionFallback}
          >
            <ZimbabweTecTeachingLab />
          </DeferredMount>
          {!isEngineer ? (
            <div className="banner banner-info" role="status">
              Research charts, North–South lab, and method comparison stay under <strong>Engineers</strong> mode so Public viewing stays focused on live Zimbabwe TEC.
            </div>
          ) : !mobileHeavyLabs ? (
            <div className="card" style={{ padding: "0.9rem 1rem" }}>
              <p className="sw-supporting-text" style={{ margin: "0 0 0.65rem" }}>
                Research charts, North–South lab, and Gg comparison are deferred on this
                device so Space Weather opens faster. Load them when you need them.
              </p>
              <button
                type="button"
                className="btn"
                onClick={() => setMobileHeavyLabs(true)}
              >
                Load research &amp; comparison labs
              </button>
            </div>
          ) : (
            <>
              <DeferredMount
                className="sw-deferred-block"
                minHeight={480}
                rootMargin="140px 0px"
                minDelayMs={loadProfile.heavyMountDelayMs + 700}
                fallback={sectionFallback}
              >
                <ZimbabweScientificTecPlots part="research" />
              </DeferredMount>
              <DeferredMount
                className="sw-deferred-block"
                minHeight={520}
                rootMargin="140px 0px"
                minDelayMs={loadProfile.heavyMountDelayMs + 850}
                fallback={sectionFallback}
              >
                <NorthSouthTecResearchLab />
              </DeferredMount>
              <DeferredMount
                className="sw-deferred-block"
                minHeight={200}
                rootMargin="120px 0px"
                minDelayMs={loadProfile.heavyMountDelayMs + 1050}
                fallback={sectionFallback}
              >
                <TecMethodUnderstandingPanel />
              </DeferredMount>
              <DeferredMount
                className="sw-deferred-block"
                minHeight={360}
                rootMargin="100px 0px"
                minDelayMs={loadProfile.heavyMountDelayMs + 1300}
                fallback={sectionFallback}
              >
                <TecMethodComparisonLab />
              </DeferredMount>
            </>
          )}
        </div>
      )}

    </div>
  );
}
