"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import SwSectionBanner from "@/components/spaceWeather/SwSectionBanner";
import { getHeliosphericMonitor, getSolarBrief, type SolarBriefResponse } from "@/lib/api";
import { peekHeliosphericMonitor } from "@/lib/heliosphericStore";
import { loadLineChart } from "@/lib/loadLineChart";
// Bundle the comparison wrappers with this stack. Their Chart.js renderer still loads lazily.
import DstPressureComparison from "./DstPressureComparison";
import InterplanetaryMagneticFieldChart from "./InterplanetaryMagneticFieldChart";
import SolarWindBzComparison from "./SolarWindBzComparison";
import {
  seriesEpochsFromApi,
  sharedSampleTimeDomain,
  utcTimeAxisProps,
} from "@/lib/chartTimeAxis";
import { crossRelateKpDstToSolarDrivers } from "@/lib/dashboardChartAnalysis";
import {
  analyzeHeliosphericOverview,
  analyzeHeliosphericPanel,
  analyzeImfPanel,
  analyzeSolarWindPanel,
} from "@/lib/heliosphericChartAnalysis";
import {
  buildSolarWindEducationalAnnotations,
  SOLAR_WIND_EDU_TEXT,
} from "@/lib/solarWindEducationalAnnotations";
import { useAutoOpenOnView } from "@/lib/useAutoOpenOnView";
import type { ChartAnalysisBlock } from "@/lib/multiSourceChartAnalysis";
import type { HeliosphericMonitorResponse } from "@/lib/types";
import AnalysisExplainPanel from "./AnalysisExplainPanel";

/** Shared Chart.js line chunk — do not static-import or this stack balloons to ~2MB. */
const LineChart = dynamic(
  () => loadLineChart().then((m) => m.default),
  {
    ssr: false,
    loading: () => (
      <div className="banner banner-info" role="status">
        Loading chart…
      </div>
    ),
  },
);
const ChartAnalysisBox = dynamic(() => import("@/components/dashboard/ChartAnalysisBox"), {
  ssr: false,
});
const HeliosphericKpBars = dynamic(() => import("./HeliosphericKpBars"), {
  ssr: false,
  loading: () => (
    <div className="banner banner-info" role="status">
      Loading Kp bars…
    </div>
  ),
});
const SymhRingCurrentChart = dynamic(() => import("./SymhRingCurrentChart"), {
  ssr: false,
  loading: () => (
    <div className="banner banner-info" role="status">
      Loading ring current…
    </div>
  ),
});

const PROTON_COLORS: Record<string, string> = {
  ">=10 MeV": "#38bdf8",
  ">=50 MeV": "#a78bfa",
  ">=100 MeV": "#f97316",
  ">=500 MeV": "#ef4444",
};

function PanelShell({
  title,
  subtitle,
  children,
  analysis,
  revision,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  analysis: ChartAnalysisBlock;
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
          padding: "0.85rem 0.9rem 0.55rem",
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: "0.12rem", letterSpacing: "0.02em" }}>{title}</div>
        <div style={{ fontSize: "0.7rem", color: "#ffffff", marginBottom: "0.55rem" }}>
          {subtitle}
        </div>
        {children}
      </div>
    </AnalysisExplainPanel>
  );
}

