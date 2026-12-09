import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import { buildScientificBlock, seriesStats } from "./scientificIntelligence";
import { CYCLE_25_SCALE, DST_BEAT, KP_BEAT, TEC_BEAT, WIND_BEAT, ZIMBABWE_TRANSLATION } from "./scientistBulletin";
import type { GicTimelineBundle } from "@/components/dashboard/GicLiveTimelinePanel";
import type { StationUptimeRow, TimelinePoint } from "./types";

function fmt(v: number | null | undefined, digits = 1, suffix = ""): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "n/a";
  return `${v.toFixed(digits)}${suffix}`;
}

function mean(values: number[]): number | null {
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function validValues(points: TimelinePoint[]): number[] {
  return points.map((p) => p.v).filter((v): v is number => v != null && Number.isFinite(v));
}

function peakPoint(points: TimelinePoint[]): { t: string; v: number } | null {
  let best: { t: string; v: number } | null = null;
  for (const p of points) {
    if (p.v == null || !Number.isFinite(p.v)) continue;
    if (!best || p.v > best.v) best = { t: p.t, v: p.v };
  }
  return best;
}

function troughPoint(points: TimelinePoint[]): { t: string; v: number } | null {
  let best: { t: string; v: number } | null = null;
  for (const p of points) {
    if (p.v == null || !Number.isFinite(p.v)) continue;
    if (!best || p.v < best.v) best = { t: p.t, v: p.v };
  }
  return best;
}

function dayKey(iso: string): string {
  return iso.slice(0, 10);
}

function dailyMax(points: TimelinePoint[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of points) {
    if (p.v == null || !Number.isFinite(p.v)) continue;
    const d = dayKey(p.t);
    out.set(d, Math.max(out.get(d) ?? -Infinity, p.v));
  }
  return out;
}

function dailyMin(points: TimelinePoint[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of points) {
    if (p.v == null || !Number.isFinite(p.v)) continue;
    const d = dayKey(p.t);
    out.set(d, Math.min(out.get(d) ?? Infinity, p.v));
  }
  return out;
}

function kpStormClass(kp: number): string {
  if (kp >= 9) return "G5 extreme storm";
  if (kp >= 8) return "G4 severe storm";
  if (kp >= 7) return "G3 strong storm";
  if (kp >= 6) return "G2 moderate storm";
  if (kp >= 5) return "G1 minor storm";
  if (kp >= 4) return "active";
  return "quiet";
}

function dstStormNote(dst: number): string {
  if (dst <= -200) return "intense ring-current storm";
  if (dst <= -100) return "moderate storm main phase";
  if (dst <= -50) return "weak storm / disturbed ring current";
  return "below storm threshold (−50 nT)";
}

function addCalendarDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function preStormRunUp(stormDate: string, daysBefore = 3): string[] {
  return Array.from({ length: daysBefore + 1 }, (_, i) => addCalendarDays(stormDate, -(daysBefore - i)));
}

function latestPoint(points: TimelinePoint[]): { t: string; v: number } | null {
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].v != null && Number.isFinite(points[i].v!)) {
      return { t: points[i].t, v: points[i].v! };
    }
  }
  return null;
}

