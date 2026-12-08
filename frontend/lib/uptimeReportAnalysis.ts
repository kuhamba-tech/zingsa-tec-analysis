import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import type { StationUptimeAnalysis } from "./types";

export function analyzeUptimeOverview(analysis: StationUptimeAnalysis, scopeLabel: string): ChartAnalysisBlock {
  return {
    lead: `This Station Uptime report summarises archived CORS availability for ${scopeLabel}. Uptime gaps mean missing TEC/scintillation samples and weaker GNSS products — it is an operations report, not a geomagnetic storm forecast.`,
    bullets: [
      `Network/station online share ${analysis.online_pct.toFixed(1)}% · offline ${analysis.offline_pct.toFixed(1)}% · unknown ${analysis.unknown_pct.toFixed(1)}% across ${analysis.samples} samples.`,
      `Logged outages ≥${analysis.outage_min_minutes ?? 10} min: ${analysis.outage_events}. Short drops excluded from that count: ${analysis.short_drops ?? 0}.`,
      `Archive bucket ${analysis.bucket_minutes} min · timeline points ${analysis.timeline.length} · stations in table ${analysis.stations.length}.`,
      "Zimbabwe impact: low uptime at key CORS sites thins the national TEC map and can degrade regional RTK/NTRIP confidence even when space weather is quiet.",
    ],
  };
}

export function analyzeUptimeTimeline(
  analysis: StationUptimeAnalysis,
  scopeLabel: string,
  periodLabel: string,
): ChartAnalysisBlock {
  const values = analysis.timeline
    .map((point) => point.online_pct)
    .filter((value): value is number => value != null && Number.isFinite(value));
  const latest = values.at(-1) ?? null;
  const floor = values.length ? Math.min(...values) : null;
  const peak = values.length ? Math.max(...values) : null;
  return {
    lead: `Uptime over time for ${scopeLabel} across ${periodLabel}. Each point is the online percentage inside an archive bucket.`,
    bullets: [
      values.length
        ? `Latest online share ${latest?.toFixed(1)}% · range ${floor?.toFixed(1)}–${peak?.toFixed(1)}% across ${values.length} buckets.`
        : "No timeline samples are available for this uptime window.",
      `Outages counted at ≥${analysis.outage_min_minutes ?? 10} minutes: ${analysis.outage_events}.`,
      "Zimbabwe impact: sustained dips below ~95% online reduce the reliability of live TEC and scintillation products used in Space Weather Reports.",
    ],
  };
}

export function analyzeUptimeUpDown(
  analysis: StationUptimeAnalysis,
  scopeLabel: string,
): ChartAnalysisBlock {
  return {
    lead: `Sites up vs down for ${scopeLabel}. Stacked bars show how many sites (or samples) were online versus offline in each archive bucket — clearer than a percentage line alone for spotting outages.`,
    bullets: [
      `Online share ${analysis.online_pct.toFixed(1)}% with ${analysis.outage_events} outage event${analysis.outage_events === 1 ? "" : "s"} in this window.`,
      `${analysis.short_drops ?? 0} shorter drops were recorded but are below the outage listing threshold.`,
      "Zimbabwe impact: clustered offline bars across many stations point to a network or backhaul issue; a single-station stack points to a local receiver or NTRIP problem.",
    ],
  };
}

export function analyzeUptimeOutages(
  analysis: StationUptimeAnalysis,
  periodLabel: string,
): ChartAnalysisBlock {
  const intervals = analysis.outage_intervals ?? [];
  const sites = new Set(intervals.map((row) => row.station_code)).size;
  const longest = intervals.reduce<(typeof intervals)[number] | null>((best, row) => {
    const duration = row.duration_min ?? 0;
    const bestDuration = best?.duration_min ?? -1;
    return duration > bestDuration ? row : best;
  }, null);
  return {
    lead: `Outage durations for ${periodLabel}. Listed intervals are offline periods of ${analysis.outage_min_minutes ?? 10} minutes or more — the same rule as CORS Slack alerts.`,
    bullets: [
      intervals.length
        ? `${intervals.length} logged outage${intervals.length === 1 ? "" : "s"} across ${sites} site${sites === 1 ? "" : "s"}.`
        : "No outages at or above the listing threshold in this window.",
      longest
        ? `Longest listed interval: ${longest.station_code.toUpperCase()} · ${longest.duration_min ?? "—"} min starting ${longest.started_at.replace("T", " ").slice(0, 16)} UTC${longest.ongoing ? " (still offline)" : ""}.`
        : "No longest-outage station can be named yet.",
      `${analysis.short_drops ?? 0} shorter drops are excluded from this list.`,
      "Zimbabwe impact: prolonged outages at backbone CORS sites create holes in the national TEC/scintillation picture used by Space Weather Reports and GNSS users.",
    ],
  };
}