function dstPressureAnalysis(
  data: HeliosphericMonitorResponse | null,
  brief: SolarBriefResponse | null = null,
): ChartAnalysisBlock {
  const dstVals = (data?.dst?.dst ?? []).filter((v): v is number => v != null && Number.isFinite(v));
  const pressureVals = (data?.solar_wind.pressure ?? []).filter((v): v is number => v != null && Number.isFinite(v));
  const trough = dstVals.length ? Math.min(...dstVals) : null;
  const peakPressure = pressureVals.length ? Math.max(...pressureVals) : null;
  const speedVals = (data?.solar_wind.speed ?? []).filter((v): v is number => v != null && Number.isFinite(v));
  const windPeak = speedVals.length ? Math.max(...speedVals) : null;
  const bzVals = (data?.imf.bz ?? []).filter((v): v is number => v != null && Number.isFinite(v));
  const bzMin = bzVals.length ? Math.min(...bzVals) : null;
  const kpVals = (data?.kp.observed ?? []).filter((v): v is number => v != null && Number.isFinite(v));
  const peakKp = kpVals.length ? Math.max(...kpVals) : null;
  const dstTimes = data?.dst?.times ?? [];
  let troughTimed: { time: number; value: number } | null = null;
  for (let i = 0; i < (data?.dst?.dst ?? []).length; i += 1) {
    const value = data?.dst?.dst?.[i];
    const time = Date.parse(dstTimes[i] ?? "");
    if (value == null || !Number.isFinite(value) || !Number.isFinite(time)) continue;
    if (!troughTimed || value < troughTimed.value) troughTimed = { time, value };
  }
  let peakKpTimed: { time: number; value: number } | null = null;
  const kpTimes = data?.kp.times ?? [];
  for (let i = 0; i < (data?.kp.observed ?? []).length; i += 1) {
    const value = data?.kp.observed?.[i];
    const time = Date.parse(kpTimes[i] ?? "");
    if (value == null || !Number.isFinite(value) || !Number.isFinite(time)) continue;
    if (!peakKpTimed || value > peakKpTimed.value) peakKpTimed = { time, value };
  }
  const insights = crossRelateKpDstToSolarDrivers({
    peakKp: peakKpTimed,
    troughDst: troughTimed,
    g1Count: kpVals.filter((v) => v >= 5).length,
    activeKp4Count: kpVals.filter((v) => v >= 4 && v < 5).length,
    dstThrough50Count: dstVals.filter((v) => v <= -50).length,
    windPeakKms: windPeak,
    bzMinNtt: bzMin,
    coronalHoleStream: brief?.coronal_hole_stream ?? null,
  });
  return {
    lead: "This graph compares solar-wind dynamic pressure with Kyoto Dst. Pressure rises mark compressions or shocks at Earth; Dst falling through −50 nT marks a ring-current storm. Read them with GOES M/X, Bz and Kp — pressure alone is not a Zimbabwe TEC forecast.",
    insights: [
      ...insights,
      peakPressure != null
        ? `Peak dynamic pressure ${peakPressure.toFixed(1)} nPa — compare timing with solar-wind speed jumps and any Earth-directed CME on the Solar Activity tab.`
        : "No dynamic-pressure samples are available in this live window.",
      peakKp != null
        ? `Paired peak Kp ${peakKp.toFixed(1)} — open the Kp bars and Zimbabwe VTEC/S4 when Dst and pressure move together.`
        : "Paired Kp is unavailable in this live window.",
    ],
    bullets: [
      trough != null
        ? `Most negative Dst in this live window is ${Math.round(trough)} nT${trough <= -50 ? " — storm-level ring current." : "."}`
        : "No Dst samples are available in this live window.",
      peakPressure != null
        ? `Peak dynamic pressure is ${peakPressure.toFixed(1)} nPa.`
        : "No dynamic-pressure samples are available in this live window.",
      "Zimbabwe impact: when Dst is depressed and Bz was south, check CORS network-mean VTEC and S4 in the same UTC window. Quiet Dst with only a pressure blip usually leaves mid-latitude GNSS largely unaffected.",
    ],
  };
}