export function analyzeKpDstTimeline(
  kpPoints: TimelinePoint[],
  dstPoints: TimelinePoint[],
  hasKpEkf: boolean,
  hasDstEkf: boolean,
): ChartAnalysisBlock {
  const kpPeak = peakPoint(kpPoints);
  const dstTrough = troughPoint(dstPoints);
  const latestKp = latestPoint(kpPoints);
  const latestDst = latestPoint(dstPoints);

  const bullets: string[] = [
    KP_BEAT,
    DST_BEAT,
    "Left axis is Kp. Right axis is Dst in nT. Solid lines are observed NOAA/SWPC values; dashed lines are the Extended Kalman Filter, for comparison only.",
  ];

  if (kpPeak) {
    bullets.push(
      `Highest Kp in this window: ${fmt(kpPeak.v)} on ${dayKey(kpPeak.t)} (${kpStormClass(kpPeak.v)}). Red/orange spikes on the left track geomagnetic disturbance at Earth.`,
    );
  }
  if (dstTrough) {
    bullets.push(
      `Most negative Dst: ${fmt(dstTrough.v, 0)} nT on ${dayKey(dstTrough.t)} — ${dstStormNote(dstTrough.v)}. Sharp negative dips on the right confirm ring-current storm main phase.`,
    );
  }

  if (kpPeak && kpPeak.v >= 5 && dstTrough) {
    const stormDay = dayKey(kpPeak.t);
    const kpDaily = dailyMax(kpPoints);
    const dstDaily = dailyMin(dstPoints);
    const window = preStormRunUp(stormDay);
    const runUp = window.map((date) => ` ${date}: Kp ${fmt(kpDaily.get(date) ?? null)}, Dst ${fmt(dstDaily.get(date) ?? null, 0)} nT`).join(";");
    bullets.push(`3 days before peak storm (Kp ${fmt(kpPeak.v)} on ${stormDay}):${runUp}. Kp and Dst should rise/fall together when a CME-driven storm arrives.`);
  }

  if (latestKp && latestDst) {
    bullets.push(
      `Latest sample: Kp ${fmt(latestKp.v)} (${kpStormClass(latestKp.v)}), Dst ${fmt(latestDst.v, 0)} nT — ${latestKp.v >= 5 || latestDst.v <= -50 ? "storm-level conditions in the most recent data." : "currently below classic storm thresholds in the latest bin."}`,
    );
  }

  if (hasKpEkf || hasDstEkf) {
    bullets.push(
      "Dashed EKF lines are the filter forecast for comparison only — storm watches and alarms follow observed Kp / Dst thresholds, not filter residuals.",
    );
  }

  const lead =
    kpPeak && kpPeak.v >= 5
      ? `Storm window: peak Kp ${fmt(kpPeak.v)} with Dst down to ${fmt(dstTrough?.v ?? null, 0)} nT. Write the driver (CME or coronal-hole stream) and whether Bz was south before calling a Zimbabwe impact.`
      : "Kp and Dst together. A storm sentence needs Kp at or above 5, or Dst through −50 nT, with southward Bz. Kp 4 stays 'active'.";

  return { lead, bullets };
}

export function analyzeKpTimeline(points: TimelinePoint[]): ChartAnalysisBlock {
  const peak = peakPoint(points);
  const latest = latestPoint(points);
  const vals = validValues(points);
  const stormSamples = vals.filter((value) => value >= 5).length;
  const bullets = [
    KP_BEAT,
    ZIMBABWE_TRANSLATION,
  ];
  if (peak) bullets.push(`Peak Kp ${fmt(peak.v)} on ${dayKey(peak.t)} — ${kpStormClass(peak.v)}.`);
  if (latest) bullets.push(`Latest Kp ${fmt(latest.v)} — ${kpStormClass(latest.v)}. Confirm operational effects with Dst, local S4/ROTI, TEC gradients, and receiver tracking quality.`);
  if (stormSamples) bullets.push(`${stormSamples} plotted sample${stormSamples === 1 ? "" : "s"} reached the Kp ≥ 5 storm threshold.`);
  return {
    lead: peak && peak.v >= 5 ? "Planetary Kp reaches storm level in this window. Confirm Bz and the Zimbabwe TEC trace before a local impact line." : "Planetary Kp stays below G1 in this window. Kp 4, if present, is active and is not a storm.",
    bullets,
  };
}

export function analyzeDstTimeline(points: TimelinePoint[]): ChartAnalysisBlock {
  const trough = troughPoint(points);
  const latest = latestPoint(points);
  const vals = validValues(points);
  const stormSamples = vals.filter((value) => value <= -50).length;
  const bullets = [
    DST_BEAT,
  ];
  if (trough) bullets.push(`Most negative Dst ${fmt(trough.v, 0)} nT on ${dayKey(trough.t)} — ${dstStormNote(trough.v)}.`);
  if (latest) bullets.push(`Latest Dst ${fmt(latest.v, 0)} nT. A single sharp point should be verified against neighbouring hourly samples and Kp before declaring a storm main phase.`);
  if (stormSamples) bullets.push(`${stormSamples} plotted sample${stormSamples === 1 ? "" : "s"} crossed the −50 nT storm threshold.`);
  return {
    lead: trough && trough.v <= -50 ? "The ring current is in a storm-level depression. Pair the time with southward Bz and with Kp before writing the main phase." : "Dst stays above the −50 nT storm threshold in this window.",
    bullets,
  };
}

