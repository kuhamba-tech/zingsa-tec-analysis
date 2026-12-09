import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import type { SolarArchiveDay, SolarBriefResponse, SolarMonitorRegion } from "./api";

type FlarePeak = { x: number; label: string };

function utcStamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function classText(value: string | null | undefined): string {
  return (value || "").trim().toLowerCase();
}

function earthFacingSpots(brief: SolarBriefResponse | null): SolarMonitorRegion[] {
  return (brief?.monitor_regions ?? []).filter(
    (region) => region.kind === "spot" && Math.abs(region.central_meridian_deg) < 90,
  );
}

function complexityCounts(regions: SolarMonitorRegion[]) {
  const tally = { alpha: 0, beta: 0, gamma: 0, delta: 0 };
  for (const region of regions) {
    const text = classText(region.magnetic_class);
    if (text.includes("alpha")) tally.alpha += 1;
    if (text.includes("beta")) tally.beta += 1;
    if (text.includes("gamma")) tally.gamma += 1;
    if (text.includes("delta")) tally.delta += 1;
  }
  return tally;
}

function weekPeaks(peaks: FlarePeak[], nowMs = Date.now()): FlarePeak[] {
  const start = nowMs - 8 * 86_400_000;
  return peaks
    .filter((peak) => Number.isFinite(peak.x) && peak.x >= start && peak.x <= nowMs + 86_400_000)
    .sort((a, b) => a.x - b.x);
}

function cmdBand(cmd: number): string {
  const abs = Math.abs(cmd);
  if (abs < 20) return "near disk centre (strongly Earth-facing)";
  if (abs < 45) return "mid-disk Earth-facing";
  if (abs < 70) return "western/eastern Earth-facing sector";
  if (abs < 90) return "near the limb but still Earth-facing";
  return "at or beyond the limb";
}

/**
 * Plain-language weekly reading of the Sun for SDO disks, flares and coronal-hole context.
 * Uses only measured brief / catalogue fields — never invents holes or flares.
 */