export default function HeliosphericMonitorStack({ only, showWindBz = false }: { only?: "kp"; showWindBz?: boolean } = {}) {
  const [data, setData] = useState<HeliosphericMonitorResponse | null>(null);
  const [brief, setBrief] = useState<SolarBriefResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const overviewRef = useRef<HTMLDivElement>(null);
  useAutoOpenOnView(overviewRef, overviewOpen, setOverviewOpen);

  useEffect(() => {
    let cancelled = false;
    const loadBrief = () => {
      getSolarBrief()
        .then((payload) => {
          if (cancelled) return;
          setBrief((current) => {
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
          /* Keep last good brief; interpretation states unavailable when null. */
        });
    };
    loadBrief();
    const briefTimer = window.setInterval(loadBrief, 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(briefTimer);
    };
  }, [retry]);

  useEffect(() => {
    let cancelled = false;
    let attempt = 0;
    let inFlight = false;
    const cached = peekHeliosphericMonitor();
    if (cached) {
      setData(cached);
      setLoading(false);
      setError(null);
    } else {
      setLoading(true);
    }

    const load = () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      attempt += 1;
      getHeliosphericMonitor(retry > 0, attempt > 1)
        .then((payload) => {
          if (cancelled) return;
          setData(payload);
          setError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          // One automatic retry — first paint often races timelines/EKF and
          // used to surface a permanent "API … timed out" card.
          if (attempt < 2) {
            window.setTimeout(() => {
              if (!cancelled) load();
            }, 600);
            return;
          }
          setError("The heliospheric monitor could not reach the data service. Check the connection and retry.");
          if (!peekHeliosphericMonitor()) setData(null);
        })
        .finally(() => {
          inFlight = false;
          if (!cancelled && (attempt >= 2 || peekHeliosphericMonitor())) {
            setLoading(false);
          }
        });
    };

    load();
    const timer = window.setInterval(() => { if (!document.hidden) load(); }, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [retry]);

  const protonDatasets = useMemo(() => {
    const series = data?.protons.series ?? {};
    return Object.entries(series).map(([energy, values]) => ({
      label: energy,
      data: values,
      color: PROTON_COLORS[energy] ?? "#94a3b8",
      fill: true,
    }));
  }, [data]);

  const protonEdu = useMemo(() => {
    if (!data?.protons) return null;
    const channel =
      data.protons.series?.[">=10 MeV"]
      ?? data.protons.series?.["≥10 MeV"]
      ?? Object.values(data.protons.series ?? {})[0];
    const epochs = seriesEpochsFromApi(
      data.protons.labels,
      data.protons.epoch_ms,
      data.protons.times,
    );
    if (!channel || !epochs) return null;
    const samples = epochs.flatMap((time, index) => {
      const value = channel[index];
      return time != null && Number.isFinite(time) && value != null && Number.isFinite(value) && value > 0
        ? [{ time, value }]
        : [];
    });
    return buildSolarWindEducationalAnnotations({ proton: samples });
  }, [data]);

  const overview = analyzeHeliosphericOverview();
  const feedRevision = data?.updated_utc ?? `${data?.protons.labels.length ?? 0}:${data?.imf.labels.length ?? 0}`;
  const windBzBlock = useMemo(() => analyzeSolarWindPanel(data, brief), [data, brief]);
  const imfBlock = useMemo(() => analyzeImfPanel(data), [data]);
  const windCombined: ChartAnalysisBlock = useMemo(() => {
    const insights = [
      ...(windBzBlock.insights ?? []),
      ...(imfBlock.insights ?? []),
      "Combined reading: elevated L1 speed plus sustained southward Bz is the usual precursor for Kp/Dst disturbance — then check Zimbabwe VTEC and S4. GOES M/X peaks alone do not prove this wind is flare ejecta.",
    ].filter((line, index, all) => Boolean(line) && all.indexOf(line) === index);
    return {
      lead: "Solar wind velocity with IMF Bz (GSM) on a shared UTC axis. Speed sets arrival energy; sustained southward Bz couples energy into Earth's magnetosphere. Cross-read GOES M/X, Kp/Dst and Zimbabwe TEC.",
      insights,
      bullets: [
        ...windBzBlock.bullets.slice(0, 2),
        ...imfBlock.bullets.slice(0, 2),
        "Zimbabwe impact: southward Bz lasting hours with elevated speed is the usual precursor window for ionospheric disturbance — check live TEC and S4 next.",
      ],
    };
  }, [windBzBlock, imfBlock]);
  const dstPressureBlock = useMemo(() => dstPressureAnalysis(data, brief), [data, brief]);
  const hasFeedErrors = Object.values(data?.errors ?? {}).some(Boolean);
  const retryFeeds = () => {
    setError(null);
    setLoading(true);
    setRetry(value => value + 1);
  };

  const panelAxis = useMemo(() => {
    if (!data) {
      return {
        protons: {} as ReturnType<typeof utcTimeAxisProps> & { xValues?: number[]; epochMs?: number[] },
        imf: {} as ReturnType<typeof utcTimeAxisProps> & { xValues?: number[]; epochMs?: number[] },
        solar_wind: {} as ReturnType<typeof utcTimeAxisProps> & { xValues?: number[]; epochMs?: number[] },
      };
    }
    const build = (
      labels: string[],
      epochMs?: (number | null)[],
      times?: string[],
    ) => {
      const epochs = seriesEpochsFromApi(labels, epochMs, times);
      if (!epochs) return {};
      const domain = sharedSampleTimeDomain([epochs]);
      if (!domain) return {};
      return {
        xValues: epochs,
        epochMs: epochs,
        ...utcTimeAxisProps(domain, {
          rangeHours: (domain.max - domain.min) / (60 * 60 * 1000),
        }),
      };
    };
    return {
      protons: build(data.protons.labels, data.protons.epoch_ms, data.protons.times),
      solar_wind: build(
        data.solar_wind.labels,
        data.solar_wind.epoch_ms,
        data.solar_wind.times,
      ),
    };
  }, [data]);

  if (only === "kp") {
    return (
      <div
        className="card"
        data-capture={data?.kp.labels.length ? "ready" : "loading"}
        style={{ background: "#07111c", color: "#e8eef5", padding: "1rem" }}
      >
        <div style={{ fontWeight: 700, marginBottom: "0.25rem" }}>
          GFZ / NOAA planetary Kp · observed & forecast
        </div>
        <div style={{ fontSize: "0.75rem", color: "#8aa0b3", marginBottom: "0.7rem", lineHeight: 1.4 }}>
          NOAA planetary K-index forecast · observed (green) · estimated (amber) · predicted (cyan) · Kyoto Dst (white line, right axis) · time axis UTC
        </div>
        {hasFeedErrors && (
          <div className="banner banner-warn" role="status" style={{ marginBottom: "0.7rem" }}>
            NOAA feeds are temporarily unreachable. Cached observations are shown where available.
            <button type="button" className="btn btn-secondary" onClick={retryFeeds} disabled={loading} style={{ marginLeft: "0.65rem" }}>
              Retry NOAA feeds
            </button>
          </div>
        )}
        {data && data.kp.labels.length > 0 ? (
          <>
            <HeliosphericKpBars
              labels={data.kp.labels}
              times={data.kp.times}
              epochMs={data.kp.epoch_ms}
              observed={data.kp.observed}
              estimated={data.kp.estimated}
              predicted={data.kp.predicted}
              dst={data.dst?.dst}
              dstLabels={data.dst?.labels}
              dstTimes={data.dst?.times}
              dstEpochMs={data.dst?.epoch_ms}
            />
            <SymhRingCurrentChart
              dst={data.dst?.dst}
              labels={data.dst?.labels}
              times={data.dst?.times}
              epochMs={data.dst?.epoch_ms}
            />
          </>
        ) : (
          <div className="banner banner-info">
            {loading ? "Loading live Kp…" : "Kp forecast unavailable. NOAA has not returned recent or cached observations."}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
      <div
        ref={overviewRef}
        role="button"
        tabIndex={0}
        aria-expanded={overviewOpen}
        aria-label="Heliospheric monitor overview"
        onClick={() => setOverviewOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setOverviewOpen((value) => !value);
          }
        }}
        style={{ cursor: "pointer" }}
      >
        <SwSectionBanner
          icon="🛰️"
          title="Heliospheric Monitor · L1 & GOES"
          tone={error ? "warn" : loading ? "warn" : data ? "ok" : "off"}
          meta={
            <span>
              {error
                ? "Feed issue"
                : loading
                  ? "Loading"
                  : data
                    ? hasFeedErrors ? "Partial · NOAA feeds delayed" : "Live Data · NOAA SWPC"
                    : "Unavailable"}
              {" · "}
              {overviewOpen ? "Hide chain explanation" : "Click for Sun→Earth chain"}
            </span>
          }
        />
        <div style={{ fontSize: "0.78rem", color: "var(--text-muted)", lineHeight: 1.5, marginTop: "0.55rem" }}>
          GOES protons, IMF and solar wind at L1, then NOAA Kp — live SWPC only. Click a panel
          for the scientist's reading: Earth-facing flare, then CME direction, then speed and Bz,
          then Kp, then what that means for Zimbabwe TEC.
        </div>
        {overviewOpen && (
          <ChartAnalysisBox
            key={`overview:${feedRevision}`}
            block={overview}
            title="How to read this timeline stack"
            afterLeadTitle="Scientific interpretation · Zimbabwe impact"
          />
        )}
      </div>

      {loading && <div className="banner banner-info">Loading NOAA heliospheric timelines…</div>}
      {showWindBz && data && (
        <AnalysisExplainPanel
          analysis={windCombined}
          label="Solar wind velocity and IMF Bz"
          revision={`wind-bz:${feedRevision}:${data.solar_wind.labels.length}:${data.imf.labels.length}`}
        >
          <SolarWindBzComparison data={data} brief={brief} />
        </AnalysisExplainPanel>
      )}
      {showWindBz && data && (
        <AnalysisExplainPanel
          analysis={dstPressureBlock}
          label="Dst and solar-wind pressure"
          revision={`dst-psw:${feedRevision}:${data.dst?.labels.length ?? 0}`}
        >
          <DstPressureComparison data={data} brief={brief} />
        </AnalysisExplainPanel>
      )}
      {error && !loading && <div className="banner banner-warn">{error}</div>}
      {hasFeedErrors && (
        <div className="banner banner-warn" role="status">
          One or more NOAA feeds are temporarily unreachable. Showing last successfully received observations where available; timestamps are observation times.
          <button type="button" className="btn btn-secondary" onClick={retryFeeds} disabled={loading} style={{ marginLeft: "0.65rem" }}>
            Retry NOAA feeds
          </button>
        </div>
      )}

      {!loading && data && (
        <>
          <PanelShell
            title="GOES proton flux"
            subtitle="Integral channels · last ~3 days · pfu (particles cm⁻² s⁻¹ sr⁻¹)"
            analysis={analyzeHeliosphericPanel("protons", data, brief)}
            revision={`protons:${feedRevision}:${data.protons.labels.length}`}
          >
            {data.protons.labels.length > 0 ? (
              <>
                <LineChart
                  labels={data.protons.labels}
                  datasets={protonDatasets}
                  yLabel="Proton flux (pfu)"
                  height={320}
                  toggleableLegend
                  pointCallout={protonEdu?.byKey.proton?.callout}
                  highlightedWindow={protonEdu?.protonRiseWindow ?? undefined}
                  {...panelAxis.protons}
                />
                {protonEdu?.byKey.proton && (
                  <p style={{ margin: "0.45rem 0 0", color: "#facc15", fontSize: "0.82rem", lineHeight: 1.45 }}>
                    → {SOLAR_WIND_EDU_TEXT.ionRiseShock}
                  </p>
                )}
              </>
            ) : (
              <div className="banner banner-info">
                Proton flux unavailable. NOAA has not returned recent or cached observations.
              </div>
            )}
          </PanelShell>

          <PanelShell
            title="Interplanetary magnetic field near Sun–Earth L1"
            subtitle="RTSW magnetometer · Bt magnitude · GSM By / Bz · nT"
            analysis={analyzeHeliosphericPanel("imf", data, brief)}
            revision={`imf:${feedRevision}:${data.imf.labels.length}`}
          >
            {data.imf.labels.length > 0 ? (
              <InterplanetaryMagneticFieldChart data={data.imf} />
            ) : (
              <div className="banner banner-info">
                IMF series unavailable. NOAA has not returned recent or cached observations.
              </div>
            )}
          </PanelShell>

          <PanelShell
            title="Solar wind near Sun–Earth L1"
            subtitle="RTSW plasma · proton speed · density · temperature"
            analysis={analyzeHeliosphericPanel("solar_wind", data, brief)}
            revision={`solar-wind:${feedRevision}:${data.solar_wind.labels.length}`}
          >
            {data.solar_wind.labels.length > 0 ? (() => {
              const speeds = data.solar_wind.speed.filter((v): v is number => v != null && Number.isFinite(v));
              const dMin = speeds.length ? Math.min(...speeds) : 400;
              const dMax = speeds.length ? Math.max(...speeds) : 550;
              return (
              <LineChart
                labels={data.solar_wind.labels}
                yLabel="Speed (km/s)"
                secondaryYLabel="Density (cm⁻³)"
                tertiaryYLabel="Proton temp. (K)"
                height={220}
                toggleableLegend
                ySuggestedMin={Math.max(200, Math.floor(Math.min(dMin, 400) / 20) * 20 - 20)}
                ySuggestedMax={Math.ceil(Math.max(dMax, 600, 500) / 20) * 20}
                datasets={[
                  {
                    label: "Speed",
                    data: data.solar_wind.speed,
                    color: "#eab308",
                    fill: true,
                    yAxisId: "y",
                  },
                  {
                    label: "Density",
                    data: data.solar_wind.density ?? data.solar_wind.speed.map(() => null),
                    color: "#38bdf8",
                    yAxisId: "y2",
                  },
                  {
                    label: "Proton Temp.",
                    data: data.solar_wind.temperature ?? data.solar_wind.speed.map(() => null),
                    color: "#f97316",
                    yAxisId: "y3",
                  },
                ]}
                thresholds={[
                  {
                    value: 500,
                    label: "Fast stream (500 km/s)",
                    color: "#ff8c00",
                    fillAbove: true,
                  },
                ]}
                {...panelAxis.solar_wind}
              />
              );
            })() : (
              <div className="banner banner-info">
                Solar-wind plasma unavailable. NOAA has not returned recent or cached observations.
              </div>
            )}
          </PanelShell>

          <PanelShell
            title="GFZ / NOAA planetary Kp · observed & forecast"
            subtitle="NOAA planetary K-index forecast · observed (green) · estimated (amber) · predicted (cyan) · Kyoto Dst (white line, right axis) · live hourly Dst ring current plotted underneath · time axis UTC"
            analysis={analyzeHeliosphericPanel("kp", data, brief)}
            revision={`kp:${feedRevision}:${data.kp.labels.length}`}
          >
            {data.kp.labels.length > 0 ? (
              <>
                <HeliosphericKpBars
                  labels={data.kp.labels}
                  times={data.kp.times}
                  epochMs={data.kp.epoch_ms}
                  observed={data.kp.observed}
                  estimated={data.kp.estimated}
                  predicted={data.kp.predicted}
                  dst={data.dst?.dst}
                  dstLabels={data.dst?.labels}
                  dstTimes={data.dst?.times}
                  dstEpochMs={data.dst?.epoch_ms}
                />
                <SymhRingCurrentChart
                  dst={data.dst?.dst}
                  labels={data.dst?.labels}
                  times={data.dst?.times}
                  epochMs={data.dst?.epoch_ms}
                />
              </>
            ) : (
              <div className="banner banner-info">
                Kp forecast unavailable. NOAA has not returned recent or cached observations.
              </div>
            )}
          </PanelShell>

          <div style={{ fontSize: "0.65rem", color: "var(--text-muted)", lineHeight: 1.5 }}>
            Source: {data.source}
            {data.updated_utc
              ? ` · Updated ${data.updated_utc.replace("T", " ").replace("Z", " UTC")}`
              : ""}
            {" · Inspired by "}
            <a
              href="https://spaceweather.knmi.nl/"
              target="_blank"
              rel="noreferrer"
              style={{ color: "var(--accent)" }}
              onClick={(event) => event.stopPropagation()}
            >
              KNMI Space Weather
            </a>
          </div>
        </>
      )}
    </div>
  );
}
