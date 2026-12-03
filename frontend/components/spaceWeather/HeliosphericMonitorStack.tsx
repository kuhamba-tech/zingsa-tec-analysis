"use client";

import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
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
  alignTimeDomain,
  seriesEpochsFromApi,
  sharedTimeDomain,
  utcTimeAxisProps,
} from "@/lib/chartTimeAxis";
import {
  analyzeHeliosphericOverview,
  analyzeHeliosphericPanel,
  type HeliosphericPanelId,
} from "@/lib/heliosphericChartAnalysis";
import {
  buildSolarWindEducationalAnnotations,
  SOLAR_WIND_EDU_TEXT,
} from "@/lib/solarWindEducationalAnnotations";
import type { HeliosphericMonitorResponse } from "@/lib/types";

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
  panelId,
  selected,
  onToggle,
  children,
  analysis,
}: {
  title: string;
  subtitle: string;
  panelId: HeliosphericPanelId;
  selected: boolean;
  onToggle: (id: HeliosphericPanelId) => void;
  children: ReactNode;
  analysis: ReturnType<typeof analyzeHeliosphericPanel>;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onToggle(panelId);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={selected}
      aria-label={title}
      onClick={() => onToggle(panelId)}
      onKeyDown={onKeyDown}
      style={{
        background: selected ? "rgba(22, 139, 210, 0.12)" : "#0a1929",
        border: `1px solid ${selected ? "var(--accent)" : "var(--border)"}`,
        borderRadius: 10,
        padding: "0.85rem 0.9rem 0.55rem",
        cursor: "pointer",
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: "0.12rem", letterSpacing: "0.02em" }}>{title}</div>
      <div style={{ fontSize: "0.7rem", color: "#ffffff", marginBottom: "0.55rem" }}>
        {subtitle}
      </div>
      {children}
      <div style={{ fontSize: "0.72rem", color: "var(--accent)", marginTop: "0.45rem", fontWeight: 700 }}>
        {selected ? "Hide explanation" : "What does this graph mean?"}
      </div>
      {selected && (
        <ChartAnalysisBox
          block={analysis}
          title="What does this graph mean?"
          afterLeadTitle="Scientific interpretation"
        />
      )}
    </div>
  );
}

export default function HeliosphericMonitorStack({ only, showWindBz = false }: { only?: "kp"; showWindBz?: boolean } = {}) {
  const [data, setData] = useState<HeliosphericMonitorResponse | null>(null);
  const [brief, setBrief] = useState<SolarBriefResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<HeliosphericPanelId | null>(null);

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

  const toggle = (id: HeliosphericPanelId) => {
    setSelected((prev) => (prev === id ? null : id));
  };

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

  const overviewOpen = selected === "overview";
  const overview = analyzeHeliosphericOverview();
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
      const domain =
        sharedTimeDomain([epochs]) ??
        alignTimeDomain(epochs[0], epochs[epochs.length - 1]);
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
        role="button"
        tabIndex={0}
        aria-expanded={overviewOpen}
        aria-label="Heliospheric monitor overview"
        onClick={() => toggle("overview")}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            toggle("overview");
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
        {overviewOpen && <ChartAnalysisBox block={overview} title="How to read this timeline stack" />}
      </div>

      {loading && <div className="banner banner-info">Loading NOAA heliospheric timelines…</div>}
      {showWindBz && data && <SolarWindBzComparison data={data} brief={brief} />}
      {showWindBz && data && <DstPressureComparison data={data} brief={brief} />}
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
            panelId="protons"
            selected={selected === "protons"}
            onToggle={toggle}
            analysis={analyzeHeliosphericPanel("protons", data, brief)}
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
            panelId="imf"
            selected={selected === "imf"}
            onToggle={toggle}
            analysis={analyzeHeliosphericPanel("imf", data, brief)}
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
            panelId="solar_wind"
            selected={selected === "solar_wind"}
            onToggle={toggle}
            analysis={analyzeHeliosphericPanel("solar_wind", data, brief)}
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
            panelId="kp"
            selected={selected === "kp"}
            onToggle={toggle}
            analysis={analyzeHeliosphericPanel("kp", data, brief)}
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
