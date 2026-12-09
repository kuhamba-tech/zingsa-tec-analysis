"use client";
import { ChartDateRangeContext, utcDayBounds } from "@/components/charts/ChartDateRange";

import { useEffect, useMemo, useState, useContext, type ReactNode } from "react";
import LocalIonosphereObservations from "./LocalIonosphereObservations";
import DeferredMount from "./DeferredMount";
import SwSectionBanner from "./SwSectionBanner";
import AnalysisExplainPanel from "./AnalysisExplainPanel";
import dynamic from "next/dynamic";
import { getHeliosphericMonitor, getSolarBrief, getTimelines, type SolarBriefResponse, type SpaceWeatherGraph } from "@/lib/api";
import { getLoadProfile } from "@/lib/loadBudget";
import { peekHeliosphericMonitor } from "@/lib/heliosphericStore";
import {
  ONE_H_MS,
  SIX_H_MS,
  alignTimeDomain,
  clipDomainToSamples,
  parseTimelineEpoch,
  utcTimeAxisProps,
} from "@/lib/chartTimeAxis";
import type { ChartAnalysisBlock } from "@/lib/multiSourceChartAnalysis";
import {
  crossRelateGnssToOtherGraphs,
  crossRelateImfToOtherGraphs,
  crossRelateKpDstToSolarDrivers,
  crossRelateSolarWindToOtherGraphs,
  crossRelateVtecToOtherGraphs,
  type CrossGraphSnapshot,
} from "@/lib/dashboardChartAnalysis";
import { analyzeGoesXrayExplanation } from "@/lib/heliosphericChartAnalysis";
import { BZ_BEAT, DST_BEAT, KP_BEAT, TEC_BEAT, WIND_BEAT, ZIMBABWE_TRANSLATION } from "@/lib/scientistBulletin";
import { xrayFluxColor } from "@/lib/solarEventColors";
import type {
  HeliosphericMonitorResponse,
  SpaceWeatherTimelines,
} from "@/lib/types";

import { loadLineChart } from "@/lib/loadLineChart";

const LineChart = dynamic(() => loadLineChart().then((m) => m.default), {
  ssr: false,
  loading: () => (
    <div className="banner banner-info" role="status">
      Loading chart…
    </div>
  ),
});
const SpaceWeatherCorsMap = dynamic(() => import("./SpaceWeatherCorsMap"), {
  ssr: false,
  loading: () => <p role="status">Loading Zimbabwe CORS map…</p>,
});
const GoesXrayLastDayChart = dynamic(() => import("./GoesXrayLastDayChart"), {
  ssr: false,
  loading: () => (
    <div className="banner banner-info" role="status">Loading chart…</div>
  ),
});
const ZimbabweMeanDiurnalTec = dynamic(() => import("@/components/charts/ZimbabweMeanDiurnalTec"), {
  ssr: false,
  loading: () => (
    <div className="banner banner-info" role="status">Loading mean daily TEC…</div>
  ),
});

// NOAA R1 radio blackout = M1 = 1e-5 W/m² (0.1–0.8 nm)
const FLARE_THRESHOLDS = [
  { value: 1e-6, label: "C", color: "#f97316" },
  { value: 1e-5, label: "R1 radio blackout threshold (M1)", color: "#ef4444" },
  { value: 5e-5, label: "R2 (M5)", color: "#fb7185" },
  { value: 1e-4, label: "R3 / X1", color: "#a855f7" },
];

const FAST_STREAM_KMS = 500;

/** Match Live NOAA Solar Wind Timeline: keep Fast stream (500) visible with ≥600 headroom. */
function solarWindSpeedScale(speeds: (number | null)[]): { ySuggestedMin: number; ySuggestedMax: number } {
  const vals = speeds.filter((v): v is number => v != null && Number.isFinite(v));
  const dMin = vals.length ? Math.min(...vals) : 400;
  const dMax = vals.length ? Math.max(...vals) : 550;
  // Image-1 style: room below ~400–440 and top at least 600 so the Fast stream band reads clearly.
  const ySuggestedMin = Math.floor(Math.min(dMin, 400) / 20) * 20 - 20;
  const ySuggestedMax = Math.ceil(Math.max(dMax, 600, FAST_STREAM_KMS) / 20) * 20;
  return {
    ySuggestedMin: Math.max(200, ySuggestedMin),
    ySuggestedMax,
  };
}

type GeoTab = "kp" | "dst";

function Panel({
  title,
  subtitle,
  children,
  analysis,
  explainMetric,
  revision,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  analysis: ChartAnalysisBlock;
  explainMetric?: SpaceWeatherGraph;
  revision?: string;
}) {
  return (
    <AnalysisExplainPanel
      analysis={analysis}
      label={title}
      revision={revision ?? `${title}:${analysis.lead.slice(0, 48)}`}
      afterLeadTitle="Scientific interpretation · Zimbabwe impact"
    >
      <div
        style={{
          background: "#0a1929",
          border: "1px solid var(--border)",
          borderRadius: 10,
          padding: "0.75rem 0.85rem 0.45rem",
        }}
      >
        <div style={{ fontWeight: 700, fontSize: "0.82rem", marginBottom: 2 }}>{title}</div>
        <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginBottom: "0.45rem" }}>
          {subtitle}
        </div>
        {children}
        {explainMetric && (
          <a
            className="btn"
            href="/space-weather/?ask=1"
            onClick={(event) => {
              event.stopPropagation();
              const handled = !window.dispatchEvent(new CustomEvent("space-weather:explain-graph", {
                detail: explainMetric,
                cancelable: true,
              }));
              if (handled) event.preventDefault();
            }}
          >
            AskSpaceWeather AI
          </a>
        )}
      </div>
    </AnalysisExplainPanel>
  );
}