export function analyzeWeeklySunDevelopment(opts: {
  brief: SolarBriefResponse | null;
  peaks?: FlarePeak[];
  archive?: SolarArchiveDay | null;
  selectedDay?: string | null;
}): ChartAnalysisBlock {
  const { brief, archive = null, selectedDay = null } = opts;
  const peaks = weekPeaks(opts.peaks ?? []);
  const facing = earthFacingSpots(brief);
  const counts = complexityCounts(facing);
  const events = (brief?.sun_events ?? []).filter((event) => /^[CMX]/i.test(event.flare_class));
  const mCount = [...peaks, ...events.map((e) => ({ label: e.flare_class }))].filter((row) =>
    /^M/i.test(row.label),
  ).length;
  const xCount = [...peaks, ...events.map((e) => ({ label: e.flare_class }))].filter((row) =>
    /^X/i.test(row.label),
  ).length;
  const cToday = brief?.flares_today?.c_count ?? null;
  const mToday = brief?.flares_today?.m_count ?? null;
  const xToday = brief?.flares_today?.x_count ?? null;
  const cYday = brief?.flares_yesterday?.c_count ?? null;
  const mYday = brief?.flares_yesterday?.m_count ?? null;
  const xYday = brief?.flares_yesterday?.x_count ?? null;

  const peakLines = peaks.slice(-6).map((peak) => `${peak.label} peaked ${utcStamp(peak.x)}`);
  const complexFacing = facing
    .filter((region) => {
      const text = classText(region.magnetic_class);
      return text.includes("gamma") || text.includes("delta");
    })
    .map((region) => {
      const cls = region.magnetic_class?.trim() || "unknown class";
      return `AR ${region.number} (${cls}) is ${cmdBand(region.central_meridian_deg)}`;
    });

  const holeLine =
    brief?.coronal_hole_stream === true
      ? `NOAA forecast context flags a coronal-hole high-speed stream${brief.stream_polarity ? ` (${brief.stream_polarity} polarity)` : ""}. Dark patches on AIA 193 Å are candidate open-field regions; arrival at Earth still needs measured solar-wind speed and Bz.`
      : brief?.coronal_hole_stream === false
        ? "No coronal-hole high-speed stream is flagged in the current NOAA forecast context. Dark AIA 193 Å patches can still be present without an immediate Earth-directed stream claim."
        : "Coronal-hole stream status is unavailable in the brief. On AIA 193 Å, darker irregular patches are candidate coronal holes — treat outlines as candidates until wind arrives at L1.";

  const development =
    counts.delta > 0
      ? "Magnetic complexity includes delta structure — the Earth-facing disk is in a higher flare-risk magnetic state."
      : counts.gamma > 0
        ? "At least one gamma-class Earth-facing region is present — complexity is elevated and can sustain further M-class flares."
        : counts.beta > 0
          ? "Earth-facing regions are mostly bipolar (beta). Activity can continue at moderate levels without requiring a delta region."
          : facing.length
            ? "Earth-facing spotted regions are relatively simple magnetically."
            : "No Earth-facing spotted regions are listed in the latest NOAA monitor summary.";

  const weekFlare =
    peakLines.length > 0
      ? `Past-week M/X catalogue peaks on this Analysis window: ${peakLines.join("; ")}.`
      : events.length > 0
        ? `Recent GOES C/M/X events in the solar brief: ${events
            .slice(-5)
            .map((e) => `${e.flare_class}${e.region != null ? ` AR ${e.region}` : ""} on ${e.date}`)
            .join("; ")}.`
        : "No M/X flare peaks are listed for this window yet — the Sun may still be producing C-class activity.";

  const daily =
    brief?.flares_today || brief?.flares_yesterday
      ? `Daily GOES counts — today ${brief.flares_today?.label ?? "unavailable"}; yesterday ${brief.flares_yesterday?.label ?? "unavailable"} (C ${cYday ?? "—"} / M ${mYday ?? "—"} / X ${xYday ?? "—"} yesterday · C ${cToday ?? "—"} / M ${mToday ?? "—"} / X ${xToday ?? "—"} today).`
      : "Daily GOES C/M/X counts for today and yesterday are not available.";

  const archiveNote = archive
    ? `SDO archive day ${selectedDay ?? "selected"} has ${archive.flare_regions?.length ?? 0} located flare marker${(archive.flare_regions?.length ?? 0) === 1 ? "" : "s"} and ${(archive.regions ?? []).length} numbered region${(archive.regions ?? []).length === 1 ? "" : "s"} on the 193 Å frame.`
    : selectedDay
      ? `SDO archive for ${selectedDay} is still loading or unavailable — disks refresh when the frame arrives.`
      : "SDO archive frames are not attached to this reading.";

  const insights = [
    weekFlare,
    mCount || xCount
      ? `Catalogue tally in this reading: ${mCount} M-class and ${xCount} X-class markers — compare with labelled peaks on the GOES X-ray chart (Live Metric / Solar Activity).`
      : "No M/X markers are attached to this reading yet — C-class activity may still be present on GOES.",
    `Earth-facing spotted regions now: ${facing.length}${brief?.earth_facing_region_count != null ? ` (brief count ${brief.earth_facing_region_count})` : ""}. ${development}`,
    holeLine,
    brief?.earth_directed_cme === true
      ? "Earth-directed CME flagged — cross-read L1 solar wind / Bz and Kp/Dst; the disk does not time the shock."
      : "No confirmed Earth-directed CME in this brief — M flares still need Live Metric wind/Bz before a storm sentence.",
    "Chain: SDO disk / ARs → GOES M/X → (CME or CH stream) → L1 wind/Bz → Kp/Dst → Zimbabwe VTEC/S4.",
  ].filter(Boolean);

  return {
    lead: "What the Sun has been doing: AIA 131 Å highlights hot flare loops; AIA 193 Å shows the hotter corona and darker candidate coronal holes. Earth-facing active regions rotate across the disk in about two weeks — only the Earth-facing half can send flares and streams toward us. Cross-read GOES X-ray and Live Metric Kp/Dst.",
    insights,
    bullets: [
      `How to read the images: bright patches on 131 Å are flare-active plasma; dark irregular voids on 193 Å are candidate coronal holes where faster wind can escape. Blue/white numbers mark NOAA Earth-facing active regions.`,
      weekFlare,
      daily,
      mCount || xCount
        ? `Catalogue tally in this reading: ${mCount} M-class and ${xCount} X-class markers (window-dependent; not a full NOAA monthly total).`
        : "No M/X markers are attached to this reading yet.",
      `Earth-facing spotted regions now: ${facing.length}${brief?.earth_facing_region_count != null ? ` (brief count ${brief.earth_facing_region_count})` : ""}. Magnetic mix — α ${counts.alpha}, β ${counts.beta}, γ ${counts.gamma}, δ ${counts.delta}.`,
      development,
      ...(complexFacing.length ? complexFacing.slice(0, 4) : ["No gamma/delta Earth-facing region is named in the current monitor list."]),
      holeLine,
      brief?.earth_directed_cme === true
        ? "An Earth-directed CME is reported in the brief — watch L1 plasma and Bz for arrival; the disk alone does not time the shock."
        : brief?.earth_directed_cme === false
          ? "No Earth-directed CME is reported in the current brief."
          : "Earth-directed CME status is unavailable in the brief.",
      archiveNote,
      `Flaring probabilities (whole-disk NOAA): C ${brief?.c_percent ?? "—"}% · M ${brief?.m_percent ?? "—"}% · X ${brief?.x_percent ?? "—"}%.`,
      "Zimbabwe impact: an Earth-facing M/X flare can disturb dayside TEC within minutes. A coronal-hole stream matters only after faster wind arrives with southward Bz — confirm on Live Metric Kp, Dst, wind and CORS VTEC/S4 before changing GNSS operations.",
    ],
  };
}