export function analyzeF107Timeline(points: TimelinePoint[]): ChartAnalysisBlock {
  const vals = validValues(points);
  const peak = peakPoint(points);
  const latest = latestPoint(points);
  const bullets: string[] = [
    `F10.7 is the solar radio flux in sfu. It sets the weeks-long EUV background for Zimbabwe TEC. It does not prove a geomagnetic storm; that sentence still needs Kp and Dst. ${CYCLE_25_SCALE}`,
  ];
  if (peak && vals.length) {
    bullets.push(
      `Peak ${fmt(peak.v, 1)} sfu on ${dayKey(peak.t)}; window mean ${fmt(mean(vals), 1)} sfu. Values above ~150 sfu indicate an active Sun and higher baseline TEC over Zimbabwe.`,
    );
  }
  if (latest) {
    bullets.push(`Current flux ${fmt(latest.v, 1)} sfu (${dayKey(latest.t)}). Rising F10.7 over weeks raises average TEC; sudden storms still appear first on the Kp/Dst chart.`);
  }
  return {
    lead: "Solar radio flux. Use it for the background TEC level of the cycle, not for today's storm.",
    bullets,
  };
}

export function analyzeSolarWindTimeline(points: TimelinePoint[]): ChartAnalysisBlock {
  const vals = validValues(points);
  const peak = peakPoint(points);
  const latest = latestPoint(points);
  const stats = seriesStats(vals);
  const bullets: string[] = [
    WIND_BEAT,
  ];
  if (peak) {
    bullets.push(`Fastest wind in window: ${fmt(peak.v, 0)} km/s on ${dayKey(peak.t)}${peak.v >= 600 ? " — elevated; watch Kp/Dst for storm response within hours to days." : "."}`);
  }
  if (latest && vals.length) {
    const avg = mean(vals);
    bullets.push(
      `Latest ${fmt(latest.v, 0)} km/s vs window mean ${fmt(avg, 0)} km/s. Sustained high speed plus southward Bz (not shown here) drives Dst depression on the dual-axis chart.`,
    );
  }
  const insights = [
    latest
      ? `Latest solar-wind speed ${fmt(latest.v, 0)} km/s${stats.pctChange != null ? ` (${stats.pctChange >= 0 ? "+" : ""}${stats.pctChange.toFixed(1)}% vs window start)` : ""}.`
      : "No solar-wind speed samples in this window.",
    peak ? `Window peak ${fmt(peak.v, 0)} km/s on ${dayKey(peak.t)}.` : "Peak speed unavailable.",
    "Elevated speed alone does not produce a geomagnetic storm — southward IMF Bz persistence is required for efficient coupling.",
    "Zimbabwe impact remains unconfirmed until TEC/S4/CORS performance respond.",
  ];
  return buildScientificBlock({
    assessment: "Solar-wind speed at Earth. Name a coronal-hole stream or a CME shock, then read Bz.",
    insights,
    bullets,
    sections: {
      whatHappening: latest ? `Latest ${fmt(latest.v, 0)} km/s on ${dayKey(latest.t)}.` : "No samples.",
      whyHappening: WIND_BEAT,
      zimbabweImpact: ZIMBABWE_TRANSLATION,
      recommendations: "Pair this timeline with IMF Bz, Kp/Dst and Zimbabwe VTEC before changing operational posture.",
      confidence: vals.length ? `${vals.length} valid samples in window.` : "No valid samples.",
    },
    confidence: vals.length ? `Deterministic stats from ${vals.length} samples.` : "Insufficient data.",
  });
}