function parseLocalEpoch(t: string): number | null {
  return parseTimelineEpoch(t);
}

/** Prefer API epoch_ms; fall back to ISO times so sync works if the field is absent. */
function seriesEpochMs(
  epochMs: (number | null)[] | undefined,
  times: string[] | undefined,
  labels: string[],
): (number | null)[] {
  if (epochMs && epochMs.length === labels.length && epochMs.some((v) => v != null)) {
    return epochMs;
  }
  if (times && times.length === labels.length) {
    return times.map((t) => parseLocalEpoch(t));
  }
  return labels.map(() => null);
}

function chronologicalSeries<T extends Record<string, (number | null)[] | string[]>>(
  labels: string[],
  epochs: (number | null)[],
  series: T,
): { labels: string[]; epochs: number[]; series: T } {
  const order = labels
    .map((_, i) => i)
    .filter((i) => epochs[i] != null && Number.isFinite(epochs[i] as number))
    .sort((a, b) => (epochs[a] as number) - (epochs[b] as number));
  const outSeries = {} as T;
  for (const key of Object.keys(series) as (keyof T)[]) {
    const arr = series[key];
    outSeries[key] = order.map((i) => arr[i]) as T[keyof T];
  }
  return {
    labels: order.map((i) => labels[i]),
    epochs: order.map((i) => epochs[i] as number),
    series: outSeries,
  };
}

function panelOrNull<T extends Record<string, (number | null)[] | string[]>>(
  panel: { labels: string[]; epochs: number[]; series: T } | null,
): { labels: string[]; epochs: number[]; series: T } | null {
  if (!panel || panel.labels.length === 0) return null;
  return panel;
}

/** Prefer clipped series; if the live window empties the panel, keep unclipped. */
function clipOrFallback<T extends Record<string, (number | null)[] | string[]>>(
  raw: { labels: string[]; epochs: number[]; series: T } | null,
  domain: { min: number; max: number } | null,
): { labels: string[]; epochs: number[]; series: T } | null {
  const base = panelOrNull(raw);
  if (!base) return null;
  const clipped = panelOrNull(clipSeriesToDomain(base, domain));
  return clipped ?? base;
}

/** Keep only points inside the shared L1 UTC window so Kp/Dst match wind/IMF. */
function clipSeriesToDomain<T extends Record<string, (number | null)[] | string[]>>(
  panel: { labels: string[]; epochs: number[]; series: T } | null,
  domain: { min: number; max: number } | null,
): { labels: string[]; epochs: number[]; series: T } | null {
  if (!panel) return null;
  if (!domain) return panel;
  const keep = panel.epochs
    .map((ms, i) => (ms >= domain.min && ms <= domain.max ? i : -1))
    .filter((i) => i >= 0);
  if (keep.length === 0) return null;
  const outSeries = {} as T;
  for (const key of Object.keys(panel.series) as (keyof T)[]) {
    const arr = panel.series[key];
    outSeries[key] = keep.map((i) => arr[i]) as T[keyof T];
  }
  return {
    labels: keep.map((i) => panel.labels[i]),
    epochs: keep.map((i) => panel.epochs[i]),
    series: outSeries,
  };
}

/** One logged sample per UTC hour, on the same hour ticks as the VTEC chart. */
function hourlyLoggedSeries(
  points: { t: string; v: number | null }[],
  domain: { min: number; max: number } | null,
): { epochs: number[]; values: (number | null)[] } | null {
  if (!domain) return null;
  const byHour = new Map<number, number>();
  for (const point of points) {
    const ms = parseTimelineEpoch(point.t);
    if (ms == null || point.v == null || !Number.isFinite(point.v)) continue;
    const hour = Math.floor(ms / ONE_H_MS) * ONE_H_MS;
    if (hour < domain.min - ONE_H_MS || hour > domain.max) continue;
    byHour.set(hour, point.v);
  }
  const start = Math.ceil(domain.min / ONE_H_MS) * ONE_H_MS;
  const epochs: number[] = [];
  const values: (number | null)[] = [];
  for (let hour = start; hour <= domain.max; hour += ONE_H_MS) {
    epochs.push(hour);
    values.push(byHour.has(hour) ? (byHour.get(hour) as number) : null);
  }
  if (!epochs.length || values.every((value) => value == null)) return null;
  return { epochs, values };
}

function timelinePointsToSeries(points: { t: string; v: number | null }[]) {
  if (!points.length) return null;
  const labels = points.map((p) => p.t);
  const epochs = points.map((p) => parseTimelineEpoch(p.t));
  if (!epochs.some((ms) => ms != null)) return null;
  return chronologicalSeries(labels, epochs, {
    values: points.map((p) => p.v),
  });
}

export type CauseEffectVariant = "full" | "drivers" | "local" | "liveMetric" | "overview";

type TimelineSync = {
  timeDomain: { min: number; max: number } | null;
  syncHoverMs: number | null;
  onSyncHoverMs: (ms: number | null) => void;
};

/**
 * full — National Dashboard: observations + map + drivers 1–4 + Zimbabwe 5–6
 * drivers — Sun→Earth panels 1–4 only
 * local — Zimbabwe VTEC + scintillation/GNSS panels only (no Kp scale / driver panels)
 * liveMetric — Live Metric Timelines: chronological Sun→Earth→Zimbabwe (slots for F10.7 + CORS)
 * overview — Space Weather page above tabs: observations + CORS map only
 */
