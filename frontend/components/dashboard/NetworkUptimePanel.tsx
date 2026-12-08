"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getStations,
  getStationStatusEvents,
  getStationActivity,
  getStationUptimeAnalysis,
  getSpaceWeather,
  getTecHeatmap,
} from "@/lib/api";
import LineChart from "@/components/charts/LineChart";
import UptimeMonitoringPanel from "./UptimeMonitoringPanel";
import NetworkUpDownChart from "@/components/charts/NetworkUpDownChart";
import SiteAvailabilityRibbon from "@/components/charts/SiteAvailabilityRibbon";
import StationActivityBoard from "@/components/charts/StationActivityBoard";
import StationStatusBarChart from "@/components/charts/StationStatusBarChart";
import AnalysisExplainPanel from "@/components/spaceWeather/AnalysisExplainPanel";
import CorsMapWithLayers, { BASE_MAP_LAYERS } from "@/components/maps/CorsMapWithLayers";
import { analyzeStationUptime } from "@/lib/dashboardChartAnalysis";
import {
  analyzeUptimeOutages,
  analyzeUptimeOverview,
  analyzeUptimeTimeline,
  analyzeUptimeUpDown,
} from "@/lib/uptimeReportAnalysis";
import { downloadStationDowntimePdf, downloadUptimeReportPdf } from "@/lib/reportPdf";
import { countLiveStationStatuses } from "@/lib/liveStationStatus";
import { peekStations } from "@/lib/stationsStore";
import { mergeTecHeatmapWithStations } from "@/lib/tecHeatmapMerge";
import type {
  Station,
  StationActivityBoard as StationActivityPayload,
  StationStatusEvent,
  StationUptimeAnalysis,
  TecHeatmapResponse,
} from "@/lib/types";

export type UptimeRangeKey = "1d" | "1w" | "1m" | "1y";
type UptimeTab = "overview" | "events" | "details" | "incidents" | "reports";

const RANGES: { key: UptimeRangeKey; label: string; hours: number; yLabel: string }[] = [
  { key: "1d", label: "1 day", hours: 24, yLabel: "% online (1 day)" },
  { key: "1w", label: "1 week", hours: 168, yLabel: "% online (1 week)" },
  { key: "1m", label: "1 month", hours: 720, yLabel: "% online (1 month)" },
  { key: "1y", label: "1 year", hours: 8760, yLabel: "% online (1 year)" },
];

export function uptimeRangeIndex(key: string | null | undefined): number {
  const idx = RANGES.findIndex((r) => r.key === key);
  return idx >= 0 ? idx : 1;
}

export function uptimeRangeKey(index: number): UptimeRangeKey {
  return RANGES[index]?.key ?? "1w";
}