export function analyzeTecTimeline(points: TimelinePoint[]): ChartAnalysisBlock {
  const vals = validValues(points);
  const peak = peakPoint(points);
  const latest = latestPoint(points);
  const avg = mean(vals);
  const bullets: string[] = [
    TEC_BEAT,
    ZIMBABWE_TRANSLATION,
  ];
  if (peak && avg != null) {
    bullets.push(
      `Peak ${fmt(peak.v, 2)} TECU on ${dayKey(peak.t)}; mean ${fmt(avg, 2)} TECU. Compare spikes with Kp/Dst — storm-day TEC often rises when Kp ≥ 5.`,
    );
  }
  if (latest && avg != null) {
    const delta = latest.v - avg;
    bullets.push(
      `Latest ${fmt(latest.v, 2)} TECU (${delta >= 0 ? "+" : ""}${fmt(delta, 2)} vs window mean) on ${dayKey(latest.t)}.`,
    );
  }
  const insights = [
    latest && avg != null
      ? `Latest Zimbabwe network VTEC ${fmt(latest.v, 2)} TECU (${latest.v - avg >= 0 ? "+" : ""}${fmt(latest.v - avg, 2)} vs window mean ${fmt(avg, 2)} TECU).`
      : "Insufficient VTEC samples for a quantitative window summary.",
    peak ? `Window peak ${fmt(peak.v, 2)} TECU on ${dayKey(peak.t)}.` : "Peak VTEC unavailable.",
    "Do not label elevated absolute TEC as a storm without a local quiet-day baseline and supporting geomagnetic drivers.",
    "Distinguish ordinary daytime EUV rise from flare-time dayside response and later storm-time electrodynamics.",
  ];
  return buildScientificBlock({
    assessment:
      "Zimbabwe network VTEC. Write the UTC time, then say whether the change matches a flare, a later storm, or the ordinary daytime curve.",
    insights,
    bullets,
    sections: {
      whatHappening: latest ? `Latest ${fmt(latest.v, 2)} TECU on ${dayKey(latest.t)}.` : "No samples.",
      whyHappening: TEC_BEAT,
      zimbabweImpact: ZIMBABWE_TRANSLATION,
      recommendations: "Compare with Kp/Dst/Bz timing and station-level ROTI/S4 before advising GNSS users.",
      confidence: vals.length ? `${vals.length} valid VTEC samples.` : "No valid samples.",
    },
    confidence: vals.length ? `Deterministic stats from ${vals.length} samples.` : "Insufficient data.",
  });
}

export function analyzeS4Timeline(points: TimelinePoint[]): ChartAnalysisBlock {
  const vals = validValues(points);
  const peak = peakPoint(points);
  const latest = latestPoint(points);
  const bullets: string[] = [
    "S4 is the scintillation index from 0 to 1. Above about 0.5 is strong fading on the GNSS link. At Zimbabwe's latitude it is the local storm sentence: it rises with irregularities after a CME or a fast stream, read together with TEC on the CORS network.",
  ];
  if (peak) {
    bullets.push(
      `Peak S4 ${fmt(peak.v, 2)} on ${dayKey(peak.t)}${peak.v >= 0.5 ? " — strong scintillation; GNSS positioning degraded." : peak.v >= 0.3 ? " — moderate scintillation possible." : " — mostly quiet scintillation."}`,
    );
  }
  if (latest) {
    bullets.push(`Latest S4 ${fmt(latest.v, 2)} on ${dayKey(latest.t)}. Cross-check with Kp and TEC when S4 rises during storm intervals.`);
  }
  return {
    lead: "Scintillation over Zimbabwe. This is the local GNSS-quality line in the bulletin, read next to TEC, Bz and Kp.",
    bullets,
  };
}

const GNSS_RISK_LABELS = ["Low", "Moderate", "High", "Critical"];

export function analyzeGnssRiskTimeline(points: TimelinePoint[]): ChartAnalysisBlock {
  const vals = validValues(points);
  const peak = peakPoint(points);
  const latest = latestPoint(points);
  const bullets: string[] = [
    "Composite GNSS risk score (0 = low → 3 = critical) from Kp, Dst, TEC, S4 and station health — operational summary for positioning users.",
  ];
  if (peak) {
    bullets.push(`Highest risk score ${fmt(peak.v, 0)} (${GNSS_RISK_LABELS[Math.round(peak.v)] ?? "—"}) on ${dayKey(peak.t)}.`);
  }
  if (latest) {
    bullets.push(`Current risk ${fmt(latest.v, 0)} (${GNSS_RISK_LABELS[Math.round(latest.v)] ?? "—"}) — aligns with storm indices and ionospheric charts above.`);
  }
  if (vals.length) {
    const highBins = vals.filter((v) => v >= 2).length;
    if (highBins > 0) {
      bullets.push(`${highBins} sample(s) at high/critical risk in this window — review Kp/Dst and S4 timelines for drivers.`);
    }
  }
  return {
    lead: "GNSS operations risk — combined index for survey and navigation users.",
    bullets,
  };
}