export default function CauseEffectTimelineStack({
  variant = "full",
  afterSun = null,
  afterVtec = null,
  localStartNumber = 1,
  includeChrome,
}: {
  variant?: CauseEffectVariant;
  /** Inserted after GOES X-ray (e.g. F10.7 sun metric on Live Metric). */
  afterSun?: ReactNode;
  /** Inserted after mean daily TEC (e.g. CORS online timeline on Live Metric). */
  afterVtec?: ReactNode | ((sync: TimelineSync) => ReactNode);
  /** First panel number for local TEC/GNSS when drivers are omitted (default 1). */
  localStartNumber?: number;
  /**
   * When false, skip ionosphere strip + CORS map (caller mounts them earlier so
   * the map does not wait behind Chart.js / timeline chunk compile).
   */
  includeChrome?: boolean;
}) {
  const calendar=useContext(ChartDateRangeContext);
  const showDrivers = variant === "full" || variant === "drivers" || variant === "liveMetric";
  const showLocal = variant === "full" || variant === "local" || variant === "liveMetric";
  const showChrome =
    (includeChrome ?? true) && (variant === "full" || variant === "overview");
  const showTimelineSection = variant !== "overview";
  const isLiveMetric = variant === "liveMetric";
  // Live Metric chronological numbers: 1 X-ray · 2 F10.7 · 3 wind · 4 IMF · 5 geo · 6 VTEC · 7 CORS · 8 GNSS
  const nWind = isLiveMetric ? 3 : 2;
  const nImf = isLiveMetric ? 4 : 3;
  const nGeo = isLiveMetric ? 5 : 4;
  const nVtec = isLiveMetric ? 6 : showDrivers ? 5 : localStartNumber;
  const nGnss = isLiveMetric ? 8 : showDrivers ? 6 : localStartNumber + (afterVtec ? 2 : 1);

  const [helio, setHelio] = useState<HeliosphericMonitorResponse | null>(null);
  const [timelines, setTimelines] = useState<SpaceWeatherTimelines | null>(null);
  const [solarBrief, setSolarBrief] = useState<SolarBriefResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncHoverMs, setSyncHoverMs] = useState<number | null>(null);
  const [geoTab, setGeoTab] = useState<GeoTab>("kp");
  const loadProfile = useMemo(() => getLoadProfile(), []);
  const [rangeHours, setRangeHours] = useState<6 | 24 | 72 | 168 | 720>(
    variant === "local" ? 24 : loadProfile.defaultRangeHours,
  );
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!showDrivers) return;
    let cancelled = false;
    const loadBrief = () => {
      getSolarBrief()
        .then((payload) => {
          if (cancelled) return;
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
          /* Keep last good brief. */
        });
    };
    loadBrief();
    const timer = window.setInterval(loadBrief, 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [showDrivers]);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let failures = 0;
    let feedCount = 0;
    const cached = peekHeliosphericMonitor();
    if (showDrivers && cached) { setHelio(cached); setLoading(false); }
    const markPainted = () => {
      if (!cancelled) setLoading(false);
    };
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      failures = 0;
      feedCount = 0;
      // Resolve each feed independently so Zimbabwe VTEC / GNSS panels paint
      // as soon as their JSON arrives instead of waiting on the slowest feed.
      const tasks: Promise<void>[] = [];
      if (showDrivers) {
        feedCount += 1;
        tasks.push(
          getHeliosphericMonitor(false, false)
            .then((h) => {
              if (cancelled) return;
              setHelio(h);
              markPainted();
            })
            .catch(() => { failures += 1; })
            .then(() => undefined),
        );
      }
      if (showDrivers || showLocal) {
        feedCount += 1;
        tasks.push(
          getTimelines(getLoadProfile().timelineMaxPoints)
            .then((t) => {
              if (cancelled) return;
              setTimelines(t);
              markPainted();
            })
            .catch(() => { failures += 1; })
            .then(() => undefined),
        );
      }
      await Promise.allSettled(tasks);
      inFlight = false;
      if (cancelled) return;
      setError(
        failures
          ? `${failures} of ${feedCount || 1} timeline feeds could not refresh. Retained observations may lag; check their timestamps.`
          : null,
      );
      setLoading(false);
    };
    setNow(Date.now());
    void refresh();
    const poll = window.setInterval(() => { void refresh(); }, 60_000);
    const clock = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => { cancelled = true; window.clearInterval(poll); window.clearInterval(clock); };
  }, [showDrivers, showLocal]);

  const syncProps = {
    syncHoverMs,
    onSyncHoverMs: setSyncHoverMs,
  };

  const xrayPanel = useMemo(() => {
    const raw = helio?.xray;
    if (!raw?.labels?.length) return null;
    const epochs = seriesEpochMs(raw.epoch_ms, raw.times, raw.labels);
    return panelOrNull(chronologicalSeries(raw.labels, epochs, { flux: raw.flux }));
  }, [helio]);

  const windPanel = useMemo(() => {
    const raw = helio?.solar_wind;
    if (!raw?.labels?.length) return null;
    const epochs = seriesEpochMs(raw.epoch_ms, raw.times, raw.labels);
    return panelOrNull(chronologicalSeries(raw.labels, epochs, {
      speed: raw.speed,
      density: raw.density ?? raw.speed.map(() => null),
      temperature: raw.temperature ?? raw.speed.map(() => null),
    }));
  }, [helio]);

  const imfPanel = useMemo(() => {
    const raw = helio?.imf;
    if (!raw?.labels?.length) return null;
    const epochs = seriesEpochMs(raw.epoch_ms, raw.times, raw.labels);
    return panelOrNull(chronologicalSeries(raw.labels, epochs, { bt: raw.bt, bz: raw.bz }));
  }, [helio]);

  const kpPanelRaw = useMemo(() => {
    const raw = helio?.kp;
    if (raw?.labels?.length) {
      const epochs = seriesEpochMs(raw.epoch_ms, raw.times, raw.labels);
      return chronologicalSeries(raw.labels, epochs, {
        observed: raw.observed,
        estimated: raw.estimated,
        predicted: raw.predicted,
      });
    }
    // Fallback: live /space-weather/timelines Kp history
    const tl = timelinePointsToSeries(timelines?.kp ?? []);
    if (!tl) return null;
    return {
      labels: tl.labels,
      epochs: tl.epochs,
      series: {
        observed: tl.series.values,
        estimated: tl.series.values.map(() => null),
        predicted: tl.series.values.map(() => null),
      },
    };
  }, [helio, timelines]);

  const dstPanelRaw = useMemo(() => {
    const raw = helio?.dst;
    if (raw?.labels?.length) {
      const epochs = seriesEpochMs(raw.epoch_ms, raw.times, raw.labels);
      return chronologicalSeries(raw.labels, epochs, { dst: raw.dst });
    }
    const tl = timelinePointsToSeries(timelines?.dst ?? []);
    if (!tl) return null;
    return {
      labels: tl.labels,
      epochs: tl.epochs,
      series: { dst: tl.series.values },
    };
  }, [helio, timelines]);

  const gnssPanel = useMemo(() => {
    const s4 = timelines?.s4 ?? [];
    const risk = timelines?.gnss_risk ?? [];
    const byTime = new Map<string, { s4: number | null; risk: number | null }>();
    for (const p of s4) byTime.set(p.t, { s4: p.v, risk: null });
    for (const p of risk) {
      const prev = byTime.get(p.t) ?? { s4: null, risk: null };
      prev.risk = p.v;
      byTime.set(p.t, prev);
    }
    const times = [...byTime.keys()].sort();
    if (!times.length) return null;
    const labels = times.map((t) => t);
    const epochs = times.map((t) => parseTimelineEpoch(t));
    return chronologicalSeries(labels, epochs, {
      s4: times.map((t) => byTime.get(t)?.s4 ?? null),
      risk: times.map((t) => byTime.get(t)?.risk ?? null),
    });
  }, [timelines]);

  const requestedTimeDomain = useMemo(() => {
    if (calendar?.day) return utcDayBounds(calendar.day);
    if (!now) return null;
    return alignTimeDomain(now - rangeHours * ONE_H_MS, now, rangeHours <= 8 ? ONE_H_MS : SIX_H_MS);
  }, [now, rangeHours, calendar?.day]);

  // Clip the shared UTC window to hours that actually have samples so empty
  // leading/trailing pads do not look like missing observations.
  const timeDomain = useMemo(() => {
    if (calendar?.day) return requestedTimeDomain;
    return clipDomainToSamples(requestedTimeDomain, [
      xrayPanel?.epochs,
      windPanel?.epochs,
      imfPanel?.epochs,
      kpPanelRaw?.epochs,
      dstPanelRaw?.epochs,
      gnssPanel?.epochs,
    ]);
  }, [
    calendar?.day,
    requestedTimeDomain,
    xrayPanel,
    windPanel,
    imfPanel,
    kpPanelRaw,
    dstPanelRaw,
    gnssPanel,
  ]);

  // Clip Kp/Dst/VTEC/GNSS to the same live UTC window as solar wind / IMF.
  // If the window empties a panel (stale cache), fall back to unclipped series.
  const kpPanel = useMemo(
    () => clipOrFallback(kpPanelRaw, timeDomain),
    [kpPanelRaw, timeDomain],
  );
  const dstPanel = useMemo(
    () => clipOrFallback(dstPanelRaw, timeDomain),
    [dstPanelRaw, timeDomain],
  );
  const gnssPanelClipped = useMemo(
    () => clipOrFallback(gnssPanel, timeDomain),
    [gnssPanel, timeDomain],
  );
  // Same UTC hour ticks as Zimbabwe VTEC. Each hour keeps the logged sample
  // from that hour; an hour with no log stays empty.
  const gnssHourly = useMemo(() => {
    if (!timeDomain) return null;
    const s4 = hourlyLoggedSeries(timelines?.s4 ?? [], timeDomain);
    const risk = hourlyLoggedSeries(timelines?.gnss_risk ?? [], timeDomain);
    const epochs = s4?.epochs ?? risk?.epochs;
    if (!epochs?.length) return null;
    const at = (series: { epochs: number[]; values: (number | null)[] } | null) => {
      if (!series) return epochs.map(() => null);
      const byEpoch = new Map(series.epochs.map((ms, index) => [ms, series.values[index]]));
      return epochs.map((ms) => byEpoch.get(ms) ?? null);
    };
    return {
      epochs,
      labels: epochs.map((ms) => new Date(ms).toISOString()),
      s4: at(s4),
      risk: at(risk),
    };
  }, [timelines, timeDomain]);

  const timeAxis = useMemo(
    () => utcTimeAxisProps(timeDomain, { rangeHours }),
    [timeDomain, rangeHours],
  );

  const analyses = useMemo(() => {
    const finite = (values: (number | null)[] | undefined) =>
      (values ?? []).filter((v): v is number => v != null && Number.isFinite(v));
    const xrayVals = finite(xrayPanel?.series.flux);
    const windVals = finite(windPanel?.series.speed);
    const bzVals = finite(imfPanel?.series.bz);
    const kpVals = finite(kpPanel?.series.observed);
    const dstVals = finite(dstPanel?.series.dst);
    const s4Vals = finite(gnssHourly?.s4);
    const peak = (vals: number[]) => (vals.length ? Math.max(...vals) : null);
    const trough = (vals: number[]) => (vals.length ? Math.min(...vals) : null);
    const latest = (vals: number[]) => (vals.length ? vals[vals.length - 1] : null);
    const xrayPeak = peak(xrayVals);
    const windPeak = peak(windVals);
    const bzMin = trough(bzVals);
    const kpPeak = peak(kpVals);
    const dstMin = trough(dstVals);
    const s4Peak = peak(s4Vals);

    // Detect M/X local maxima on the Cause→Effect X-ray panel for deeper insights.
    const xrayPeaks: { time: number; flux: number }[] = [];
    const xrayEpochs = xrayPanel?.epochs ?? [];
    const xrayFlux = xrayPanel?.series.flux ?? [];
    const xraySamples = xrayEpochs
      .map((time, index) => {
        const flux = xrayFlux[index];
        return flux != null && Number.isFinite(flux) && flux > 0 ? { time, flux } : null;
      })
      .filter((row): row is { time: number; flux: number } => row != null);
    if (xraySamples.length >= 3) {
      for (let index = 1; index < xraySamples.length - 1; index += 1) {
        const prev = xraySamples[index - 1]!;
        const curr = xraySamples[index]!;
        const next = xraySamples[index + 1]!;
        if (curr.flux < 1e-5) continue;
        if (curr.flux < prev.flux || curr.flux < next.flux) continue;
        const nearby = xraySamples.filter(
          (sample) => Math.abs(sample.time - curr.time) <= 2 * 60 * 60 * 1000,
        );
        const localPeak = nearby.reduce(
          (best, sample) => (sample.flux > best.flux ? sample : best),
          curr,
        );
        if (xrayPeaks.some((existing) => Math.abs(existing.time - localPeak.time) < 3 * 60 * 60 * 1000)) {
          continue;
        }
        xrayPeaks.push(localPeak);
      }
      xrayPeaks.sort((a, b) => a.time - b.time);
    }

    const xrayAnalysis: ChartAnalysisBlock = analyzeGoesXrayExplanation({
      sampleCount: xrayVals.length || undefined,
      latest: latest(xrayVals),
      peak: xrayPeak,
      peaks: xrayPeaks,
      epochs: xrayEpochs,
      longBand: xrayFlux,
      brief: solarBrief,
    });

    const crossSnap: CrossGraphSnapshot = {
      flares: xrayPeaks,
      windPeakKms: windPeak,
      windLatestKms: latest(windVals),
      bzMinNtt: bzMin,
      bzLatestNtt: latest(bzVals),
      peakKp: kpPeak,
      troughDst: dstMin,
      s4Peak: s4Peak,
      coronalHoleStream: solarBrief?.coronal_hole_stream ?? null,
      earthDirectedCme: solarBrief?.earth_directed_cme ?? null,
    };

    return {
      xray: xrayAnalysis,
      wind: {
        lead: "Solar wind at L1. Name the C/M/X flares, Earth-facing regions and CME status, then read Bz — and the Kp/Dst response.",
        insights: crossRelateSolarWindToOtherGraphs({
          ...crossSnap,
          peakSpeed: windPeak,
          latestSpeed: latest(windVals),
        }),
        bullets: [
          WIND_BEAT,
          windPeak != null
            ? `Peak speed ${Math.round(windPeak)} km/s · latest ${latest(windVals) != null ? `${Math.round(latest(windVals)!)} km/s` : "n/a"}.`
            : "No solar-wind speed samples are available in this window yet.",
          "When speed, density and temperature jump together at L1, write the measured shock or CME-sheath sentence — not a generic coronal-hole guess.",
        ],
      },
      imf: {
        lead: "IMF Bz at L1. Duration matters more than a single negative spike — read with solar wind, then Kp/Dst and Zimbabwe TEC.",
        insights: crossRelateImfToOtherGraphs({
          ...crossSnap,
          mostSouthBz: bzMin,
          latestBz: latest(bzVals),
        }),
        bullets: [
          BZ_BEAT,
          bzMin != null
            ? `Most southward Bz in this window is ${bzMin.toFixed(1)} nT${bzMin <= -5 ? " — strong coupling potential." : "."}`
            : "No IMF Bz samples are available in this window yet.",
        ],
      },
      geo: (() => {
        const kpEpochs = kpPanel?.epochs ?? [];
        const kpObs = kpPanel?.series.observed ?? [];
        let peakKpTimed: { time: number; value: number } | null = null;
        let g1Count = 0;
        let activeKp4Count = 0;
        for (let i = 0; i < kpObs.length; i += 1) {
          const value = kpObs[i];
          if (value == null || !Number.isFinite(value)) continue;
          const time = kpEpochs[i];
          if (time != null && Number.isFinite(time)) {
            if (!peakKpTimed || value > peakKpTimed.value) peakKpTimed = { time, value };
          }
          if (value >= 5) g1Count += 1;
          else if (value >= 4) activeKp4Count += 1;
        }
        const dstEpochs = dstPanel?.epochs ?? [];
        const dstValsSeries = dstPanel?.series.dst ?? [];
        let troughDstTimed: { time: number; value: number } | null = null;
        let dstThrough50Count = 0;
        for (let i = 0; i < dstValsSeries.length; i += 1) {
          const value = dstValsSeries[i];
          if (value == null || !Number.isFinite(value)) continue;
          const time = dstEpochs[i];
          if (time != null && Number.isFinite(time)) {
            if (!troughDstTimed || value < troughDstTimed.value) troughDstTimed = { time, value };
          }
          if (value <= -50) dstThrough50Count += 1;
        }
        const insights = crossRelateKpDstToSolarDrivers({
          peakKp: peakKpTimed,
          troughDst: troughDstTimed,
          g1Count,
          activeKp4Count,
          dstThrough50Count,
          flares: xrayPeaks,
          windPeakKms: windPeak,
          bzMinNtt: bzMin,
          coronalHoleStream: solarBrief?.coronal_hole_stream ?? null,
        });
        return {
          lead: "Kp is the planetary summary. Dst is the ring current. Read them after GOES M/X flares and L1 wind/Bz, then look at Zimbabwe.",
          insights,
          bullets: [
            KP_BEAT,
            DST_BEAT,
            kpPeak != null ? `Peak observed Kp ${kpPeak.toFixed(1)}.` : "No Kp samples in this window yet.",
            dstMin != null
              ? `Most negative Dst ${Math.round(dstMin)} nT${dstMin <= -50 ? " — storm-level ring current." : "."}`
              : "No Dst samples in this window yet.",
            ZIMBABWE_TRANSLATION,
          ],
        };
      })(),
      vtec: {
        lead: "Mean daily TEC for northern, central and southern Zimbabwe. This is the local sentence after the solar and geomagnetic beats — cross-read GOES M/X, Bz and Kp/Dst.",
        insights: crossRelateVtecToOtherGraphs({
          ...crossSnap,
          tecPeak: null,
          tecLatest: null,
        }),
        bullets: [
          TEC_BEAT,
          `Shared UTC window: ${rangeHours === 720 ? "30 days" : rangeHours === 168 ? "7 days" : `${rangeHours} hours`}.`,
          "Blue is northern Zimbabwe, orange is central, and yellow is southern. Solid lines are observed hourly means; bars are the sample standard deviation; dashed lines are DLR global TEC.",
          "A rise after sunrise that repeats every day is the EUV curve. A rise that lines up with southward Bz and Kp ≥ 5 is the storm departure from the regional diurnal shape.",
        ],
      },
      gnss: {
        lead: "S4 and the GNSS risk label are the local quality line. They do not, by themselves, prove a positioning outage — pair with VTEC and the driver stack.",
        insights: crossRelateGnssToOtherGraphs({
          ...crossSnap,
          s4PeakLocal: s4Peak,
          s4Latest: latest(s4Vals),
        }),
        bullets: [
          s4Peak != null
            ? `Peak S4 in this window is ${s4Peak.toFixed(2)}${s4Peak >= 0.5 ? " — strong fading territory." : "."}`
            : "No S4 samples are available in this window yet.",
          "S4 above about 0.5 is strong fading on the GNSS link. At Zimbabwe's latitude that is the scintillation sentence, read next to TEC, Bz and Kp.",
          ZIMBABWE_TRANSLATION,
          "The risk score is provisional. Live station-mean ROTI is not on this panel; PRN Explorer holds archive ROTI for research events.",
        ],
      },
    } satisfies Record<string, ChartAnalysisBlock>;
  }, [xrayPanel, windPanel, imfPanel, kpPanel, dstPanel, gnssHourly, rangeHours, solarBrief]);

  const analysisRevision = `${rangeHours}:${calendar?.day ?? "live"}:${xrayPanel?.labels.length ?? 0}:${windPanel?.labels.length ?? 0}:${imfPanel?.labels.length ?? 0}:${kpPanel?.labels.length ?? 0}:${dstPanel?.labels.length ?? 0}:${gnssHourly?.labels.length ?? 0}`;

  const bannerTitle =
    variant === "drivers"
      ? "Sun → Earth driver timelines"
      : variant === "local"
        ? "Zimbabwe ionosphere response"
        : variant === "liveMetric"
          ? "Sun → Earth → Zimbabwe timelines"
          : "Solar Drivers and Zimbabwe Response";
  const bannerSupport =
    variant === "drivers"
      ? "Measurement flow: GOES X-ray → solar wind → IMF → geomagnetic activity. Shared UTC window and synchronized crosshair across panels 1–4."
      : variant === "local"
        ? "Mean daily TEC by Zimbabwe latitude band, station online counts, and scintillation / GNSS risk only. Planetary Kp colour bands are on the Kp Scale tab."
        : variant === "liveMetric"
          ? "Measurement flow: GOES X-ray → F10.7 → Heliospheric Monitor → mean daily TEC → CORS online → scintillation / GNSS risk."
          : "Shared UTC window and synchronized crosshair. Compare observations and propagation delays; alignment alone does not establish cause and effect. Local TEC uses northern / central / southern hourly means from measured GOPI code TEC.";

  const hasDriverData = Boolean(helio || timelines);
  const hasLocalData = Boolean(timelines);
  const showTimelineBody =
    showTimelineSection && (
      (showDrivers && (hasDriverData || !loading)) ||
      (showLocal && (hasLocalData || !loading))
    );

  return (
    <>
    {showChrome && (
      <>
        <LocalIonosphereObservations now={now} />
        {/* CORS map is heavier than the readings — mount when near viewport. */}
        <DeferredMount
          className="sw-deferred-block"
          minHeight={260}
          fallback={
            <div className="home-map-loading" role="status" aria-live="polite">
              <span className="home-map-loading-spinner" aria-hidden="true" />
              <span>Loading CORS map…</span>
            </div>
          }
        >
          <SpaceWeatherCorsMap />
        </DeferredMount>
      </>
    )}
    {showTimelineSection && (
    <section className="card sw-driver-timelines" style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }} aria-labelledby="driver-timelines-title">
      <SwSectionBanner
        icon="🔗"
        title={bannerTitle}
        titleId="driver-timelines-title"
        tone={error ? "warn" : loading ? "warn" : "ok"}
        meta={
          <div className="sw-range-controls" role="group" aria-label="Shared chart time range">
            {([6, 24, 72, 168, 720] as const).map((hours) => (
              <button
                type="button"
                key={hours}
                aria-pressed={rangeHours === hours}
                onClick={() => {
                  setRangeHours(hours);
                  setSyncHoverMs(null);
                }}
              >
                {hours === 720 ? "30 days" : hours === 168 ? "7 days" : hours === 72 ? "3 days" : `${hours} hours`}
              </button>
            ))}
          </div>
        }
      />
      <p className="sw-supporting-text">{bannerSupport}</p>

      {loading && !helio && !timelines && (
        <div className="banner banner-info">Loading synchronized timelines…</div>
      )}
      {error && <div className="banner banner-warn">{error}</div>}

      {showTimelineBody && (
        <>
          {showDrivers && (
            <>
              <Panel
                title="1 · GOES X-ray flux"
                subtitle="Solar flares · logarithmic W/m² · C/M/X thresholds"
                analysis={analyses.xray}
                explainMetric="xray"
                revision={`xray:${analysisRevision}`}
              >
                {xrayPanel ? (
                  <LineChart
                    labels={xrayPanel.labels}
                    datasets={[{
                      label: "0.1–0.8 nm",
                      data: xrayPanel.series.flux,
                      color: "#eab308",
                      valueColor: xrayFluxColor,
                    }]}
                    yLabel="X-ray flux (W/m²)"
                    height={180}
                    yLogScale
                    thresholds={FLARE_THRESHOLDS}
                    xValues={xrayPanel.epochs}
                    epochMs={xrayPanel.epochs}
                    {...timeAxis}
                    {...syncProps}
                  />
                ) : (
                  <div className="banner banner-info">X-ray series unavailable.</div>
                )}
              </Panel>

              <GoesXrayLastDayChart />

              {afterSun}

              <Panel
                title={`${nWind} · Solar wind speed + density + proton temp.`}
                subtitle="L1 RTSW · km/s, cm⁻³ and K · oldest → newest · toggle series in the legend"
                analysis={analyses.wind}
                explainMetric="wind"
                revision={`wind:${analysisRevision}`}
              >
                {windPanel ? (
                  <LineChart
                    labels={windPanel.labels}
                    toggleableLegend
                    secondaryYLabel="Density (cm⁻³)"
                    tertiaryYLabel="Proton temp. (K)"
                    yLabel="Speed (km/s)"
                    height={180}
                    xValues={windPanel.epochs}
                    epochMs={windPanel.epochs}
                    {...timeAxis}
                    {...syncProps}
                    {...solarWindSpeedScale(windPanel.series.speed)}
                    thresholds={[
                      {
                        value: FAST_STREAM_KMS,
                        label: "Fast stream (500 km/s)",
                        color: "#ff8c00",
                        fillAbove: true,
                      },
                    ]}
                    datasets={[
                      { label: "Speed", data: windPanel.series.speed, color: "#eab308", fill: true, yAxisId: "y" },
                      {
                        label: "Density",
                        data: windPanel.series.density,
                        color: "#38bdf8",
                        yAxisId: "y2",
                      },
                      {
                        label: "Proton Temp.",
                        data: windPanel.series.temperature,
                        color: "#f97316",
                        yAxisId: "y3",
                      },
                    ]}
                  />
                ) : (
                  <div className="banner banner-info">Solar-wind series unavailable.</div>
                )}
              </Panel>

              <Panel
                title={`${nImf} · IMF Bz + Bt`}
                subtitle="L1 magnetometer · clear 0 nT line · southward Bz drives storms"
                analysis={analyses.imf}
                explainMetric="bz"
                revision={`imf:${analysisRevision}`}
              >
                {imfPanel ? (
                  <LineChart
                    labels={imfPanel.labels}
                    yLabel="IMF (nT)"
                    height={180}
                    toggleableLegend
                    thresholds={[{ value: 0, label: "Bz = 0", color: "#94a3b8" }]}
                    xValues={imfPanel.epochs}
                    epochMs={imfPanel.epochs}
                    {...timeAxis}
                    {...syncProps}
                    datasets={[
                      { label: "Bt", data: imfPanel.series.bt, color: "#f8fafc" },
                      { label: "Bz (GSM)", data: imfPanel.series.bz, color: "#ef4444", fill: true },
                    ]}
                  />
                ) : (
                  <div className="banner banner-info">IMF series unavailable.</div>
                )}
              </Panel>

              <Panel
                title={`${nGeo} · Geomagnetic activity`}
                subtitle="Live NOAA Kp / Kyoto Dst — same UTC window as solar wind & IMF"
                analysis={analyses.geo}
                explainMetric={geoTab === "dst" ? "dst" : undefined}
                revision={`geo:${geoTab}:${analysisRevision}`}
              >
                <div style={{ display: "flex", gap: "0.4rem", marginBottom: "0.5rem" }} onClick={(e) => e.stopPropagation()}>
                  {(["kp", "dst"] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setGeoTab(tab)}
                      style={{
                        padding: "0.2rem 0.7rem",
                        fontSize: "0.85rem",
                        fontWeight: 700,
                        borderRadius: 5,
                        border: `1px solid ${geoTab === tab ? "var(--accent)" : "var(--border)"}`,
                        background: geoTab === tab ? "var(--accent)" : "var(--surface)",
                        color: "#fff",
                        cursor: "pointer",
                        textTransform: "uppercase",
                      }}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
                {geoTab === "kp" && kpPanel ? (
                  <LineChart
                    labels={kpPanel.labels}
                    yLabel="Kp"
                    height={170}
                    toggleableLegend
                    thresholds={[{ value: 5, label: "Storm threshold (Kp 5)", color: "#ff8c00" }]}
                    xValues={kpPanel.epochs}
                    epochMs={kpPanel.epochs}
                    {...timeAxis}
                    {...syncProps}
                    datasets={[
                      { label: "Observed", data: kpPanel.series.observed, color: "#22c55e" },
                      { label: "Estimated", data: kpPanel.series.estimated, color: "#eab308" },
                      { label: "Predicted", data: kpPanel.series.predicted, color: "#38bdf8", dashed: true },
                    ]}
                  />
                ) : geoTab === "dst" && dstPanel ? (
                  <LineChart
                    labels={dstPanel.labels}
                    yLabel="Dst (nT)"
                    height={170}
                    thresholds={[
                      { value: -50, label: "Storm threshold (−50 nT)", color: "#ff8c00" },
                      { value: -100, label: "Intense (−100 nT)", color: "#ef4444" },
                    ]}
                    xValues={dstPanel.epochs}
                    epochMs={dstPanel.epochs}
                    {...timeAxis}
                    {...syncProps}
                    datasets={[{ label: "Dst", data: dstPanel.series.dst, color: "#34d399", fill: true }]}
                  />
                ) : (
                  <div className="banner banner-info">Geomagnetic series unavailable for this tab.</div>
                )}
              </Panel>
            </>
          )}

          {showLocal && (
            <>
              <Panel
                title={`${nVtec} · Mean daily TEC — northern, central and southern Zimbabwe`}
                subtitle="Hourly GOPI regional means · observed ± std · dashed DLR global TEC"
                analysis={analyses.vtec}
                revision={`vtec:${analysisRevision}`}
              >
                <ZimbabweMeanDiurnalTec embedded />
              </Panel>

              {typeof afterVtec === "function" ? afterVtec({ timeDomain, ...syncProps }) : afterVtec}

              <Panel
                title={`${nGnss} · Scintillation observations and estimated GNSS risk`}
                subtitle="S4 archive + provisional risk estimate · local positioning impact not verified"
                analysis={analyses.gnss}
                revision={`gnss:${analysisRevision}`}
              >
                {gnssHourly ? (
                  <LineChart
                    labels={gnssHourly.labels}
                    yLabel="S4"
                    height={180}
                    toggleableLegend
                    secondaryYLabel="Estimated risk"
                    xValues={gnssHourly.epochs}
                    epochMs={gnssHourly.epochs}
                    {...timeAxis}
                    {...syncProps}
                    datasets={[
                      {
                        label: "S4",
                        data: gnssHourly.s4,
                        color: "#f97316",
                        yAxisId: "y",
                        spanGaps: false,
                      },
                      {
                        label: "Estimated GNSS risk (provisional)",
                        data: gnssHourly.risk,
                        color: "#a78bfa",
                        yAxisId: "y2",
                        spanGaps: false,
                      },
                    ]}
                  />
                ) : gnssPanelClipped ? (
                  <LineChart
                    labels={gnssPanelClipped.labels}
                    yLabel="S4"
                    height={180}
                    toggleableLegend
                    secondaryYLabel="Estimated risk"
                    xValues={gnssPanelClipped.epochs}
                    epochMs={gnssPanelClipped.epochs}
                    {...timeAxis}
                    {...syncProps}
                    datasets={[
                      {
                        label: "S4",
                        data: gnssPanelClipped.series.s4,
                        color: "#f97316",
                        yAxisId: "y",
                        spanGaps: false,
                      },
                      {
                        label: "Estimated GNSS risk (provisional)",
                        data: gnssPanelClipped.series.risk,
                        color: "#a78bfa",
                        yAxisId: "y2",
                        spanGaps: false,
                      },
                    ]}
                  />
                ) : (
                  <div className="banner banner-info">
                    {loading
                      ? "Loading GNSS risk timelines…"
                      : "S4 archive is empty for this window. Estimated GNSS risk still updates from indices when available."}
                  </div>
                )}
              </Panel>
            </>
          )}

          <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", lineHeight: 1.5 }}>
            {showDrivers && showLocal
              ? "Live NOAA SWPC + Kyoto Dst + Zimbabwe VTEC"
              : showDrivers
                ? "Live NOAA SWPC GOES · L1 RTSW · IMF · Kp / Kyoto Dst"
                : "Zimbabwe VTEC + scintillation / GNSS risk context"}
            {helio?.updated_utc
              ? ` · Updated ${helio.updated_utc.replace("T", " ").replace("Z", " UTC")}`
              : ""}
          </div>
        </>
      )}
    </section>
    )}
    </>
  );
}
