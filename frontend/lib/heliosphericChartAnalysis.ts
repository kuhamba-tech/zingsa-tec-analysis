import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import {
  crossRelateImfToOtherGraphs,
  crossRelateKpDstToSolarDrivers,
  crossRelateSolarWindToOtherGraphs,
} from "./dashboardChartAnalysis";
import {
  buildScientificBlock,
  seriesStats,
  solarWindDynamicPressureNpa,
  solarWindEyMvm,
} from "./scientificIntelligence";
import type { HeliosphericMonitorResponse } from "./types";
import {
  CYCLE_25_SCALE,
  FLARE_BEAT,
  HOW_BULLETINS_ARE_WRITTEN,
  ZIMBABWE_TRANSLATION,
} from "./scientistBulletin";

export type HeliosphericPanelId =
  | "overview"
  | "protons"
  | "imf"
  | "solar_wind"
  | "kp";

/** Shared Sun→Earth chain framing for the heliospheric monitor stack. */
export const HELIOSPHERIC_CHAIN_LEAD =
  "Read these panels in bulletin order: GOES X-rays, then protons, then solar wind and Bz at L1, then Kp. That is how a scientist decides whether a Zimbabwe TEC change is a dayside flare, a radiation event, or a storm that arrived later.";

export function analyzeHeliosphericOverview(): ChartAnalysisBlock {
  return {
    lead: HELIOSPHERIC_CHAIN_LEAD,
    insights: [
      "Cross-read order on these panels: GOES protons (radiation) → IMF Bz (coupling) → solar wind (arrival energy) → Kp/Dst (planetary response) → Zimbabwe VTEC/S4.",
      "GOES soft X-ray M/X peaks (Live Metric / Solar Activity) are the flare beat — they are not coronal-hole eruptions and do not by themselves set Kp.",
      "A Zimbabwe TEC change needs daylight geometry for flares, or sustained southward Bz with wind and Kp/Dst for storms — never invent local impact from L1 alone.",
    ],
    bullets: [
      HOW_BULLETINS_ARE_WRITTEN,
      CYCLE_25_SCALE,
      ZIMBABWE_TRANSLATION,
      "Daytime TEC rise over Zimbabwe is often the quiet EUV pattern. A storm-time response needs Bz, solar-wind speed, and Kp or Dst together with the local TEC and S4 traces.",
    ],
  };
}

export type GoesXrayFlarePeak = {
  time: number;
  flux: number;
  label?: string;
};

function goesFluxClassLabel(flux: number): string {
  if (!(flux > 0) || !Number.isFinite(flux)) return "—";
  if (flux >= 1e-4) return `X${(flux / 1e-4).toFixed(1)}`;
  if (flux >= 1e-5) return `M${(flux / 1e-5).toFixed(1)}`;
  if (flux >= 1e-6) return `C${(flux / 1e-6).toFixed(1)}`;
  if (flux >= 1e-7) return `B${(flux / 1e-7).toFixed(1)}`;
  return `A${Math.max(flux / 1e-8, 0.1).toFixed(1)}`;
}