function downloadCsv(filename: string, rows: string[][]) {
  const body = rows
    .map((row) =>
      row
        .map((cell) => {
          const s = String(cell ?? "");
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(","),
    )
    .join("\n");
  const blob = new Blob([body], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatPeriodLabel(hours: number): string {
  return RANGES.find((r) => r.hours === hours)?.label ?? `${hours}h`;
}

function stationKey(code: string): string {
  return code.toLowerCase().replace(/_+$/, "");
}

function formatDurationMin(minutes: number): string {
  if (minutes < 60) return `${minutes.toFixed(0)} min`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function eventTone(eventType: string, status: string): string {
  if (eventType === "site_down" || (eventType === "status_change" && status === "offline")) {
    return "#ff4444";
  }
  if (eventType === "site_up" || (eventType === "status_change" && status === "online")) {
    return "#00ff88";
  }
  if (eventType === "connection_lost") return "#ff8c00";
  return "var(--text)";
}

export default function NetworkUptimePanel({
  initialRangeKey = "1w",
  onRangeKeyChange,
  title = "Network Uptime Analysis",
}: {
  /** 1d / 1w / 1m / 1y — used by Reports → Station Uptime deep links. */
  initialRangeKey?: UptimeRangeKey | string;
  onRangeKeyChange?: (key: UptimeRangeKey) => void;
  title?: string;
}) {
  const [rangeIdx, setRangeIdx] = useState(() => uptimeRangeIndex(initialRangeKey)); // default 1 week
  const [station, setStation] = useState(""); // "" = whole network
  const [mapStations, setMapStations] = useState<Station[]>(() => peekStations());
  const [stationsLoading, setStationsLoading] = useState(true);
  const [ntripProbedAt, setNtripProbedAt] = useState<string | null>(null);
  const [tecHeatmap, setTecHeatmap] = useState<TecHeatmapResponse | null>(null);
  const [riskLevel, setRiskLevel] = useState("N/A");
  const [analysis, setAnalysis] = useState<StationUptimeAnalysis | null>(null);
  const [analysisTime, setAnalysisTime] = useState(0);
  const [downtimeExport, setDowntimeExport] = useState<"idle" | "saving" | "failed">("idle");
  const [activity, setActivity] = useState<StationActivityPayload | null>(null);
  const [events, setEvents] = useState<StationStatusEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<UptimeTab>("overview");
  const loadGeneration = useRef(0);

  useEffect(() => {
    setRangeIdx(uptimeRangeIndex(initialRangeKey));
  }, [initialRangeKey]);

  const selectRange = (index: number) => {
    setRangeIdx(index);
    onRangeKeyChange?.(uptimeRangeKey(index));
  };

  const range = RANGES[rangeIdx] ?? RANGES[1];
  const liveCounts = useMemo(() => countLiveStationStatuses(mapStations), [mapStations]);
  const displayHeatmap = useMemo(
    () => mergeTecHeatmapWithStations(tecHeatmap, mapStations),
    [tecHeatmap, mapStations],
  );

  const loadStations = useCallback(async () => {
    setStationsLoading(true);
    try {
      const [catalog, heatmap, sw] = await Promise.all([
        getStations(false),
        getTecHeatmap(0.05, true).catch(() => null),
        getSpaceWeather().catch(() => null),
      ]);
      setMapStations(catalog);
      if (heatmap) setTecHeatmap(heatmap);
      if (sw?.gnss_risk) setRiskLevel(sw.gnss_risk);
      const probed = catalog.find((s) => s.ntrip_probed_at)?.ntrip_probed_at ?? null;
      setNtripProbedAt(probed);
    } catch {
      /* keep last-good markers */
    } finally {
      setStationsLoading(false);
    }
  }, []);

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setLoading(true);
    setError(null);
    const stationArg = station || undefined;
    let activityOk = false;
    try {
      const board = await getStationActivity(range.hours, stationArg);
      if (generation !== loadGeneration.current) return;
      setActivity(board);
      activityOk = true;
    } catch (err) {
      if (generation !== loadGeneration.current) return;
      setActivity(null);
      setError(err instanceof Error ? err.message : "Failed to load station activity");
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
    try {
      const requestedAt = Date.now();
      const [analysisResult, eventsResult] = await Promise.allSettled([
        getStationUptimeAnalysis(range.hours, stationArg),
        getStationStatusEvents(range.hours, stationArg),
      ]);
      if (generation !== loadGeneration.current) return;
      setAnalysis(analysisResult.status === "fulfilled" ? analysisResult.value : null);
      setAnalysisTime(requestedAt);
      setEvents(eventsResult.status === "fulfilled" ? eventsResult.value.slice(-20).reverse() : []);
      if (!activityOk && analysisResult.status === "rejected") {
        const reason = analysisResult.reason;
        setError(reason instanceof Error ? reason.message : "Failed to load uptime archive");
      }
    } catch {
      /* The activity board is already on screen. */
    }
  }, [range.hours, station]);

  useEffect(() => {
    void loadStations();
  }, [loadStations]);

  useEffect(() => {
    void load();
  }, [load]);

  const stationOptions = useMemo(() => {
    if (mapStations.length > 0) {
      return [...mapStations]
        .map((s) => ({
          station_code: stationKey(s.code),
          station_name: s.name,
        }))
        .sort((a, b) => a.station_code.localeCompare(b.station_code));
    }
    const rows = analysis?.stations ?? [];
    return [...rows].sort((a, b) => a.station_code.localeCompare(b.station_code));
  }, [analysis?.stations, mapStations]);

  const timelineLabels = useMemo(
    () => (analysis?.timeline ?? []).map((p) => p.time.slice(0, 16).replace("T", " ")),
    [analysis?.timeline],
  );
  const timelineValues = useMemo(
    () => (analysis?.timeline ?? []).map((p) => p.online_pct),
    [analysis?.timeline],
  );

  const scopeLabel = station
    ? (analysis?.station_name
        ? `${analysis.station_code?.toUpperCase()} — ${analysis.station_name}`
        : station.toUpperCase())
    : "Whole network";

  const handleMapStationSelect = (selected: Station | null) => {
    if (!selected) {
      setStation("");
      return;
    }
    setStation(stationKey(selected.code));
  };

  const handleExportTimeline = () => {
    if (!analysis?.timeline.length) return;
    const header = [
      "time_utc",
      "online_pct",
      "online_count",
      "offline_count",
      "unknown_count",
      "samples",
      "scope",
      "hours",
      "bucket_minutes",
    ];
    const scope = station || "network";
    const rows = analysis.timeline.map((p) => [
      p.time,
      String(p.online_pct),
      String(p.online_count),
      String(p.offline_count),
      String(p.unknown_count),
      String(p.samples),
      scope,
      String(analysis.hours),
      String(analysis.bucket_minutes),
    ]);
    downloadCsv(
      `cors-uptime-timeline-${scope}-${formatPeriodLabel(analysis.hours).replace(/\s+/g, "")}.csv`,
      [header, ...rows],
    );
  };

  const handleExportStations = () => {
    if (!analysis?.stations.length) return;
    const header = [
      "station_code",
      "station_name",
      "samples",
      "online_pct",
      "offline_pct",
      "unknown_pct",
      "hours",
    ];
    const rows = analysis.stations.map((r) => [
      r.station_code,
      r.station_name,
      String(r.samples),
      String(r.online_pct),
      String(r.offline_pct),
      String(r.unknown_pct),
      String(analysis.hours),
    ]);
    downloadCsv(
      `cors-uptime-stations-${formatPeriodLabel(analysis.hours).replace(/\s+/g, "")}.csv`,
      [header, ...rows],
    );
  };

  const handleExportPdf = async () => {
    if (!analysis) return;
    await downloadUptimeReportPdf(analysis, scopeLabel);
  };

  const canExportDowntime = analysis != null && analysis.samples > 0 && analysisTime > 0 && Boolean(station)
    && analysis.station_code?.toLowerCase().replace(/_+$/, "") === station.toLowerCase().replace(/_+$/, "")
    && analysis.hours === range.hours;

  const handleExportDowntime = async () => {
    if (!analysis || !canExportDowntime) return;
    setDowntimeExport("saving");
    try {
      await downloadStationDowntimePdf(analysis, analysisTime);
      setDowntimeExport("idle");
    } catch {
      setDowntimeExport("failed");
    }
  };

  const activityHasSamples = activity?.stations.some((row) => row.activity !== "no samples") ?? false;
  const hasAnyData =
    activityHasSamples ||
    (analysis?.samples ?? 0) > 0 ||
    (analysis?.timeline.length ?? 0) > 0 ||
    (analysis?.stations.some((r) => r.samples > 0) ?? false);

  return (
    <div className="card card-accent uptime-workspace">
      <div className="operations-chart-title">
        {title}
        {analysis ? ` · ${formatPeriodLabel(analysis.hours)}` : ""}
      </div>
      <p className="uptime-workspace-intro">
        Live operations, confirmed station events, incident history, and archived availability in one workspace.
      </p>
      <div className="uptime-tabs" role="tablist" aria-label="Station uptime report sections">
        {([
          ["overview", "Overview"],
          ["events", "Recent Events"],
          ["details", "Station Details"],
          ["incidents", "Incidents"],
          ["reports", "Reports"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`uptime-tab${activeTab === key ? " is-active" : ""}`}
            role="tab"
            aria-selected={activeTab === key}
            onClick={() => setActiveTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {(activeTab === "overview" || activeTab === "events" || activeTab === "incidents") && (
        <UptimeMonitoringPanel hours={range.hours} station={station} />
      )}
      <div className="uptime-controls">
        <label className="uptime-controls-label" htmlFor="uptime-station-select">Station</label>
        <select
          id="uptime-station-select"
          className="form-select uptime-station-select"
          value={station}
          onChange={(e) => setStation(e.target.value)}
        >
          <option value="">Whole network</option>
          {stationOptions.map((row) => (
            <option key={row.station_code} value={row.station_code}>
              {row.station_code.toUpperCase()} — {row.station_name}
            </option>
          ))}
        </select>
        <div className="uptime-controls-actions">
          {RANGES.map((r, i) => (
            <button
              key={r.key}
              type="button"
              className={`home-map-layer-btn${rangeIdx === i ? " is-active" : ""}`}
              onClick={() => selectRange(i)}
            >
              {r.label}
            </button>
          ))}
          <button type="button" className="home-map-layer-btn" onClick={() => void load()} disabled={loading}>
            Refresh
          </button>
          <button
            type="button"
            className="home-map-layer-btn"
            onClick={handleExportTimeline}
            disabled={!analysis?.timeline.length}
          >
            Export timeline CSV
          </button>
          <button
            type="button"
            className="home-map-layer-btn"
            onClick={handleExportStations}
            disabled={!analysis?.stations.length}
          >
            Export stations CSV
          </button>
          <button
            type="button"
            className="home-map-layer-btn"
            onClick={() => void handleExportPdf()}
            disabled={!analysis || !hasAnyData}
          >
            Save PDF
          </button>
        </div>
      </div>

      {activeTab === "reports" && <section className="uptime-tab-callout" aria-label="Station downtime report">
        <h3>Station Downtime and Data Availability Assessment</h3>
        <p>Choose a station and monitoring period to download a ZINGSA letterhead report with downtime records in CAT.</p>
        <button type="button" className="home-map-layer-btn"
          onClick={() => void handleExportDowntime()} disabled={!canExportDowntime || downtimeExport === "saving"}>
          {downtimeExport === "saving" ? "Preparing PDF…" : "Download downtime report PDF"}
        </button>
        {downtimeExport === "failed" && <p role="alert">The report could not be saved. Try the download again.</p>}
      </section>}

      {activity && activity.stations.length > 0 && (activeTab === "overview" || activeTab === "details" || activeTab === "reports") && (
        <div style={{ marginBottom: "1.25rem" }}>
          <div className="operations-chart-title" style={{ marginBottom: "0.5rem" }}>
            Station activity
          </div>
          <StationActivityBoard board={activity} />
        </div>
      )}

      {activeTab === "overview" && (
        <div className="uptime-tab-callout">
          <strong>Network operations overview</strong>
          <span>Live CORS map, monitoring health, active incidents, and current network availability.</span>
        </div>
      )}

      {(activeTab === "overview" || activeTab === "details") && <div className="home-cors-map-section" style={{ marginBottom: "1rem" }}>
        <CorsMapWithLayers
          stations={mapStations}
          height={480}
          riskLevel={riskLevel}
          liveCounts={liveCounts}
          ntripProbedAt={ntripProbedAt}
          stationsLoading={stationsLoading}
          heatmap={displayHeatmap}
          highlightCode={station || null}
          onStationSelect={handleMapStationSelect}
          layers={BASE_MAP_LAYERS}
        />
        {activeTab === "details" && <p className="uptime-tab-hint">Select a station marker to inspect live status, stream freshness, VTEC, and archived downtime.</p>}
      </div>}

      {loading && (
        <p style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>Loading uptime archive…</p>
      )}
      {error && <div className="banner banner-warn">{error}</div>}

      {!loading && !error && !hasAnyData && (
        <div className="banner banner-info">
          No status snapshots in the selected window yet. Uptime charts stay empty until the live
          NTRIP collector archives real station polls.
        </div>
      )}

      {analysis && hasAnyData && (activeTab === "overview" || activeTab === "reports" || activeTab === "incidents") && (
        <>
          {(activeTab === "overview" || activeTab === "reports") && (
            <AnalysisExplainPanel
              analysis={analyzeUptimeOverview(analysis, scopeLabel)}
              label="Station uptime overview"
              revision={`${analysis.hours}:${station || "network"}:${analysis.samples}:${analysis.online_pct}`}
              afterLeadTitle="Scientific interpretation · Zimbabwe operations"
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(9.5rem, 1fr))",
                  gap: "0.65rem",
                  marginBottom: "1rem",
                }}
              >
                <MetricCard label="Scope" value={scopeLabel} />
                <MetricCard
                  label={station ? "Station uptime" : "Network mean uptime"}
                  value={`${analysis.online_pct.toFixed(1)}%`}
                />
                {station && (
                  <MetricCard
                    label="Network mean (all sites)"
                    value={`${analysis.network_online_pct.toFixed(1)}%`}
                  />
                )}
                <MetricCard label="Offline share" value={`${analysis.offline_pct.toFixed(1)}%`} />
                <MetricCard label="Unknown share" value={`${analysis.unknown_pct.toFixed(1)}%`} />
                <MetricCard label="Samples" value={String(analysis.samples)} />
                <MetricCard
                  label={`Outages (≥${analysis.outage_min_minutes ?? 10} min)`}
                  value={String(analysis.outage_events)}
                />
                <MetricCard label="Short drops" value={String(analysis.short_drops ?? 0)} />
                <MetricCard label="Bucket" value={`${analysis.bucket_minutes} min`} />
              </div>
            </AnalysisExplainPanel>
          )}

          {timelineLabels.length > 0 && (activeTab === "overview" || activeTab === "reports") && (
            <AnalysisExplainPanel
              analysis={analyzeUptimeTimeline(analysis, scopeLabel, formatPeriodLabel(analysis.hours))}
              label="At-a-glance availability"
              revision={`${analysis.hours}:${station || "network"}:ribbon:${analysis.timeline.length}`}
              afterLeadTitle="Scientific interpretation · Zimbabwe operations"
            >
              <div style={{ marginBottom: "1.25rem" }}>
                <div className="operations-chart-title" style={{ marginBottom: "0.5rem" }}>
                  At-a-glance availability
                </div>
                <SiteAvailabilityRibbon
                  points={analysis.timeline}
                  label={station ? `${scopeLabel} uptime` : "Network uptime"}
                />
              </div>
            </AnalysisExplainPanel>
          )}

          {timelineLabels.length > 0 && activeTab === "reports" && (
            <AnalysisExplainPanel
              analysis={analyzeUptimeUpDown(analysis, scopeLabel)}
              label="Sites up versus down"
              revision={`${analysis.hours}:${station || "network"}:updown:${analysis.timeline.length}`}
              afterLeadTitle="Scientific interpretation · Zimbabwe operations"
            >
              <div style={{ marginBottom: "1.25rem" }}>
                <div className="operations-chart-title" style={{ marginBottom: "0.5rem" }}>
                  {station ? "Site up vs down (samples per bucket)" : "Sites up vs down (count per bucket)"}
                </div>
                <NetworkUpDownChart points={analysis.timeline} singleStation={Boolean(station)} />
                <p className="operations-source" style={{ marginTop: "0.45rem" }}>
                  Stacked bars show how many sites (or samples) were online vs offline in each archive
                  bucket — easier to spot outages than a percentage line alone.
                </p>
              </div>
            </AnalysisExplainPanel>
          )}

          {timelineLabels.length > 0 && activeTab === "reports" && (
            <AnalysisExplainPanel
              analysis={analyzeUptimeTimeline(analysis, scopeLabel, formatPeriodLabel(analysis.hours))}
              label="Uptime over time"
              revision={`${analysis.hours}:${station || "network"}:timeline:${analysis.online_pct}`}
              afterLeadTitle="Scientific interpretation · Zimbabwe operations"
            >
              <div style={{ marginBottom: "1.25rem" }}>
                <div className="operations-chart-title" style={{ marginBottom: "0.5rem" }}>
                  {station ? "Station uptime over time" : "Network uptime over time"}
                </div>
                <LineChart
                  labels={timelineLabels}
                  datasets={[
                    {
                      label: station ? "Station online %" : "Network online %",
                      data: timelineValues,
                      color: "#00ff88",
                      fill: true,
                    },
                  ]}
                  yLabel={range.yLabel}
                  height={260}
                />
                <p className="operations-source">
                  Source: archived station_status_snapshots · bucket {analysis.bucket_minutes} min ·{" "}
                  {analysis.timeline.length} points · {scopeLabel}
                </p>
              </div>
            </AnalysisExplainPanel>
          )}

          {analysis.stations.length > 0 && activeTab === "reports" && (
            <AnalysisExplainPanel
              analysis={analyzeStationUptime(analysis.stations, formatPeriodLabel(analysis.hours))}
              label="Per-station uptime"
              revision={`${analysis.hours}:stations:${analysis.stations.length}:${analysis.online_pct}`}
              afterLeadTitle="Scientific interpretation · Zimbabwe operations"
            >
              <div className="operations-chart-title" style={{ marginBottom: "0.5rem" }}>
                Per-station uptime ({formatPeriodLabel(analysis.hours)})
              </div>
              <StationStatusBarChart
                rows={analysis.stations}
                height={440}
                yLabel={`% of samples (${formatPeriodLabel(analysis.hours)})`}
              />
            </AnalysisExplainPanel>
          )}

          {(analysis.outage_intervals?.length ?? 0) > 0 && activeTab === "incidents" && (
            <AnalysisExplainPanel
              analysis={analyzeUptimeOutages(analysis, formatPeriodLabel(analysis.hours))}
              label="Outage durations"
              revision={`${analysis.hours}:outages:${analysis.outage_intervals!.length}`}
              afterLeadTitle="Scientific interpretation · Zimbabwe operations"
            >
              <div className="operations-chart-title" style={{ marginTop: "0.5rem", marginBottom: "0.5rem" }}>
                Outage durations ({formatPeriodLabel(analysis.hours)})
                {" · "}
                {analysis.outage_intervals!.length} logged
                {" · "}
                {new Set(analysis.outage_intervals!.map((r) => r.station_code)).size} sites
              </div>
              <p className="uptime-tab-hint" style={{ marginTop: 0 }}>
                Outages are periods offline for {analysis.outage_min_minutes ?? 10} minutes or more, the same rule as
                the CORS Slack alerts. {analysis.short_drops ?? 0} shorter drops are not listed.
              </p>
              <div className="uptime-report-table-scroll" role="region" aria-label="Outage durations" tabIndex={0}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem", marginBottom: "1rem" }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--border)" }}>
                    <th style={{ textAlign: "left", padding: "0.35rem 0.5rem" }}>Station</th>
                    <th style={{ textAlign: "left", padding: "0.35rem 0.5rem" }}>Went down (UTC)</th>
                    <th style={{ textAlign: "left", padding: "0.35rem 0.5rem" }}>Recovered (UTC)</th>
                    <th style={{ textAlign: "left", padding: "0.35rem 0.5rem" }}>Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.outage_intervals!.map((row) => (
                    <tr key={`${row.station_code}-${row.started_at}-${row.ended_at ?? "ongoing"}`} style={{ borderBottom: "1px solid rgba(36,77,115,0.35)" }}>
                      <td style={{ padding: "0.35rem 0.5rem" }}>{row.station_code.toUpperCase()}</td>
                      <td style={{ padding: "0.35rem 0.5rem", whiteSpace: "nowrap" }}>
                        {row.start_exact === false ? "Before " : ""}
                        {row.started_at.replace("T", " ").slice(0, 19)}
                      </td>
                      <td style={{ padding: "0.35rem 0.5rem", whiteSpace: "nowrap", color: row.ongoing ? "#ff8c00" : undefined }}>
                        {row.ongoing ? "Still offline" : row.ended_at?.replace("T", " ").slice(0, 19) ?? "—"}
                      </td>
                      <td style={{ padding: "0.35rem 0.5rem", fontWeight: 600 }}>
                        {row.start_exact === false ? "≥ " : ""}
                        {formatDurationMin(row.duration_min)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </AnalysisExplainPanel>
          )}

          {events.length > 0 && activeTab === "reports" && (
            <>
              <div className="operations-chart-title" style={{ marginTop: "1.25rem" }}>
                Recent status events ({formatPeriodLabel(analysis.hours)}
                {station ? ` · ${station.toUpperCase()}` : ""})
              </div>
              <div className="uptime-report-table-scroll" role="region" aria-label="Recent status events" tabIndex={0}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--border)" }}>
                    <th style={{ textAlign: "left", padding: "0.35rem 0.5rem" }}>Time (UTC)</th>
                    <th style={{ textAlign: "left", padding: "0.35rem 0.5rem" }}>Station</th>
                    <th style={{ textAlign: "left", padding: "0.35rem 0.5rem" }}>Event</th>
                    <th style={{ textAlign: "left", padding: "0.35rem 0.5rem" }}>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((ev, i) => (
                    <tr
                      key={`${ev.time}-${ev.station_code ?? "net"}-${i}`}
                      style={{ borderBottom: "1px solid rgba(36,77,115,0.35)" }}
                    >
                      <td style={{ padding: "0.35rem 0.5rem", whiteSpace: "nowrap" }}>
                        {ev.time.replace("T", " ").slice(0, 19)}
                      </td>
                      <td style={{ padding: "0.35rem 0.5rem" }}>
                        {ev.station_code?.toUpperCase() ?? "—"}
                      </td>
                      <td style={{ padding: "0.35rem 0.5rem", color: eventTone(ev.event_type, ev.status), fontWeight: 600 }}>
                        {ev.event_type.replace(/_/g, " ")}
                      </td>
                      <td style={{ padding: "0.35rem 0.5rem" }}>
                        {ev.message ?? `${ev.previous_status ?? "?"} → ${ev.status}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.55rem 0.7rem",
        background: "rgba(8, 28, 48, 0.45)",
      }}
    >
      <div style={{ fontSize: "0.68rem", color: "var(--text-muted)", textTransform: "uppercase" }}>
        {label}
      </div>
      <div style={{ fontSize: "0.95rem", fontWeight: 700, marginTop: "0.2rem", color: "var(--text)" }}>
        {value}
      </div>
    </div>
  );
}
