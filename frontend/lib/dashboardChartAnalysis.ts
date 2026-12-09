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

/** GOES M/X peak used to cross-read Kp/Dst against the soft X-ray chart. */
export type MxFlareMarker = { time: number; flux: number; label?: string };

function fluxClassShort(flux: number): string {
  if (!(flux > 0) || !Number.isFinite(flux)) return "—";
  if (flux >= 1e-4) return `X${(flux / 1e-4).toFixed(1)}`;
  if (flux >= 1e-5) return `M${(flux / 1e-5).toFixed(1)}`;
  return `C${(flux / 1e-6).toFixed(1)}`;
}

function dayLabelFromMs(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/**
 * Cross-graph reading: planetary Kp/Dst vs GOES M/X flares, L1 wind/Bz and coronal-hole context.
 * Soft X-ray peaks are immediate radiative drivers; geomagnetic response waits for CME/HSS + Bz.
 */
export function crossRelateKpDstToSolarDrivers(opts: {
  peakKp?: { time: number; value: number } | null;
  troughDst?: { time: number; value: number } | null;
  g1Count?: number;
  activeKp4Count?: number;
  dstThrough50Count?: number;
  flares?: MxFlareMarker[];
  windPeakKms?: number | null;
  bzMinNtt?: number | null;
  coronalHoleStream?: boolean | null;
}): string[] {
  const insights: string[] = [];
  const flares = (opts.flares ?? [])
    .filter((f) => Number.isFinite(f.time) && Number.isFinite(f.flux) && f.flux >= 1e-5)
    .sort((a, b) => a.time - b.time);

  if (flares.length) {
    const named = flares
      .slice(0, 8)
      .map((f) => `${f.label?.split("·")[0]?.trim() || fluxClassShort(f.flux)} on ${dayLabelFromMs(f.time)}`)
      .join("; ");
    insights.push(
      `GOES M/X flares in the paired soft X-ray window: ${named}. Those peaks mark active-region radiation (R-scale / dayside TEC risk within minutes) — they are not automatically the cause of every Kp bump on this chart.`,
    );
  } else {
    insights.push(
      "No M/X soft X-ray peaks are attached to this reading. Geomagnetic bumps here, if present, are more likely a coronal-hole high-speed stream / CIR or a CME that left without a labelled M peak in the attached X-ray sample.",
    );
  }

  const peakKp = opts.peakKp;
  const troughDst = opts.troughDst;
  if (peakKp && flares.length) {
    const nearest = flares.reduce(
      (best, f) => {
        const lagHours = (peakKp.time - f.time) / 3_600_000;
        return Math.abs(lagHours) < Math.abs(best.lagHours) ? { flare: f, lagHours } : best;
      },
      { flare: flares[0]!, lagHours: (peakKp.time - flares[0]!.time) / 3_600_000 },
    );
    const lag = nearest.lagHours;
    const flareName = nearest.flare.label?.split("·")[0]?.trim() || fluxClassShort(nearest.flare.flux);
    if (lag >= -6 && lag <= 18) {
      insights.push(
        `Peak Kp ${peakKp.value.toFixed(2)} (${dayLabelFromMs(peakKp.time)}) sits within ~${Math.abs(lag).toFixed(0)} h of ${flareName}. Same-day overlap can be coincidence with a stream/CIR — still require L1 speed, density and sustained southward Bz before calling a flare-driven storm. Observed peak stayed ${peakKp.value >= 5 ? "at/above G1" : "below G1 (Kp 5)"}.`,
      );
    } else if (lag > 18 && lag <= 96) {
      insights.push(
        `Peak Kp ${peakKp.value.toFixed(2)} arrives ~${lag.toFixed(0)} h after ${flareName}. That delay band matches a possible CME transit — confirm with Earth-directed CME status, shock signatures in solar wind, and Bz, not with X-ray class alone.`,
      );
    } else {
      insights.push(
        `Peak Kp ${peakKp.value.toFixed(2)} on ${dayLabelFromMs(peakKp.time)} is not tightly locked to the nearest labelled M/X peak (${flareName}, lag ${lag.toFixed(0)} h). Prefer a high-speed stream / CIR reading unless coronagraph shows an Earth-directed ejection.`,
      );
    }
  }

  if (troughDst) {
    const stormish = troughDst.value <= -50;
    insights.push(
      `Most negative Dst ${troughDst.value.toFixed(0)} nT on ${dayLabelFromMs(troughDst.time)} — ${dstStormNote(troughDst.value)}. ${
        stormish
          ? "Ring-current main phase needs sustained southward Bz on the IMF panel at the same time."
          : "No classic main phase (Dst ≤ −50 nT) in this summary — mild Dst dips often accompany coronal-hole streams without an M-flare storm."
      }`,
    );
  }

  const g1 = opts.g1Count ?? 0;
  const active = opts.activeKp4Count ?? 0;
  if (g1 === 0 && (peakKp || active > 0)) {
    insights.push(
      `Kp stayed below G1 in this window (${g1} samples ≥ 5; ${active} samples in the Kp 4 “active” band). M-class flares can still disturb dayside HF/TEC without pushing planetary Kp to storm level when no geoeffective CME couples.`,
    );
  } else if (g1 > 0) {
    insights.push(
      `${g1} Kp sample${g1 === 1 ? "" : "s"} reached G1 (≥ 5). Pair those bars with IMF Bz and solar-wind speed before a Zimbabwe GNSS impact line.`,
    );
  }

  if (opts.coronalHoleStream === true) {
    insights.push(
      "Solar brief flags a coronal-hole high-speed stream. Recurring multi-day Kp “bumps” with only mild Dst are the usual CH/HSS fingerprint — distinct from impulsive GOES M spikes on the X-ray chart.",
    );
  } else if (opts.coronalHoleStream === false && flares.length && g1 === 0) {
    insights.push(
      "No coronal-hole stream is flagged in the brief, and Kp never reached G1 — the labelled M flares did not organise a geomagnetic storm on this planetary chart.",
    );
  }

  if (opts.windPeakKms != null && Number.isFinite(opts.windPeakKms)) {
    insights.push(
      `Paired L1 solar-wind peak speed ${Math.round(opts.windPeakKms)} km/s${
        opts.bzMinNtt != null && Number.isFinite(opts.bzMinNtt)
          ? `; most southward Bz ${opts.bzMinNtt.toFixed(1)} nT`
          : ""
      }. Fast wind without sustained southward Bz rarely drives Dst through −50 nT.`,
    );
  }

  insights.push(
    "Read the chain in order: GOES X-ray (flare beat) → solar wind & Bz at L1 → this Kp/Dst chart → Zimbabwe VTEC/S4. Do not attribute a Kp bar to an M flare unless timing, CME/HSS context and Bz agree.",
  );

  return insights;
}

/** Shared snapshot so every Cause→Effect / dashboard panel can name the neighbouring graphs. */
export type CrossGraphSnapshot = {
  flares?: MxFlareMarker[];
  windPeakKms?: number | null;
  windLatestKms?: number | null;
  bzMinNtt?: number | null;
  bzLatestNtt?: number | null;
  peakKp?: number | null;
  troughDst?: number | null;
  s4Peak?: number | null;
  tecPeakTecu?: number | null;
  f107LatestSfu?: number | null;
  coronalHoleStream?: boolean | null;
  earthDirectedCme?: boolean | null;
};

function flareInventoryLine(flares: MxFlareMarker[] | undefined): string | null {
  const list = (flares ?? []).filter((f) => f.flux >= 1e-5);
  if (!list.length) return null;
  return list
    .slice(0, 6)
    .map((f) => `${f.label?.split("·")[0]?.trim() || fluxClassShort(f.flux)} on ${dayLabelFromMs(f.time)}`)
    .join("; ");
}

/** Solar-wind panel ↔ GOES M/X, Bz, Kp/Dst, CH/CME, Zimbabwe. */
export function crossRelateSolarWindToOtherGraphs(opts: CrossGraphSnapshot & {
  peakSpeed?: number | null;
  latestSpeed?: number | null;
}): string[] {
  const insights: string[] = [];
  const peak = opts.peakSpeed ?? opts.windPeakKms ?? null;
  const latest = opts.latestSpeed ?? opts.windLatestKms ?? null;
  const flares = flareInventoryLine(opts.flares);

  if (latest != null) {
    insights.push(
      `L1 solar-wind latest ${Math.round(latest)} km/s${peak != null ? ` (window peak ${Math.round(peak)} km/s)` : ""}${
        peak != null && peak >= 500 ? " — crossed the 500 km/s fast-stream line." : " — below the fast-stream line unless a later sample rises."
      }`,
    );
  }

  if (flares) {
    insights.push(
      `Paired GOES M/X flares: ${flares}. Soft X-ray peaks arrive in ~8 minutes; any CME-driven wind jump usually lags 1–3 days. Do not treat an M spike as proof that this wind is flare ejecta.`,
    );
  } else {
    insights.push(
      "No labelled M/X peaks are attached — if speed is elevated, prefer a coronal-hole high-speed stream / CIR reading until a CME is confirmed on the brief or coronagraph.",
    );
  }

  if (opts.bzMinNtt != null) {
    insights.push(
      `Paired IMF most-southward Bz ${opts.bzMinNtt.toFixed(1)} nT${
        opts.bzLatestNtt != null ? ` (latest ${opts.bzLatestNtt.toFixed(1)} nT)` : ""
      }. Fast wind only couples efficiently while Bz stays southward — open the IMF panel next.`,
    );
  } else {
    insights.push("IMF Bz is not attached to this wind reading — open the IMF panel before writing a storm sentence.");
  }

  if (opts.peakKp != null || opts.troughDst != null) {
    insights.push(
      `Paired planetary response: peak Kp ${opts.peakKp != null ? opts.peakKp.toFixed(1) : "n/a"}${
        opts.troughDst != null ? `, most negative Dst ${Math.round(opts.troughDst)} nT` : ""
      }. Storm wording still needs Kp ≥ 5 or Dst ≤ −50 nT with sustained southward Bz.`,
    );
  }

  if (opts.coronalHoleStream === true) {
    insights.push(
      "Solar brief flags a coronal-hole stream — recurring multi-day fast wind with mild Kp bumps is the usual match, separate from impulsive GOES M flares.",
    );
  }
  if (opts.earthDirectedCme === true) {
    insights.push(
      "Earth-directed CME is flagged — watch for a simultaneous jump in speed, density and temperature (sheath/shock), then Bz and Kp/Dst.",
    );
  }

  insights.push(
    "Chain: GOES X-ray → this solar-wind panel → IMF Bz → Kp/Dst → Zimbabwe VTEC/S4. Zimbabwe impact is not claimed from L1 speed alone.",
  );
  return insights;
}

/** IMF Bz panel ↔ wind, flares, Kp/Dst, Zimbabwe. */
export function crossRelateImfToOtherGraphs(opts: CrossGraphSnapshot & {
  mostSouthBz?: number | null;
  latestBz?: number | null;
}): string[] {
  const insights: string[] = [];
  const south = opts.mostSouthBz ?? opts.bzMinNtt ?? null;
  const latest = opts.latestBz ?? opts.bzLatestNtt ?? null;
  const flares = flareInventoryLine(opts.flares);

  if (south != null || latest != null) {
    insights.push(
      `IMF Bz most southward ${south != null ? `${south.toFixed(1)} nT` : "n/a"}${
        latest != null ? `; latest ${latest.toFixed(1)} nT` : ""
      }. Coupling opens mainly while Bz ≤ −5 nT holds — brief spikes rarely organise a storm.`,
    );
  }

  if (opts.windPeakKms != null) {
    insights.push(
      `Paired L1 wind peak ${Math.round(opts.windPeakKms)} km/s. Read Bz with speed: high speed + northward Bz is usually geoeffectively weak.`,
    );
  }

  if (flares) {
    insights.push(
      `GOES M/X context: ${flares}. Flares do not set Bz; an eruptive flare/CME can carry a magnetic cloud whose Bz appears here 1–3 days later.`,
    );
  }

  if (opts.peakKp != null || opts.troughDst != null) {
    const storm =
      (opts.peakKp != null && opts.peakKp >= 5) ||
      (opts.troughDst != null && opts.troughDst <= -50);
    insights.push(
      `Paired Kp peak ${opts.peakKp != null ? opts.peakKp.toFixed(1) : "n/a"}; Dst trough ${
        opts.troughDst != null ? `${Math.round(opts.troughDst)} nT` : "n/a"
      }. ${storm ? "Indices already show storm-level disturbance — confirm Zimbabwe TEC/S4." : "Indices stay below classic storm thresholds in this pairing."}`,
    );
  }

  insights.push(
    "Chain: flare/CME catalogue → solar wind → this Bz panel → Kp/Dst → Zimbabwe VTEC/S4. Do not escalate GNSS products from a single southward sample.",
  );
  return insights;
}

/** Zimbabwe VTEC ↔ flares, Kp/Dst, Bz, S4, F10.7. */
export function crossRelateVtecToOtherGraphs(opts: CrossGraphSnapshot & {
  tecPeak?: number | null;
  tecLatest?: number | null;
}): string[] {
  const insights: string[] = [];
  const flares = flareInventoryLine(opts.flares);
  const peak = opts.tecPeak ?? opts.tecPeakTecu ?? null;

  if (peak != null || opts.tecLatest != null) {
    insights.push(
      `Zimbabwe VTEC peak ${peak != null ? `${peak.toFixed(1)} TECU` : "n/a"}${
        opts.tecLatest != null ? `; latest ${opts.tecLatest.toFixed(1)} TECU` : ""
      }. Absolute level alone is not a storm — compare shape to the quiet diurnal EUV curve.`,
    );
  }

  if (flares) {
    insights.push(
      `Paired GOES M/X: ${flares}. A same-minute dayside TEC jump during sunlight can be flare EUV/X-ray ionization; a change many hours later with Kp/Dst is storm electrodynamics.`,
    );
  }

  if (opts.peakKp != null || opts.troughDst != null || opts.bzMinNtt != null) {
    insights.push(
      `Drivers on the upstream panels: Kp peak ${opts.peakKp != null ? opts.peakKp.toFixed(1) : "n/a"}, Dst ${
        opts.troughDst != null ? `${Math.round(opts.troughDst)} nT` : "n/a"
      }, most-south Bz ${opts.bzMinNtt != null ? `${opts.bzMinNtt.toFixed(1)} nT` : "n/a"}. Storm-day TEC departures need Kp ≥ 5 or Dst ≤ −50 nT with southward Bz — otherwise prefer the quiet EUV reading.`,
    );
  }

  if (opts.f107LatestSfu != null) {
    insights.push(
      `Paired F10.7 ${opts.f107LatestSfu.toFixed(1)} sfu sets the weeks-long TEC climate; it does not time today's storm departure.`,
    );
  }

  if (opts.s4Peak != null) {
    insights.push(
      `Paired S4 peak ${opts.s4Peak.toFixed(2)} — if S4 rises with TEC gradients after a storm driver, that is the local scintillation sentence.`,
    );
  }

  insights.push(
    "Chain for this panel: GOES X-ray (flare) + F10.7 (climate) → wind/Bz → Kp/Dst → this VTEC → S4/GNSS risk.",
  );
  return insights;
}

/** S4 / GNSS risk ↔ TEC, Kp/Dst, flares, wind. */
export function crossRelateGnssToOtherGraphs(opts: CrossGraphSnapshot & {
  s4PeakLocal?: number | null;
  s4Latest?: number | null;
  riskPeak?: number | null;
}): string[] {
  const insights: string[] = [];
  const s4 = opts.s4PeakLocal ?? opts.s4Peak ?? null;
  const flares = flareInventoryLine(opts.flares);

  if (s4 != null) {
    insights.push(
      `Peak S4 ${s4.toFixed(2)}${
        s4 >= 0.5 ? " — strong fading territory on GNSS links." : s4 >= 0.3 ? " — moderate scintillation possible." : " — mostly quiet scintillation."
      }${opts.s4Latest != null ? ` Latest ${opts.s4Latest.toFixed(2)}.` : ""}`,
    );
  }

  if (opts.tecPeakTecu != null) {
    insights.push(
      `Paired VTEC peak ${opts.tecPeakTecu.toFixed(1)} TECU. Scintillation often rides sharp TEC gradients after a storm or evening equatorial irregularities — read both charts together.`,
    );
  }

  if (opts.peakKp != null || opts.troughDst != null) {
    insights.push(
      `Paired geomagnetic indices: Kp ${opts.peakKp != null ? opts.peakKp.toFixed(1) : "n/a"}, Dst ${
        opts.troughDst != null ? `${Math.round(opts.troughDst)} nT` : "n/a"
      }. Rising S4 without storm drivers can still be quiet-time equatorial scintillation near Zimbabwe latitudes.`,
    );
  }

  if (flares) {
    insights.push(
      `GOES M/X context: ${flares}. Immediate flare effects are mainly dayside HF/TEC; scintillation from a CME/stream arrives later with the geomagnetic response.`,
    );
  }

  if (opts.riskPeak != null) {
    insights.push(
      `Composite GNSS risk peak ${opts.riskPeak.toFixed(0)} — treat as an operations summary that still needs station tracking quality and ROTI confirmation.`,
    );
  }

  insights.push(
    "Chain: drivers (X-ray → wind → Bz → Kp/Dst) → VTEC → this S4/risk panel. Do not declare a positioning outage from S4 alone.",
  );
  return insights;
}

/** F10.7 ↔ TEC climate, flares, storms. */
export function crossRelateF107ToOtherGraphs(opts: CrossGraphSnapshot & {
  f107Peak?: number | null;
  f107Latest?: number | null;
}): string[] {
  const insights: string[] = [];
  const latest = opts.f107Latest ?? opts.f107LatestSfu ?? null;
  const peak = opts.f107Peak ?? null;
  const flares = flareInventoryLine(opts.flares);

  if (latest != null) {
    insights.push(
      `F10.7 latest ${latest.toFixed(1)} sfu${peak != null ? ` (window peak ${peak.toFixed(1)} sfu)` : ""}. This is the EUV climate proxy for Zimbabwe baseline TEC over weeks, not today's G-scale.`,
    );
  }

  if (flares) {
    insights.push(
      `Paired M/X flares (${flares}) are impulsive GOES soft X-ray events. F10.7 can rise with the active Sun but does not label each M peak.`,
    );
  }

  if (opts.tecPeakTecu != null) {
    insights.push(
      `Paired Zimbabwe VTEC peak ${opts.tecPeakTecu.toFixed(1)} TECU — higher F10.7 weeks usually lift the quiet diurnal TEC floor; storm departures still need Kp/Dst/Bz.`,
    );
  }

  if (opts.peakKp != null || opts.troughDst != null) {
    insights.push(
      `Paired Kp ${opts.peakKp != null ? opts.peakKp.toFixed(1) : "n/a"} / Dst ${
        opts.troughDst != null ? `${Math.round(opts.troughDst)} nT` : "n/a"
      } — geomagnetic storms are read on those charts, not from F10.7.`,
    );
  }

  insights.push(
    "Chain: F10.7 (climate) sits beside GOES X-ray (flare beat); storm impact still runs wind → Bz → Kp/Dst → Zimbabwe TEC/S4.",
  );
  return insights;
}

export function analyzeKpDstTimeline(
  kpPoints: TimelinePoint[],
  dstPoints: TimelinePoint[],
  hasKpEkf: boolean,
  hasDstEkf: boolean,
  drivers?: {
    flares?: MxFlareMarker[];
    windPeakKms?: number | null;
    bzMinNtt?: number | null;
    coronalHoleStream?: boolean | null;
  },
): ChartAnalysisBlock {
  const kpPeak = peakPoint(kpPoints);
  const dstTrough = troughPoint(dstPoints);
  const latestKp = latestPoint(kpPoints);
  const latestDst = latestPoint(dstPoints);
  const kpVals = validValues(kpPoints);
  const dstVals = validValues(dstPoints);
  const g1Count = kpVals.filter((v) => v >= 5).length;
  const activeKp4Count = kpVals.filter((v) => v >= 4 && v < 5).length;
  const dstThrough50Count = dstVals.filter((v) => v <= -50).length;

  const insights = crossRelateKpDstToSolarDrivers({
    peakKp: kpPeak ? { time: Date.parse(kpPeak.t), value: kpPeak.v } : null,
    troughDst: dstTrough ? { time: Date.parse(dstTrough.t), value: dstTrough.v } : null,
    g1Count,
    activeKp4Count,
    dstThrough50Count,
    flares: drivers?.flares,
    windPeakKms: drivers?.windPeakKms,
    bzMinNtt: drivers?.bzMinNtt,
    coronalHoleStream: drivers?.coronalHoleStream,
  });

  const bullets: string[] = [
    KP_BEAT,
    DST_BEAT,
    "Left axis is Kp. Right axis is Dst in nT. Solid lines are observed NOAA/SWPC values; dashed lines are the Extended Kalman Filter, for comparison only.",
  ];

  if (kpPeak) {
    bullets.push(
      `Highest Kp in this window: ${fmt(kpPeak.v)} on ${dayKey(kpPeak.t)} (${kpStormClass(kpPeak.v)}). Pale bars track geomagnetic disturbance at Earth.`,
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

  bullets.push(ZIMBABWE_TRANSLATION);

  const lead =
    kpPeak && kpPeak.v >= 5
      ? `Storm window: peak Kp ${fmt(kpPeak.v)} with Dst down to ${fmt(dstTrough?.v ?? null, 0)} nT. Write the driver (CME or coronal-hole stream) and whether Bz was south before calling a Zimbabwe impact.`
      : "Kp and Dst together — the planetary response after the GOES flare beat and L1 solar wind/Bz. A storm sentence needs Kp ≥ 5 or Dst ≤ −50 nT with southward Bz. Kp 4 stays 'active'.";

  return { lead, insights, bullets };
}

export function analyzeKpTimeline(
  points: TimelinePoint[],
  cross?: CrossGraphSnapshot,
): ChartAnalysisBlock {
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
  const insights = crossRelateKpDstToSolarDrivers({
    peakKp: peak ? { time: Date.parse(peak.t), value: peak.v } : null,
    troughDst: cross?.troughDst != null ? { time: Date.now(), value: cross.troughDst } : null,
    g1Count: stormSamples,
    activeKp4Count: vals.filter((value) => value >= 4 && value < 5).length,
    flares: cross?.flares,
    windPeakKms: cross?.windPeakKms,
    bzMinNtt: cross?.bzMinNtt,
    coronalHoleStream: cross?.coronalHoleStream,
  });
  return {
    lead: peak && peak.v >= 5 ? "Planetary Kp reaches storm level in this window. Confirm Bz and the Zimbabwe TEC trace before a local impact line." : "Planetary Kp stays below G1 in this window. Kp 4, if present, is active and is not a storm. Cross-read GOES M/X and L1 wind/Bz.",
    insights,
    bullets,
  };
}

export function analyzeDstTimeline(
  points: TimelinePoint[],
  cross?: CrossGraphSnapshot,
): ChartAnalysisBlock {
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
  const insights = crossRelateKpDstToSolarDrivers({
    peakKp: cross?.peakKp != null ? { time: Date.now(), value: cross.peakKp } : null,
    troughDst: trough ? { time: Date.parse(trough.t), value: trough.v } : null,
    dstThrough50Count: stormSamples,
    flares: cross?.flares,
    windPeakKms: cross?.windPeakKms,
    bzMinNtt: cross?.bzMinNtt,
    coronalHoleStream: cross?.coronalHoleStream,
  });
  return {
    lead: trough && trough.v <= -50 ? "The ring current is in a storm-level depression. Pair the time with southward Bz and with Kp before writing the main phase." : "Dst stays above the −50 nT storm threshold in this window. Cross-read GOES M/X, wind and Bz.",
    insights,
    bullets,
  };
}

export function analyzeF107Timeline(
  points: TimelinePoint[],
  cross?: CrossGraphSnapshot,
): ChartAnalysisBlock {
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
  const insights = crossRelateF107ToOtherGraphs({
    ...cross,
    f107Peak: peak?.v ?? null,
    f107Latest: latest?.v ?? null,
    f107LatestSfu: latest?.v ?? cross?.f107LatestSfu ?? null,
  });
  return {
    lead: "Solar radio flux. Use it for the background TEC level of the cycle, not for today's storm — cross-read GOES flares and Zimbabwe VTEC.",
    insights,
    bullets,
  };
}

export function analyzeSolarWindTimeline(
  points: TimelinePoint[],
  cross?: CrossGraphSnapshot,
): ChartAnalysisBlock {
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
    ...crossRelateSolarWindToOtherGraphs({
      ...cross,
      peakSpeed: peak?.v ?? null,
      latestSpeed: latest?.v ?? null,
      windPeakKms: peak?.v ?? cross?.windPeakKms ?? null,
      windLatestKms: latest?.v ?? cross?.windLatestKms ?? null,
    }),
    stats.pctChange != null
      ? `Window speed change vs start: ${stats.pctChange >= 0 ? "+" : ""}${stats.pctChange.toFixed(1)}%.`
      : null,
  ].filter((line): line is string => Boolean(line));
  return buildScientificBlock({
    assessment: "Solar-wind speed at Earth. Name a coronal-hole stream or a CME shock, then read Bz — and cross-check GOES M/X and Kp/Dst.",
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

export function analyzeTecTimeline(
  points: TimelinePoint[],
  cross?: CrossGraphSnapshot,
): ChartAnalysisBlock {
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
  const insights = crossRelateVtecToOtherGraphs({
    ...cross,
    tecPeak: peak?.v ?? null,
    tecLatest: latest?.v ?? null,
    tecPeakTecu: peak?.v ?? cross?.tecPeakTecu ?? null,
  });
  return buildScientificBlock({
    assessment:
      "Zimbabwe network VTEC. Write the UTC time, then say whether the change matches a flare, a later storm, or the ordinary daytime curve — using the driver panels upstream.",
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

export function analyzeS4Timeline(
  points: TimelinePoint[],
  cross?: CrossGraphSnapshot,
): ChartAnalysisBlock {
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
  const insights = crossRelateGnssToOtherGraphs({
    ...cross,
    s4PeakLocal: peak?.v ?? null,
    s4Latest: latest?.v ?? null,
    s4Peak: peak?.v ?? cross?.s4Peak ?? null,
  });
  return {
    lead: "Scintillation over Zimbabwe. This is the local GNSS-quality line in the bulletin, read next to TEC, Bz, Kp and the GOES flare chart.",
    insights,
    bullets,
  };
}

const GNSS_RISK_LABELS = ["Low", "Moderate", "High", "Critical"];

export function analyzeGnssRiskTimeline(
  points: TimelinePoint[],
  cross?: CrossGraphSnapshot,
): ChartAnalysisBlock {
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
  const insights = crossRelateGnssToOtherGraphs({
    ...cross,
    riskPeak: peak?.v ?? null,
    s4Peak: cross?.s4Peak ?? null,
  });
  return {
    lead: "GNSS operations risk — combined index for survey and navigation users, cross-read against Kp/Dst, VTEC and S4.",
    insights,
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