function goesPeakDayLabel(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** Median of sorted positive samples — used for baseline development phases. */
function medianPositive(values: number[]): number | null {
  const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Split the long-band series into coarse development phases (elevated vs quiet baseline).
 * Uses only measured samples — never invents coronal holes or disk locations.
 */
function describeXrayDevelopmentPhases(
  epochs: number[] | undefined,
  longBand: (number | null)[] | undefined,
): string | null {
  if (!epochs?.length || !longBand?.length || epochs.length !== longBand.length) return null;
  const pairs = epochs
    .map((time, index) => {
      const flux = longBand[index];
      return flux != null && Number.isFinite(flux) && flux > 0 ? { time, flux } : null;
    })
    .filter((row): row is { time: number; flux: number } => row != null);
  if (pairs.length < 24) return null;

  const spanMs = pairs[pairs.length - 1]!.time - pairs[0]!.time;
  const spanDays = spanMs / (24 * 60 * 60 * 1000);
  if (spanDays < 3) return null;

  // ~3–5 day bins so a 30-day window yields readable activity phases.
  const binMs = Math.max(2.5 * 24 * 60 * 60 * 1000, spanMs / 8);
  const phases: { start: number; end: number; median: number; peak: number; mCount: number }[] = [];
  let cursor = pairs[0]!.time;
  while (cursor <= pairs[pairs.length - 1]!.time) {
    const end = cursor + binMs;
    const slice = pairs.filter((p) => p.time >= cursor && p.time < end);
    if (slice.length >= 4) {
      const fluxes = slice.map((p) => p.flux);
      phases.push({
        start: slice[0]!.time,
        end: slice[slice.length - 1]!.time,
        median: medianPositive(fluxes) ?? fluxes[0]!,
        peak: Math.max(...fluxes),
        mCount: slice.filter((p) => p.flux >= 1e-5).length,
      });
    }
    cursor = end;
  }
  if (phases.length < 2) return null;

  const describe = (phase: (typeof phases)[0]) => {
    const base = goesFluxClassLabel(phase.median);
    const peak = goesFluxClassLabel(phase.peak);
    const tone =
      phase.median >= 1e-6
        ? "elevated C-class baseline"
        : phase.median >= 3e-7
          ? "moderate B-class baseline"
          : "quiet B/A baseline";
    return `${goesPeakDayLabel(phase.start)}–${goesPeakDayLabel(phase.end)}: ${tone} (median ${base}, peak ${peak}${
      phase.peak >= 1e-5 ? `; M+ samples present` : ""
    })`;
  };

  // Highlight contrast between the most active and quietest bins.
  const byMedian = [...phases].sort((a, b) => b.median - a.median);
  const active = byMedian[0]!;
  const quiet = byMedian[byMedian.length - 1]!;
  return `How the window developed: ${describe(active)}. Quieter contrast: ${describe(quiet)}. M-class flares ride as sharp spikes on an active-region baseline — they are not the same phenomenon as a coronal-hole high-speed stream.`;
}

/**
 * GOES soft X-ray chart reading: M/X peaks, development, Earth-facing context, and
 * explicit separation from coronal-hole streams. Uses only measured flux + optional brief.
 */
export function analyzeGoesXrayExplanation(opts?: {
  flareClass?: string;
  sampleCount?: number;
  latest?: number | null;
  peak?: number | null;
  /** Detected M/X local maxima in the displayed window (long band). */
  peaks?: GoesXrayFlarePeak[];
  epochs?: number[];
  longBand?: (number | null)[];
  /** NOAA/SolarHam brief for Earth-facing regions and coronal-hole stream flags. */
  brief?: SolarWindBriefContext;
}): ChartAnalysisBlock {
  const flareClass =
    opts?.flareClass?.trim() ||
    (opts?.latest != null && opts.latest > 0 ? goesFluxClassLabel(opts.latest) : "Unavailable");
  const peaks = (opts?.peaks ?? [])
    .filter((p) => Number.isFinite(p.time) && Number.isFinite(p.flux) && p.flux >= 1e-5)
    .sort((a, b) => a.time - b.time);
  const mPeaks = peaks.filter((p) => p.flux < 1e-4);
  const xPeaks = peaks.filter((p) => p.flux >= 1e-4);
  const strongest = peaks.length
    ? peaks.reduce((best, p) => (p.flux > best.flux ? p : best), peaks[0]!)
    : null;
  const derivedPeak =
    opts?.peak != null && Number.isFinite(opts.peak) && opts.peak > 0
      ? opts.peak
      : strongest?.flux ?? null;
  const peakClass = derivedPeak != null ? goesFluxClassLabel(derivedPeak) : null;

  const peakInventory =
    peaks.length > 0
      ? `M/X peaks labelled in this window: ${peaks
          .map((p) => {
            const cls = p.label?.split("·")[0]?.trim() || goesFluxClassLabel(p.flux);
            return `${cls} on ${goesPeakDayLabel(p.time)}`;
          })
          .join("; ")}.`
      : derivedPeak != null && derivedPeak >= 1e-5
        ? `Strongest long-band peak in this window reaches ${peakClass} (${derivedPeak.toExponential(2)} W/m²) — local M/X markers may be sparse if the cadence is coarse.`
        : "No M-class (≥10⁻⁵ W/m²) or X-class peak is labelled in this window yet.";

  const development = describeXrayDevelopmentPhases(opts?.epochs, opts?.longBand);

  const brief = opts?.brief ?? null;
  const facingCount = brief?.earth_facing_region_count ?? brief?.spotted_region_count ?? null;
  const monitors = brief?.monitor_regions ?? [];
  const earthFacingMonitors = monitors.filter((region) => !region.limb);
  const earthFacingInsight =
    facingCount != null || earthFacingMonitors.length
      ? [
          facingCount != null
            ? `Earth-facing sunspot regions in the NOAA disk summary: ${facingCount}. Soft X-ray flux alone cannot locate the source — only an Earth-facing active region can illuminate the dayside ionosphere strongly and potentially launch an Earth-directed CME.`
            : null,
          earthFacingMonitors.length
            ? `Named Earth-facing monitors: ${earthFacingMonitors
                .slice(0, 5)
                .map((region) => {
                  const flare =
                    region.flare_today
                      ? ` flared ${region.flare_today} today`
                      : region.flare_yesterday
                        ? ` flared ${region.flare_yesterday} yesterday`
                        : "";
                  const mag = region.magnetic_class?.trim()
                    ? ` (${region.magnetic_class.trim()})`
                    : "";
                  return `AR ${region.number}${mag}${flare}`;
                })
                .join("; ")}${earthFacingMonitors.length > 5 ? `; +${earthFacingMonitors.length - 5} more` : ""}.`
            : null,
        ]
          .filter(Boolean)
          .join(" ")
      : "Earth-facing region catalogue is unavailable in this sample — do not invent disk longitude from the flux curve alone.";

  const coronalHoleInsight =
    brief?.coronal_hole_stream === true
      ? `A coronal-hole high-speed stream is flagged in the forecast brief${
          brief.stream_polarity ? ` (${brief.stream_polarity} polarity)` : ""
        }. That is a separate driver from M-class flares: open-field holes feed fast wind days later at L1; flares are closed-field active-region explosions seen in soft X-rays within ~8 minutes.`
      : brief?.coronal_hole_stream === false
        ? "No coronal-hole high-speed stream is flagged in the current brief. Treat any dark AIA 193 Å patches as candidates only — they did not erupt the M-flares on this GOES plot."
        : "Coronal-hole stream status is unavailable here. Important: M-class spikes on this graph come from active regions / sunspots, not from coronal holes. Coronal holes produce high-speed solar wind, not soft X-ray flare peaks.";

  const cmeInsight =
    brief?.earth_directed_cme === true
      ? "An Earth-directed CME is reported in the brief — watch L1 speed, density and Bz for arrival; M-flare timing alone does not prove the ejection is geoeffective."
      : brief?.earth_directed_cme === false
        ? "No Earth-directed CME is reported in the current brief. An M-flare can still cause an immediate dayside HF/TEC response without a later geomagnetic storm."
        : "Earth-directed CME status is unavailable — pair this X-ray plot with coronagraph / DONKI and L1 plasma before claiming a storm driver.";

  const rScaleInsight =
    strongest != null && strongest.flux >= 1e-4
      ? `Strongest peak ${goesFluxClassLabel(strongest.flux)} meets or exceeds the R3 / X1 radio-blackout scale on the dayside.`
      : strongest != null && strongest.flux >= 5e-5
        ? `Strongest peak ${goesFluxClassLabel(strongest.flux)} reaches the R2 (M5) radio-blackout band.`
        : strongest != null
          ? `Strongest peak ${goesFluxClassLabel(strongest.flux)} reaches the R1 (M1) radio-blackout threshold — HF absorption is mainly a sunlit-ionosphere concern.`
          : derivedPeak != null && derivedPeak >= 1e-5
            ? `Window peak ${peakClass} is at or above R1 (M1 = 10⁻⁵ W/m²).`
            : "This window stays below the R1 (M1) radio-blackout threshold in the labelled peaks.";

  const liveBits: string[] = [];
  if (opts?.sampleCount) liveBits.push(`${opts.sampleCount} samples in the displayed window`);
  if (opts?.latest != null && Number.isFinite(opts.latest) && opts.latest > 0) {
    liveBits.push(`latest ${opts.latest.toExponential(2)} W/m² (${goesFluxClassLabel(opts.latest)})`);
  }
  if (derivedPeak != null) {
    liveBits.push(`peak ${derivedPeak.toExponential(2)} W/m² (${peakClass})`);
  }
  if (mPeaks.length || xPeaks.length) {
    liveBits.push(`${mPeaks.length} M-class and ${xPeaks.length} X-class labelled peak${mPeaks.length + xPeaks.length === 1 ? "" : "s"}`);
  }

  const insights = [
    peakInventory,
    development,
    coronalHoleInsight,
    earthFacingInsight,
    rScaleInsight,
    cmeInsight,
    "Operational chain: soft X-ray M/X peak → immediate dayside radio blackout / possible TEC enhancement; any geomagnetic storm waits for a CME or high-speed stream at L1 with sustained southward Bz. Confirm Zimbabwe CORS VTEC, ROTI and S4 before changing GNSS operations.",
  ].filter((line): line is string => Boolean(line?.trim()));

  return {
    lead: `GOES soft X-ray flux (0.1–0.8 nm long band). Current class on this dashboard: ${flareClass}. M/X spikes mark active-region flares — not coronal-hole eruptions.`,
    insights,
    bullets: [
      FLARE_BEAT,
      "Peak flux bands (W/m²): A ≈ 10⁻⁸–10⁻⁷, B ≈ 10⁻⁷–10⁻⁶, C ≈ 10⁻⁶–10⁻⁵, M ≈ 10⁻⁵–10⁻⁴, X ≥ 10⁻⁴. The number after the letter is the multiplier inside that class. Dashed R1/R2/R3 lines map to NOAA radio-blackout scales.",
      "Flares vs coronal holes: flares are impulsive soft X-ray rises from sunspot active regions. Coronal holes are darker open-field regions that release fast solar wind hours to days later — they do not produce the labelled M-class peaks on this graph.",
      "Earth-facing test: only active regions on the Earth-facing disk can strongly affect dayside HF/TEC and potentially send a CME toward Earth. Limb or far-side sources still raise GOES flux but are weaker for Earth impact.",
      "A TEC change near an X-ray spike is a possible dayside flare association; establish daylight geometry, timing and a local baseline before attribution. Solar-flare and geomagnetic effects are distinct.",
      ...(liveBits.length ? [`In this plot: ${liveBits.join("; ")}.`] : []),
      brief?.flares_today || brief?.flares_yesterday
        ? [
            flareDaySentence("GOES flares today", brief.flares_today),
            flareDaySentence("GOES flares yesterday", brief.flares_yesterday),
          ]
            .filter(Boolean)
            .join(" ")
        : null,
    ].filter((line): line is string => Boolean(line?.trim())),
  };
}

export function analyzeProtonFluxPanel(
  data: HeliosphericMonitorResponse | null,
  brief: SolarWindBriefContext = null,
): ChartAnalysisBlock {
  const series = data?.protons.series ?? {};
  const channel10 = series[">=10 MeV"] ?? [];
  const vals = channel10.filter((v): v is number => v != null && Number.isFinite(v));
  const peak10 = vals.length ? Math.max(...vals) : null;
  const latest10 = vals.length ? vals[vals.length - 1] : null;
  const floor10 = vals.length ? Math.min(...vals) : null;
  const quiet = peak10 != null && peak10 < 10;
  const speedVals = (data?.solar_wind.speed ?? []).filter((v): v is number => v != null && Number.isFinite(v));
  const windPeak = speedVals.length ? Math.max(...speedVals) : null;
  const kpVals = (data?.kp.observed ?? []).filter((v): v is number => v != null && Number.isFinite(v));
  const peakKp = kpVals.length ? Math.max(...kpVals) : null;

  const insights = [
    latest10 != null && peak10 != null
      ? `≥10 MeV protons: latest ${latest10.toFixed(2)} pfu · peak ${peak10.toFixed(2)} pfu${quiet ? " — below the NOAA S1 threshold of 10 pfu." : " — at/above S1 territory; read radiation separately from Kp."}`
      : "No ≥10 MeV proton samples are available in this RTSW/GOES proton window.",
    brief?.earth_directed_cme === true
      ? "Earth-directed CME is flagged in the brief — proton rises can accompany eruptive events, but soft X-ray M/X class alone does not prove an SEP."
      : "Pair this proton chart with the GOES soft X-ray M/X peaks and CME catalogue: confined flares often leave protons quiet.",
    windPeak != null
      ? `Paired L1 wind peak ${Math.round(windPeak)} km/s — CME sheaths can raise both wind and particles; coronal-hole streams usually do not produce S-scale proton storms.`
      : "Paired solar-wind speed is unavailable for this proton reading.",
    peakKp != null
      ? `Paired peak Kp ${peakKp.toFixed(1)} — radiation (S-scale) and geomagnetic (G-scale) hazards are separate; Zimbabwe TEC/S4 still decide local GNSS impact.`
      : "Paired Kp is unavailable — do not map proton flux onto a G-scale storm.",
    "Chain: GOES X-ray (flare) → protons (radiation) → wind/Bz → Kp/Dst → Zimbabwe TEC/S4. This panel is not the first explanation of a local TEC change.",
  ];

  return {
    lead: "This graph shows the GOES proton flux at Earth over the last three days. The four lines are the integral channels above 10, 50, 100 and 500 MeV, in particle flux units. Its importance is the radiation and high-frequency radio hazard: a sharp rise is an energetic-particle event. Read it with GOES soft X-ray and the CME brief — separately from the coronal mass ejection that can later change Zimbabwe TEC.",
    insights,
    bullets: [
      latest10 != null && peak10 != null
        ? `In the ≥10 MeV channel the latest flux is ${latest10.toFixed(2)} pfu and the peak in this window is ${peak10.toFixed(2)} pfu${floor10 != null ? `. The channel stayed between ${floor10.toFixed(2)} and ${peak10.toFixed(2)} pfu` : ""}.`
        : "No ≥10 MeV samples are available in the current NOAA feed window.",
      quiet
        ? "A particle event is a sharp rise above this background. NOAA calls it an S-scale radiation storm only after ≥10 MeV flux reaches 10 pfu. This window does not."
        : "A rise through 10 pfu in the ≥10 MeV channel is the NOAA S1 radiation-storm threshold. Read that scale separately from Kp.",
      "A flare can stay confined, with no ejection, or it can be eruptive and leave with a coronal mass ejection. An ejection can also leave with no visible flare. The ejection carries plasma and magnetic field into the solar wind, from under 200 km/s to above 2,000 km/s, and that is the structure that can later change the ionosphere and GNSS. This proton graph is the energetic-particle result: radiation and HF radio, not the first explanation of a Zimbabwe TEC change.",
    ],
  };
}

function utcStamp(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;
  const date = new Date(time);
  const day = date.getUTCDate();
  const month = date.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  const hour = String(date.getUTCHours()).padStart(2, "0");
  const minute = String(date.getUTCMinutes()).padStart(2, "0");
  return `${day} ${month} ${hour}:${minute} UTC`;
}

function nearestSample(
  times: string[] | undefined,
  values: (number | null)[] | undefined,
  iso: string,
  maxMinutes = 90,
): number | null {
  const target = Date.parse(iso);
  if (!Number.isFinite(target) || !times || !values) return null;
  let best: number | null = null;
  let bestGap = Infinity;
  for (let i = 0; i < times.length; i += 1) {
    const value = values[i];
    const time = Date.parse(times[i] ?? "");
    if (value == null || !Number.isFinite(value) || !Number.isFinite(time)) continue;
    const gap = Math.abs(time - target);
    if (gap < bestGap) {
      bestGap = gap;
      best = value;
    }
  }
  return best != null && bestGap <= maxMinutes * 60_000 ? best : null;
}

export function analyzeImfPanel(data: HeliosphericMonitorResponse | null): ChartAnalysisBlock {
  const times = data?.imf.times ?? [];
  const bz = data?.imf.bz ?? [];
  const bt = data?.imf.bt ?? [];
  const by = data?.imf.by ?? [];
  const points = times
    .map((time, index) => ({ time, bz: bz[index], bt: bt[index], by: by[index] }))
    .filter((point): point is { time: string; bz: number; bt: number | null; by: number | null } =>
      point.bz != null && Number.isFinite(point.bz));
  const speeds = (data?.solar_wind.speed ?? []).filter((value): value is number => value != null && Number.isFinite(value));
  const latestSpeed = speeds.length ? speeds[speeds.length - 1] : null;
  const slowest = speeds.length ? Math.min(...speeds) : null;
  const fastest = speeds.length ? Math.max(...speeds) : null;
  const observedKp = (data?.kp.observed ?? []).filter((value): value is number => value != null && Number.isFinite(value));
  const latestKp = observedKp.length ? observedKp[observedKp.length - 1] : null;
  const peakKp = observedKp.length ? Math.max(...observedKp) : null;
  const dst = (data?.dst?.dst ?? []).filter((value): value is number => value != null && Number.isFinite(value));
  const latestDst = dst.length ? dst[dst.length - 1] : null;

  if (!points.length) {
    return {
      lead: "This graph shows the interplanetary magnetic field just upstream of Earth, at Sun–Earth L1. White is the total strength Bt, blue is the east–west component By, and red is Bz, north positive and south negative. Its importance is coupling: a sustained southward Bz lets the solar wind drive a geomagnetic storm. The trace is read with the solar-wind speed. It is not a Kp or G-scale rating.",
      bullets: ["No IMF Bz samples are available in the current RTSW window."],
    };
  }

  const latest = points[points.length - 1];
  const south = points.reduce((best, point) => (point.bz < best.bz ? point : best), points[0]);
  const speedAtSouth = nearestSample(data?.solar_wind.times, data?.solar_wind.speed, south.time);
  const spanMs = (run: { time: string }[]) =>
    run.length ? Date.parse(run[run.length - 1].time) - Date.parse(run[0].time) : -1;
  let run: typeof points = [];
  let longest: typeof points = [];
  for (const point of points) {
    if (point.bz <= -5) run.push(point);
    else {
      if (spanMs(run) > spanMs(longest)) longest = run;
      run = [];
    }
  }
  if (spanMs(run) > spanMs(longest)) longest = run;
  const runSpeeds = longest.flatMap((point) => {
    const speed = nearestSample(data?.solar_wind.times, data?.solar_wind.speed, point.time, 70);
    return speed == null ? [] : [speed];
  });
  const runSlow = runSpeeds.length ? Math.min(...runSpeeds) : null;
  const runFast = runSpeeds.length ? Math.max(...runSpeeds) : null;
  const storm = (peakKp != null && peakKp >= 5) || (latestDst != null && latestDst <= -50);

  const field = `Most southward Bz is ${south.bz.toFixed(1)} nT at ${utcStamp(south.time)}${speedAtSouth != null ? `, with the solar wind at ${Math.round(speedAtSouth)} km/s` : ""}. Latest Bz is ${latest.bz.toFixed(1)} nT${latest.bt != null ? `, Bt ${latest.bt.toFixed(1)} nT` : ""}${latest.by != null ? `, By ${latest.by.toFixed(1)} nT` : ""}${latestSpeed != null ? `, and the solar wind is ${Math.round(latestSpeed)} km/s` : ""}.`;
  const windowSpeed = slowest != null && fastest != null
    ? ` Across this plot the solar wind stayed between ${Math.round(slowest)} and ${Math.round(fastest)} km/s.`
    : "";
  const interval = longest.length
    ? ` The longest stretch with Bz at or below −5 nT ran from ${utcStamp(longest[0].time)} to ${utcStamp(longest[longest.length - 1].time)}, reaching ${Math.min(...longest.map((point) => point.bz)).toFixed(1)} nT${runSlow != null && runFast != null ? `, while the wind was ${Math.round(runSlow)}–${Math.round(runFast)} km/s` : ""}.`
    : "";
  const indices = `${peakKp != null ? ` Observed Kp peaked at ${peakKp.toFixed(1)}${latestKp != null ? ` and the latest bar is ${latestKp.toFixed(1)}` : ""}.` : ""}${latestDst != null ? ` Latest Dst is ${Math.round(latestDst)} nT.` : ""}`;
  const verdict = storm
    ? " The displayed Kp or Dst values show geomagnetic activity, but do not identify its driver or establish a Zimbabwe GNSS impact. Dst is not a NOAA G level."
    : ` ${peakKp != null ? `The maximum displayed observed Kp is ${peakKp.toFixed(1)}, below the G1 threshold of 5.` : "Observed Kp is unavailable; a G level cannot be assigned."} Neither a single Bz sample nor solar-wind speed alone predicts a storm level.`;


  const ey =
    latestSpeed != null && Number.isFinite(latest.bz)
      ? solarWindEyMvm(latestSpeed, latest.bz)
      : null;
  const insights = [
    ...crossRelateImfToOtherGraphs({
      mostSouthBz: south.bz,
      latestBz: latest.bz,
      bzMinNtt: south.bz,
      bzLatestNtt: latest.bz,
      windPeakKms: fastest,
      windLatestKms: latestSpeed,
      peakKp,
      troughDst: latestDst,
    }),
    longest.length
      ? `Longest Bz ≤ −5 nT interval in this window: ${utcStamp(longest[0].time)} → ${utcStamp(longest[longest.length - 1].time)} (most southward ${Math.min(...longest.map((p) => p.bz)).toFixed(1)} nT).`
      : "No sustained Bz ≤ −5 nT interval is resolved in this RTSW window.",
    ey != null
      ? `Estimated dawn–dusk electric field Ey ≈ ${ey.toFixed(2)} mV/m (−V×Bz×10⁻³); instantaneous Ey alone does not set storm intensity.`
      : "Ey cannot be estimated without paired speed and Bz samples.",
  ];

  return buildScientificBlock({
    assessment:
      "Interplanetary magnetic field at Sun–Earth L1 (Bt white, By blue, Bz red; north positive). Coupling efficiency depends on Bz persistence with solar-wind speed — cross-read wind, Kp/Dst and Zimbabwe TEC; this is not a Kp or NOAA G-scale rating.",
    insights,
    bullets: [
      `${field}${windowSpeed}`,
      `${interval.trim()} ${indices}${verdict}`.trim(),
      "Southward Bz can favour coupling, but field strength, duration, solar-wind speed and magnetospheric preconditioning also matter.",
    ],
    sections: {
      whatHappening: `${field}${windowSpeed}`,
      whyHappening:
        "Dayside magnetic reconnection opens when IMF Bz is southward, allowing solar-wind energy into the magnetosphere. Sustained intervals matter more than brief spikes.",
      trends: interval.trim() || "No sustained southward run detected in the displayed RTSW samples.",
      zimbabweImpact:
        "Possible low-latitude electrodynamic effects (PPEF / disturbance dynamo) only if coupling persists and geomagnetic indices respond. Verify against Zimbabwe CORS VTEC, ROTI and S4 — do not infer GNSS degradation from Bz alone.",
      forecast:
        "If southward Bz persists with elevated speed, geomagnetic activity can intensify. A return to northward Bz generally reduces dayside reconnection efficiency.",
      recommendations:
        "Monitor Bz duration, solar-wind speed/density, SYM-H/Dst, Kp, and Zimbabwe TEC/S4 together. Escalate advisories only when local measurements and operational thresholds justify it.",
      confidence: points.length
        ? `Based on ${points.length} RTSW Bz samples in the displayed window. Competing drivers and data gaps remain possible.`
        : "Insufficient IMF samples.",
    },
    confidence: `Moderate for coupling discussion; local infrastructure impacts require Zimbabwe observations (${points.length} Bz samples).`,
  });
}

/** Optional NOAA/SolarHam brief used to name flares, Earth-facing regions and ejections. */
export type SolarWindBriefContext = {
  earth_facing_region_count?: number | null;
  spotted_region_count?: number | null;
  c_percent?: number | null;
  m_percent?: number | null;
  x_percent?: number | null;
  flares_today?: { label: string; c_count: number; m_count: number; x_count: number } | null;
  flares_yesterday?: { label: string; c_count: number; m_count: number; x_count: number } | null;
  earth_directed_cme?: boolean | null;
  coronal_hole_stream?: boolean | null;
  stream_polarity?: string | null;
  storm_window?: string | null;
  expected_kp?: number | null;
  expected_kp_scale?: string | null;
  expected_kp_window?: string | null;
  regions?: { number: number; c_percent: number; m_percent: number; x_percent: number }[];
  monitor_regions?: {
    number: number;
    limb: boolean;
    flare_today: string | null;
    flare_yesterday: string | null;
    magnetic_class: string | null;
  }[];
} | null;

function flareDaySentence(
  label: string,
  day: { label: string; c_count: number; m_count: number; x_count: number } | null | undefined,
): string | null {
  if (!day) return null;
  const bits = [
    day.c_count > 0 ? `${day.c_count} C-class` : null,
    day.m_count > 0 ? `${day.m_count} M-class` : null,
    day.x_count > 0 ? `${day.x_count} X-class` : null,
  ].filter(Boolean);
  if (!bits.length) {
    return `${label}: ${day.label}. No C-, M- or X-class flares are counted in that GOES summary.`;
  }
  return `${label}: ${day.label} — ${bits.join(", ")}.`;
}

function earthFacingActivitySentence(brief: SolarWindBriefContext): string {
  if (!brief) {
    return "Earth-facing sunspot / flare catalogue is unavailable in this sample — C/M/X classes and eruption status are not invented.";
  }

  const facing = brief.earth_facing_region_count ?? brief.spotted_region_count;
  const parts: string[] = [];
  if (facing == null) {
    parts.push("Earth-facing region count is unavailable.");
  } else {
    parts.push(
      `${facing} Earth-facing sunspot region${facing === 1 ? "" : "s"} ${facing === 1 ? "is" : "are"} reported on the NOAA disk summary.`,
    );
  }

  const chanceBits = [
    brief.c_percent != null ? `C-class ${brief.c_percent}%` : null,
    brief.m_percent != null ? `M-class ${brief.m_percent}%` : null,
    brief.x_percent != null ? `X-class ${brief.x_percent}%` : null,
  ].filter(Boolean);
  if (chanceBits.length) {
    parts.push(
      `NOAA whole-disk flare probabilities for the forecast day: ${chanceBits.join(", ")}. Those are chances of C-, M- or X-class flares erupting, not a guarantee of an Earth-directed ejection.`,
    );
  }

  const today = flareDaySentence("GOES flares today", brief.flares_today);
  const yesterday = flareDaySentence("GOES flares yesterday", brief.flares_yesterday);
  if (today) parts.push(today);
  if (yesterday) parts.push(yesterday);

  const monitors = brief.monitor_regions ?? [];
  const earthFacingMonitors = monitors.filter((region) => !region.limb);
  const limbMonitors = monitors.filter((region) => region.limb);
  if (earthFacingMonitors.length) {
    const named = earthFacingMonitors
      .map((region) => {
        const flare =
          region.flare_today
            ? ` flared ${region.flare_today} today`
            : region.flare_yesterday
              ? ` flared ${region.flare_yesterday} yesterday`
              : " has no listed C/M/X flare in the monitor summary";
        const mag = region.magnetic_class ? ` (${region.magnetic_class})` : "";
        return `Region ${region.number}${mag}${flare}`;
      })
      .slice(0, 6);
    parts.push(
      `Earth-facing active regions on the monitor: ${named.join("; ")}${
        earthFacingMonitors.length > 6 ? `; +${earthFacingMonitors.length - 6} more` : ""
      }.`,
    );
  }
  if (limbMonitors.length) {
    parts.push(
      `${limbMonitors.length} region${limbMonitors.length === 1 ? "" : "s"} sit at the limb and are not treated as Earth-facing centers.`,
    );
  }

  const highM = (brief.regions ?? []).filter((region) => region.m_percent >= 30);
  const highX = (brief.regions ?? []).filter((region) => region.x_percent >= 10);
  if (highM.length || highX.length) {
    const mText = highM.length
      ? highM.map((region) => `${region.number} (M ${region.m_percent}%)`).join(", ")
      : null;
    const xText = highX.length
      ? highX.map((region) => `${region.number} (X ${region.x_percent}%)`).join(", ")
      : null;
    parts.push(
      [
        mText ? `Elevated M-class probability on region(s) ${mText}` : null,
        xText ? `elevated X-class probability on region(s) ${xText}` : null,
      ]
        .filter(Boolean)
        .join("; ") + ".",
    );
  }

  if (brief.earth_directed_cme === true) {
    parts.push(
      "NOAA's coronagraph assessment reports an Earth-directed coronal mass ejection — plasma has left the Sun toward Earth.",
    );
  } else if (brief.earth_directed_cme === false) {
    parts.push("NOAA's coronagraph assessment reports no Earth-directed coronal mass ejection in the current check.");
  } else {
    parts.push("Earth-directed CME status is unavailable from the current brief.");
  }

  if (brief.coronal_hole_stream) {
    const polarity = brief.stream_polarity ? `${brief.stream_polarity}-polarity ` : "";
    const window = brief.storm_window ? ` Arrival / storm window: ${brief.storm_window}.` : "";
    parts.push(`A ${polarity}coronal-hole high-speed stream is in the NOAA forecast.${window}`);
  }

  if (brief.expected_kp != null) {
    const scale = brief.expected_kp_scale ? ` (${brief.expected_kp_scale})` : "";
    const window = brief.expected_kp_window ? ` for ${brief.expected_kp_window}` : "";
    parts.push(`Greatest expected 3-hour Kp${window}: ${brief.expected_kp}${scale}.`);
  }

  return parts.join(" ");
}

function windDriverFromMeasurements(opts: {
  crossedFast: boolean;
  peakSpeed: number;
  densest: number | null;
  hottest: number | null;
  bz: number | null;
}): string {
  const { crossedFast, peakSpeed, densest, hottest, bz } = opts;
  const shockLike =
    crossedFast &&
    densest != null &&
    densest >= 5 &&
    hottest != null &&
    hottest >= 200_000;
  const parts: string[] = [];
  if (shockLike) {
    parts.push(
      `In this RTSW window the wind reached ${Math.round(peakSpeed)} km/s with density up to ${densest.toFixed(1)} cm⁻³ and proton temperature up to ${Math.round(hottest).toLocaleString()} K — the measured signature of a shock or CME-sheath passage at L1.`,
    );
  } else if (crossedFast) {
    parts.push(
      `In this RTSW window the wind crossed and held above the 500 km/s fast-stream line (peak ${Math.round(peakSpeed)} km/s). That is the measured high-speed stream at L1; assign the solar driver from the flare / CME / coronal-hole catalogue above, not from speed alone.`,
    );
  } else {
    parts.push(
      `In this RTSW window the wind stayed below the 500 km/s fast-stream line (peak ${Math.round(peakSpeed)} km/s) — measured slow wind at L1.`,
    );
  }
  if (bz == null) {
    parts.push("IMF Bz is unavailable at the latest wind sample, so southward coupling cannot be confirmed from this plot.");
  } else if (bz <= -5) {
    parts.push(
      `Latest Bz is ${bz.toFixed(1)} nT (southward). Coupling is open while this holds; a geomagnetic storm sentence still needs observed Kp ≥ 5 or Dst ≤ −50 nT together with Zimbabwe TEC/S4.`,
    );
  } else {
    parts.push(
      `Latest Bz is ${bz.toFixed(1)} nT. Southward Bz at or below −5 nT has to hold with this wind before Kp ≥ 5 or Dst ≤ −50 nT can be written as a storm.`,
    );
  }
  return parts.join(" ");
}

export function analyzeSolarWindPanel(
  data: HeliosphericMonitorResponse | null,
  brief: SolarWindBriefContext = null,
): ChartAnalysisBlock {
  const times = data?.solar_wind.times ?? [];
  const speed = data?.solar_wind.speed ?? [];
  const density = data?.solar_wind.density ?? [];
  const temperature = data?.solar_wind.temperature ?? [];
  const samples = times.map((time, index) => ({
    time,
    speed: speed[index],
    density: density[index],
    temperature: temperature[index],
  })).filter((sample): sample is { time: string; speed: number; density: number | null; temperature: number | null } =>
    sample.speed != null && Number.isFinite(sample.speed));

  if (!samples.length) {
    return {
      lead: "This graph shows the solar wind at Sun–Earth L1. Yellow is speed, blue is density, and orange is proton temperature. The dashed line at 500 km/s marks a fast stream. Name the driver from measured C/M/X flares, Earth-facing regions and CME status — not from generic wording.",
      bullets: [
        "No solar-wind plasma samples are available in the current RTSW window.",
        earthFacingActivitySentence(brief),
      ],
    };
  }

  const latest = samples[samples.length - 1];
  const peak = samples.reduce((best, sample) => (sample.speed > best.speed ? sample : best), samples[0]);
  const slowest = Math.min(...samples.map((sample) => sample.speed));
  const densest = samples.filter((sample) => sample.density != null && Number.isFinite(sample.density))
    .reduce<(typeof samples)[number] | null>((best, sample) => (!best || (sample.density as number) > (best.density as number) ? sample : best), null);
  const hottest = samples.filter((sample) => sample.temperature != null && Number.isFinite(sample.temperature))
    .reduce<(typeof samples)[number] | null>((best, sample) => (!best || (sample.temperature as number) > (best.temperature as number) ? sample : best), null);
  const crossedFast = samples.some((sample) => sample.speed >= 500);
  const bz = nearestSample(data?.imf.times, data?.imf.bz, latest.time);

  const now = `Latest solar wind is ${Math.round(latest.speed)} km/s at ${utcStamp(latest.time)}${latest.density != null ? `, density ${latest.density.toFixed(1)} cm⁻³` : ""}${latest.temperature != null ? `, proton temperature ${Math.round(latest.temperature).toLocaleString()} K` : ""}${bz != null ? `, with Bz ${bz.toFixed(1)} nT` : ""}.`;
  const range = `Across this plot the speed stayed between ${Math.round(slowest)} and ${Math.round(peak.speed)} km/s. The peak, ${Math.round(peak.speed)} km/s, was at ${utcStamp(peak.time)}.${crossedFast ? " The trace crossed the 500 km/s fast-stream line." : " The trace stayed under the 500 km/s fast-stream line."}`;
  const plasma = `${densest?.density != null ? `Density peaked at ${densest.density.toFixed(1)} cm⁻³ at ${utcStamp(densest.time)}. ` : ""}${hottest?.temperature != null ? `Proton temperature peaked at ${Math.round(hottest.temperature).toLocaleString()} K at ${utcStamp(hottest.time)}.` : ""}`.trim();
  const solarActivity = earthFacingActivitySentence(brief);
  const driver = windDriverFromMeasurements({
    crossedFast,
    peakSpeed: peak.speed,
    densest: densest?.density ?? null,
    hottest: hottest?.temperature ?? null,
    bz,
  });

  const stats = seriesStats(samples.map((s) => s.speed));
  const pdyn =
    latest.density != null
      ? solarWindDynamicPressureNpa(latest.density, latest.speed)
      : null;
  const observedKp = (data?.kp.observed ?? []).filter((value): value is number => value != null && Number.isFinite(value));
  const peakKp = observedKp.length ? Math.max(...observedKp) : null;
  const dstVals = (data?.dst?.dst ?? []).filter((value): value is number => value != null && Number.isFinite(value));
  const troughDst = dstVals.length ? Math.min(...dstVals) : null;
  const insights = [
    ...crossRelateSolarWindToOtherGraphs({
      peakSpeed: peak.speed,
      latestSpeed: latest.speed,
      windPeakKms: peak.speed,
      windLatestKms: latest.speed,
      bzMinNtt: bz,
      bzLatestNtt: bz,
      peakKp,
      troughDst,
      coronalHoleStream: brief?.coronal_hole_stream ?? null,
      earthDirectedCme: brief?.earth_directed_cme ?? null,
    }),
    pdyn != null
      ? `Proton-only dynamic pressure Pdyn ≈ ${pdyn.toFixed(2)} nPa (1.6726×10⁻⁶ n V²).`
      : "Dynamic pressure not computed (density missing at the latest sample).",
    stats.pctChange != null
      ? `Window speed change vs start: ${stats.pctChange >= 0 ? "+" : ""}${stats.pctChange.toFixed(1)}%.`
      : null,
  ].filter((line): line is string => Boolean(line));

  return buildScientificBlock({
    assessment:
      "Solar wind at Sun–Earth L1 (speed yellow, density blue, proton temperature orange; 500 km/s marks a fast stream). Read with IMF Bz, GOES M/X, Kp/Dst and the flare/CME catalogue — speed alone is not a storm forecast.",
    insights,
    bullets: [now, range, plasma, solarActivity, driver].filter(Boolean),
    sections: {
      whatHappening: now,
      whyHappening: driver,
      trends: `${range} ${plasma}`.trim(),
      zimbabweImpact:
        "High-speed streams or CME sheaths can later disturb the low-latitude ionosphere. Confirm any Zimbabwe impact with CORS VTEC/ROTI/S4 and GNSS performance — do not treat L1 speed as a local outage.",
      forecast:
        "Outlook depends on whether elevated speed coincides with sustained southward IMF and whether an Earth-directed CME is independently confirmed.",
      recommendations:
        "Keep joint watch on speed, density, Bz, Kp/Dst and Zimbabwe TEC/S4. Do not escalate national products on wind speed alone.",
      confidence: `Deterministic RTSW window (${samples.length} speed samples). Catalogue fields may be incomplete.`,
    },
    confidence: `Quantitative wind metrics from ${samples.length} samples; storm attribution still needs Bz + indices + local TEC.`,
  });
}

export function analyzeKpForecastPanel(data: HeliosphericMonitorResponse | null): ChartAnalysisBlock {
  const kpTimes = data?.kp.times ?? [];
  const observed = kpTimes.map((time, index) => ({ time, value: data?.kp.observed?.[index] }))
    .filter((point): point is { time: string; value: number } => point.value != null && Number.isFinite(point.value));
  const predicted = kpTimes.map((time, index) => ({ time, value: data?.kp.predicted?.[index] }))
    .filter((point): point is { time: string; value: number } => point.value != null && Number.isFinite(point.value));
  const dstTimes = data?.dst?.times ?? [];
  const dstPoints = dstTimes.map((time, index) => ({ time, value: data?.dst?.dst?.[index] }))
    .filter((point): point is { time: string; value: number } => point.value != null && Number.isFinite(point.value));
  const speeds = (data?.solar_wind.speed ?? []).filter((value): value is number => value != null && Number.isFinite(value));
  const latestSpeed = speeds.length ? speeds[speeds.length - 1] : null;
  const peakSpeed = speeds.length ? Math.max(...speeds) : null;

  if (!observed.length && !dstPoints.length) {
    return {
      lead: "This graph shows the planetary magnetic response. The bars are Kp, from 0 to 9: green observed, amber estimated, and cyan the NOAA prediction. The line underneath is the Kyoto Dst ring current in nanotesla. Its importance is whether the field at Earth has already become a storm. NOAA G-scale wording is for high latitudes; Zimbabwe is checked with TEC and scintillation.",
      bullets: ["No observed Kp bars or Dst samples are available in the current NOAA window."],
    };
  }

  const latestKp = observed.length ? observed[observed.length - 1] : null;
  const peakKp = observed.length ? observed.reduce((best, point) => (point.value > best.value ? point : best), observed[0]) : null;
  const peakPred = predicted.length ? predicted.reduce((best, point) => (point.value > best.value ? point : best), predicted[0]) : null;
  const latestDst = dstPoints.length ? dstPoints[dstPoints.length - 1] : null;
  const lowDst = dstPoints.length ? dstPoints.reduce((best, point) => (point.value < best.value ? point : best), dstPoints[0]) : null;
  const storm = (peakKp != null && peakKp.value >= 5) || (lowDst != null && lowDst.value <= -50);

  const kpLine = latestKp
    ? `Latest observed Kp is ${latestKp.value.toFixed(2)} at ${utcStamp(latestKp.time)}.${peakKp ? ` The highest observed bar is ${peakKp.value.toFixed(2)} at ${utcStamp(peakKp.time)}.` : ""}${peakPred ? ` The highest NOAA predicted bar is ${peakPred.value.toFixed(2)} at ${utcStamp(peakPred.time)}.` : ""}`
    : "No observed Kp bars are available in the current NOAA forecast window.";
  const dstLine = latestDst
    ? `Latest Dst is ${Math.round(latestDst.value)} nT at ${utcStamp(latestDst.time)}.${lowDst ? ` The most negative Dst in this plot is ${Math.round(lowDst.value)} nT at ${utcStamp(lowDst.time)}.` : ""}${lowDst && lowDst.value <= -50 ? " That has reached the −50 nT weak-storm level." : " Dst near −50 nT is a weak storm and near −100 nT is a clear main phase. This line has not reached −50 nT."}`
    : "No Kyoto Dst samples are available in this window.";
  const windLine = latestSpeed != null
    ? `The solar wind with these bars is ${Math.round(latestSpeed)} km/s now${peakSpeed != null ? `, and the fastest speed in the same window is ${Math.round(peakSpeed)} km/s` : ""}.`
    : "";
  const verdict = storm
    ? "Kp has reached 5 or Dst has fallen through −50 nT, so this is a geomagnetic storm. For Zimbabwe, check whether TEC or S4 left the quiet-day curve while Bz was south."
    : `A peak of ${peakKp ? peakKp.value.toFixed(2) : "this size"} is ${peakKp && peakKp.value >= 4 ? "active" : "unsettled"}. Kp 5 would be G1. Zimbabwe is near 20°S, so the local check is TEC and scintillation on the CORS network.`;

  const bzVals = (data?.imf.bz ?? []).filter((value): value is number => value != null && Number.isFinite(value));
  const bzMin = bzVals.length ? Math.min(...bzVals) : null;
  const g1Count = observed.filter((point) => point.value >= 5).length;
  const activeKp4Count = observed.filter((point) => point.value >= 4 && point.value < 5).length;
  const dstThrough50Count = dstPoints.filter((point) => point.value <= -50).length;
  const insights = crossRelateKpDstToSolarDrivers({
    peakKp: peakKp ? { time: Date.parse(peakKp.time), value: peakKp.value } : null,
    troughDst: lowDst ? { time: Date.parse(lowDst.time), value: lowDst.value } : null,
    g1Count,
    activeKp4Count,
    dstThrough50Count,
    windPeakKms: peakSpeed,
    bzMinNtt: bzMin,
  });

  return {
    lead: "This graph shows the planetary magnetic response. The bars are Kp, from 0 to 9: green observed, amber estimated, and cyan the NOAA prediction. The line underneath is the Kyoto Dst ring current in nanotesla. Its importance is whether the field at Earth has already become a storm — read after GOES M/X and L1 wind/Bz. NOAA G-scale wording is for high latitudes; Zimbabwe is checked with TEC and scintillation.",
    insights,
    bullets: [kpLine, dstLine, `${windLine} ${verdict}`.trim()],
  };
}

export function analyzeHeliosphericPanel(
  id: HeliosphericPanelId,
  data: HeliosphericMonitorResponse | null,
  brief: SolarWindBriefContext = null,
): ChartAnalysisBlock {
  switch (id) {
    case "overview":
      return analyzeHeliosphericOverview();
    case "protons":
      return analyzeProtonFluxPanel(data, brief);
    case "imf":
      return analyzeImfPanel(data);
    case "solar_wind":
      return analyzeSolarWindPanel(data, brief);
    case "kp":
      return analyzeKpForecastPanel(data);
  }
}