export function analyzeStationsOnlineTimeline(points: TimelinePoint[]): ChartAnalysisBlock {
  const vals = validValues(points);
  const min = troughPoint(points);
  const latest = latestPoint(points);
  const bullets: string[] = [
    "Count of ZINGSA CORS stations online, out of 19. Surveyor General sites are not included.",
  ];
  if (min && latest) {
    bullets.push(
      `Range ${fmt(min.v, 0)}–${fmt(peakPoint(points)?.v ?? latest.v, 0)} stations online; latest ${fmt(latest.v, 0)} on ${dayKey(latest.t)}.`,
    );
  }
  if (min && min.v < (peakPoint(points)?.v ?? min.v) - 2) {
    bullets.push(`Lowest availability ${fmt(min.v, 0)} stations on ${dayKey(min.t)} — check station status archive below for outages; data gaps can affect mean TEC and S4.`);
  }
  return {
    lead: "CORS network health — more online stations mean more reliable ionospheric coverage.",
    bullets,
  };
}

export function analyzeGicTimeline(data: GicTimelineBundle | null): ChartAnalysisBlock {
  if (!data?.series?.points?.length && !data?.liveModel?.points?.length) {
    return {
      lead: "GIC (geomagnetically induced current) at ZETDC transformers — driven by rapid magnetic field changes (dB/dt).",
      bullets: ["No GIC data in the last 24 h. When available, spikes above 25 A indicate elevated grid risk during geomagnetic storms."],
    };
  }
  const measured = (data.series?.points ?? []).filter((p) => p.observed != null);
  const model = (data.liveModel?.points ?? []).filter((p) => p.gic_est_a != null);
  const vals = measured.length
    ? measured.map((p) => Math.abs(p.observed!))
    : model.map((p) => Math.abs(p.gic_est_a!));
  const peak = Math.max(...vals);
  const peakIdx = measured.length
    ? measured.findIndex((p) => Math.abs(p.observed!) === peak)
    : model.findIndex((p) => Math.abs(p.gic_est_a!) === peak);
  const peakTime = (measured[peakIdx]?.t ?? model[peakIdx]?.t ?? "").slice(0, 16).replace("T", " ");
  const latest = measured.at(-1)?.observed ?? model.at(-1)?.gic_est_a;
  const bullets: string[] = [
    measured.length
      ? `Measured transformer-neutral GIC at ${data.stationId}. Solid = observed, dashed = EKF predicted.`
      : `Modelled GIC from plane-wave estimate (K·dB/dt) until field sensors report measured values.`,
    `Peak |GIC| ${fmt(peak, 1)} A${peakTime ? ` around ${peakTime} UTC` : ""}${peak >= 50 ? " — high grid risk band." : peak >= 25 ? " — moderate grid risk band." : " — below moderate threshold (25 A)."}`,
    "GIC rises when dB/dt is high — compare timing with Kp/Dst storms and INTERMAGNET dB/dt on the Time Series tab.",
  ];
  if (latest != null) {
    bullets.push(`Latest ${fmt(Math.abs(latest), 1)} A. Storm-time Kp ≥ 5 and fast dB/dt at southern-African observatories drive these currents in the ZETDC network.`);
  }
  return {
    lead: peak >= 25 ? `Elevated GIC activity detected — peak ${fmt(peak, 1)} A in the last 24 h.` : "Live GIC monitor for the ZETDC grid — watch during geomagnetic storms.",
    bullets,
  };
}

export function analyzeStationUptime(
  rows: StationUptimeRow[],
  periodLabel = "last 7 days",
): ChartAnalysisBlock {
  if (!rows.length) {
    return { lead: "", bullets: [] };
  }
  const sorted = [...rows].sort((a, b) => a.online_pct - b.online_pct);
  const worst = sorted.slice(0, 3);
  const avg = mean(rows.map((r) => r.online_pct));
  const bullets: string[] = [
    `Percentage of archived samples each CORS station was online over ${periodLabel} — affects TEC map coverage and GNSS product reliability.`,
    `Network mean online time ${fmt(avg, 1)}% across ${rows.length} stations.`,
  ];
  if (worst[0] && worst[0].online_pct < 95) {
    bullets.push(
      `Lowest uptime: ${worst.map((r) => `${r.station_code?.toUpperCase() ?? r.station_name} ${fmt(r.online_pct, 1)}%`).join(", ")} — see Outage durations below for every logged site.`,
    );
  }
  return {
    lead: "Station availability — gaps here mean missing VTEC/scintillation data on the timelines above.",
    bullets,
  };
}