export function analyzeActiveRegionComplexity(brief: SolarBriefResponse | null): ChartAnalysisBlock {
  const facing = earthFacingSpots(brief);
  const counts = complexityCounts(facing);
  const named = facing
    .slice()
    .sort((a, b) => Math.abs(a.central_meridian_deg) - Math.abs(b.central_meridian_deg))
    .slice(0, 6)
    .map((region) => {
      const cls = region.magnetic_class?.trim() || "class unavailable";
      return `AR ${region.number} · ${cls} · ${cmdBand(region.central_meridian_deg)} · CMD ${region.central_meridian_deg.toFixed(0)}°`;
    });
  return {
    lead: "Active Region & Sunspot Inspector lists Earth-facing spotted regions and their magnetic complexity. Alpha is simple; beta is bipolar; gamma/delta add complexity and raise flare potential.",
    bullets: [
      facing.length
        ? `${facing.length} Earth-facing spotted region${facing.length === 1 ? "" : "s"} on the NOAA monitor.`
        : "No Earth-facing spotted regions are available in the latest NOAA summary.",
      `Complexity counts — Alpha ${counts.alpha}, Beta ${counts.beta}, Gamma ${counts.gamma}, Delta ${counts.delta}.`,
      ...named,
      "Regions near central meridian are most Earth-facing. Limb regions are rotating on or off the disk and are less directly coupled to Earth.",
      "Zimbabwe impact: rising gamma/delta complexity raises the chance of M/X flares that can briefly lift dayside TEC. Local GNSS decisions still need measured VTEC and S4.",
    ],
  };
}

export function analyzeAnnotatedCoronalHoleDisk(brief: SolarBriefResponse | null): ChartAnalysisBlock {
  return {
    lead: "Annotated AIA 193 Å shows the Earth-facing corona. Blue outlines mark the darkest on-disk patches as candidate coronal holes — places where the magnetic field is more open and faster solar wind can leave the Sun.",
    bullets: [
      brief?.coronal_hole_stream === true
        ? `Forecast context: coronal-hole stream flagged${brief.stream_polarity ? ` (${brief.stream_polarity})` : ""}. Expect possible elevated wind in the following 1–4 days — arrival is proven only by L1 speed/density measurements.`
        : brief?.coronal_hole_stream === false
          ? "No coronal-hole stream is flagged now. Candidate dark patches may still exist without a confirmed Earth-bound fast stream."
          : "Coronal-hole stream flag unavailable — treat blue outlines as candidates only.",
      brief?.earth_facing_region_count != null
        ? `${brief.earth_facing_region_count} Earth-facing region centre${brief.earth_facing_region_count === 1 ? "" : "s"} on the NOAA disk summary.`
        : "Earth-facing region count unavailable.",
      "Hole location matters: a hole near disk centre is more Earth-aligned than one at the limb. As the Sun rotates (~13°/day), yesterday’s western hole can leave the Earth-facing view and a new eastern hole can rotate in.",
      "Zimbabwe impact: coronal-hole wind is a delayed driver. Watch solar-wind speed and Bz on Live Metrics; quiet Bz often means little mid-latitude GNSS effect even in a fast stream.",
    ],
  };
}
