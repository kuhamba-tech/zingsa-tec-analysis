import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import {
  crossRelateGnssToOtherGraphs,
  crossRelateKpDstToSolarDrivers,
  crossRelateSolarWindToOtherGraphs,
  type CrossGraphSnapshot,
} from "./dashboardChartAnalysis";
import type { SolarActivityFull } from "./types";
import type { SolarBriefResponse } from "./api";

function flareClassToFlux(cls: string | null | undefined): number | null {
  const text = (cls || "").trim().toUpperCase();
  const match = text.match(/^([CMX])\s*([0-9]+(?:\.[0-9]+)?)/);
  if (!match) return null;
  const letter = match[1]!;
  const num = Number(match[2]);
  if (!Number.isFinite(num)) return null;
  if (letter === "C") return num * 1e-6;
  if (letter === "M") return num * 1e-5;
  return num * 1e-4;
}

function snapFromSolar(
  solar: SolarActivityFull | null,
  brief: SolarBriefResponse | null,
  kp: number | null,
): CrossGraphSnapshot {
  const speed = solar?.solar_wind?.speed ?? null;
  const bz = solar?.solar_wind?.bz ?? null;
  const flux = flareClassToFlux(solar?.flare_class);
  const flares =
    flux != null && flux >= 1e-5
      ? [{ time: Date.now(), flux, label: solar?.flare_class?.trim() || undefined }]
      : [];
  return {
    flares,
    windPeakKms: speed,
    windLatestKms: speed,
    bzMinNtt: bz,
    bzLatestNtt: bz,
    peakKp: kp,
    coronalHoleStream: brief?.coronal_hole_stream ?? null,
    earthDirectedCme: brief?.earth_directed_cme ?? null,
  };
}

export function analyzeEarthsideSolarNews(
  solar: SolarActivityFull | null,
  brief: SolarBriefResponse | null,
  kp: number | null,
): ChartAnalysisBlock {
  const flare = solar?.flare_class?.trim() || null;
  const speed = solar?.solar_wind?.speed ?? null;
  const bz = solar?.solar_wind?.bz ?? null;
  const facing = brief?.earth_facing_region_count;
  const spotted = brief?.spotted_region_count;
  const snap = snapFromSolar(solar, brief, kp);
  const insights = [
    ...crossRelateSolarWindToOtherGraphs(snap),
    facing != null || spotted != null
      ? `Earth-facing disk: ${facing ?? "n/a"} facing / ${spotted ?? "n/a"} spotted NOAA regions — only facing centres strongly illuminate dayside TEC.`
      : "Earth-facing region counts are not yet available from the solar brief.",
    "Open Live Metric Timelines for GOES X-ray, wind/Bz and Kp/Dst, then Zimbabwe Ionospheric Response for VTEC/S4 confirmation.",
  ];
  return {
    lead: "Earthside solar news summarises the visible disk, Earth-facing regions, and the L1 wind state that can affect Zimbabwe GNSS within hours to a day — cross-read the Live Metric and Zimbabwe tabs.",
    insights,
    bullets: [
      flare
        ? `Latest reported flare class: ${flare}.`
        : "No flare class is available from the current solar activity payload.",
      spotted != null || facing != null
        ? `Earth-facing region count: ${facing ?? "n/a"} spotted centres among ${spotted ?? "n/a"} NOAA regions.`
        : "Earth-facing region counts are not yet available from the solar brief.",
      speed != null
        ? `Solar wind speed ${Math.round(speed)} km/s${bz != null ? ` · Bz ${bz.toFixed(1)} nT` : ""}.`
        : "Solar wind readings are not available in this snapshot.",
      kp != null
        ? `Planetary Kp is ${kp.toFixed(1)} — use it with Bz before calling a Zimbabwe storm effect.`
        : "Kp is unavailable; do not attribute local TEC changes to a storm from solar news alone.",
      "Zimbabwe impact: disk images and region counts set flare context. Local TEC and S4 still decide whether GNSS users feel an effect.",
    ],
  };
}

export function analyzeScientificUpdates(
  solar: SolarActivityFull | null,
  bulletinCount: number,
  discussionStatus: string | null,
  kp: number | null = null,
  brief: SolarBriefResponse | null = null,
): ChartAnalysisBlock {
  const alerts = solar?.alerts?.length ?? 0;
  const flares = solar?.donki_flares?.length ?? 0;
  const cmes = solar?.donki_cmes?.length ?? 0;
  const snap = snapFromSolar(solar, brief, kp);
  const insights = [
    `${flares} flare event${flares === 1 ? "" : "s"} and ${cmes} CME entr${cmes === 1 ? "y" : "ies"} in the current solar activity window — pair with GOES soft X-ray peaks on Live Metric / Solar Activity graphs.`,
    ...crossRelateKpDstToSolarDrivers({
      peakKp: kp != null ? { time: Date.now(), value: kp } : null,
      flares: snap.flares,
      windPeakKms: snap.windPeakKms,
      bzMinNtt: snap.bzMinNtt,
      coronalHoleStream: snap.coronalHoleStream,
    }).slice(0, 3),
    "Bulletins are planetary narrative. Confirm with live Kp, Dst, Bz and CORS VTEC before a Zimbabwe operational sentence.",
  ];
  return {
    lead: "Scientific updates collect NOAA SWPC discussion text and recent watches/warnings so the Solar Activity tab carries the official narrative next to the live graphs — cross-read Live Metric Kp/Dst and Zimbabwe TEC.",
    insights,
    bullets: [
      discussionStatus
        ? `Official discussion status: ${discussionStatus}.`
        : "Official discussion has not loaded yet.",
      `${bulletinCount} bulletin${bulletinCount === 1 ? "" : "s"} listed · ${alerts} raw SWPC alert entr${alerts === 1 ? "y" : "ies"}.`,
      `${flares} flare event${flares === 1 ? "" : "s"} and ${cmes} CME entr${cmes === 1 ? "y" : "ies"} in the current solar activity window.`,
      "Zimbabwe impact: treat watches/warnings as planetary context. Confirm with live Kp, Dst, Bz and CORS VTEC before issuing a local operational sentence.",
    ],
  };
}

export function analyzeFlareCatalogue(
  solar: SolarActivityFull | null,
  kp: number | null = null,
  brief: SolarBriefResponse | null = null,
): ChartAnalysisBlock {
  const regions = solar?.active_regions ?? [];
  const flares = solar?.donki_flares ?? [];
  const largest = flares
    .map((f) => String((f as Record<string, unknown>).classType ?? (f as Record<string, unknown>).flare_class ?? "").trim())
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a))[0];
  const snap = snapFromSolar(
    { ...solar, flare_class: largest || solar?.flare_class } as SolarActivityFull,
    brief,
    kp,
  );
  const insights = [
    largest
      ? `Largest listed flare class in the event feed: ${largest} — compare with labelled M/X peaks on the GOES X-ray chart.`
      : "No flare class is listed in the current event feed.",
    brief?.earth_facing_region_count != null
      ? `Earth-facing regions in the brief: ${brief.earth_facing_region_count} — limb/far-side flares still raise GOES flux but are weaker for dayside TEC.`
      : "Earth-facing region count unavailable — do not invent disk longitude from flare class alone.",
    kp != null
      ? `Paired Kp ${kp.toFixed(1)} — an M/X flare can disturb dayside TEC within minutes without pushing Kp to G1.`
      : "Paired Kp unavailable for this catalogue reading.",
    "Chain: flare catalogue → GOES X-ray → (optional CME) → wind/Bz → Kp/Dst → Zimbabwe VTEC/S4.",
  ];
  return {
    lead: "The flare-associated sources catalogue lists Earth-facing or recent flare regions with their largest class and magnetic complexity — cross-read GOES X-ray and Live Metric Kp/Dst.",
    insights,
    bullets: [
      `${regions.length} region row${regions.length === 1 ? "" : "s"} in the catalogue.`,
      largest ? `Largest listed flare class in the event feed: ${largest}.` : "No flare class is listed in the current event feed.",
      solar?.donki_date_start && solar?.donki_date_end
        ? `Event window ${solar.donki_date_start} → ${solar.donki_date_end}.`
        : "Event date window not established.",
      "Zimbabwe impact: an M/X flare can cause a minutes-scale dayside TEC jump. Sustained geomagnetic storms still need southward Bz and elevated Kp.",
      ...crossRelateSolarWindToOtherGraphs(snap).slice(0, 1),
    ],
  };
}

export function analyzeCmeCatalogue(
  solar: SolarActivityFull | null,
  kp: number | null = null,
  brief: SolarBriefResponse | null = null,
): ChartAnalysisBlock {
  const cmes = solar?.cme_rows?.length ? solar.cme_rows : (solar?.donki_cmes ?? []);
  const earthDirected = (solar?.cme_rows ?? []).filter((row) =>
    String(row.impact ?? "").toLowerCase().includes("earth"),
  ).length;
  const snap = snapFromSolar(solar, brief, kp);
  const insights = [
    earthDirected > 0 || brief?.earth_directed_cme === true
      ? "Earth-directed CME language is present — watch L1 speed/density/temperature jumps, then Bz and Kp/Dst 1–3 days after the launch."
      : "No Earth-impact language in the CME table — do not invent a geoeffective arrival from CME count alone.",
    ...crossRelateSolarWindToOtherGraphs({
      ...snap,
      earthDirectedCme: earthDirected > 0 || brief?.earth_directed_cme === true,
    }).slice(0, 3),
    "CMEs are the delayed driver relative to GOES M/X soft X-ray peaks; Zimbabwe TEC/S4 respond only after coupling at Earth.",
  ];
  return {
    lead: "Coronal mass ejections are the delayed driver. Speed and Earth-impact flags decide whether L1 may see a shock hours to days later — cross-read solar wind, Bz and Kp/Dst.",
    insights,
    bullets: [
      `${cmes.length} CME entr${cmes.length === 1 ? "y" : "ies"} in this window.`,
      earthDirected > 0
        ? `${earthDirected} row${earthDirected === 1 ? "" : "s"} marked with Earth-impact language.`
        : "No Earth-impact language is present in the CME table rows.",
      "Zimbabwe impact: a CME matters locally only after arrival with southward Bz. Until then keep watching RTSW Bz and Kp, not the CME table alone.",
    ],
  };
}

export function analyzeRadioBurstTable(
  rowCount: number,
  flareClass: string | null = null,
): ChartAnalysisBlock {
  const insights = [
    rowCount > 0
      ? `${rowCount} radio-burst row${rowCount === 1 ? "" : "s"} from the connected feed — Type II/III context can flag shocks when measured.`
      : "No measured radio-burst feed is connected — do not invent burst type from GOES class alone.",
    flareClass
      ? `Paired GOES / flare class context: ${flareClass}. Radio bursts complement soft X-ray; they do not replace Bz/Kp for storm wording.`
      : "Flare class context unavailable for this radio panel.",
    "Chain: radio bursts + GOES X-ray → (optional CME) → wind/Bz → Kp/Dst → Zimbabwe HF/TEC/S4.",
  ];
  return {
    lead: "Solar radio observations complement GOES X-ray. Type II/III bursts can flag shock and particle acceleration, but this panel only shows measured feed rows — cross-read the X-ray and CME panels.",
    insights,
    bullets: [
      rowCount > 0
        ? `${rowCount} radio-burst row${rowCount === 1 ? "" : "s"} from the connected feed.`
        : "No measured radio-burst feed is connected — GOES flare class alone does not invent burst type or intensity.",
      "Zimbabwe impact: radio bursts are solar-side context. HF and GNSS effects still need X-ray class, Bz, Kp and local TEC/S4.",
    ],
  };
}

export function analyzeOperationalImpact(opts: {
  flareClass: string;
  kp: number | null;
  s4: number | null;
  rtk: string;
  scint: string;
  windKms?: number | null;
  bzNtt?: number | null;
}): ChartAnalysisBlock {
  const insights = crossRelateGnssToOtherGraphs({
    flares:
      flareClassToFlux(opts.flareClass) != null && (flareClassToFlux(opts.flareClass) as number) >= 1e-5
        ? [{ time: Date.now(), flux: flareClassToFlux(opts.flareClass) as number, label: opts.flareClass }]
        : [],
    peakKp: opts.kp,
    s4Peak: opts.s4,
    windPeakKms: opts.windKms ?? null,
    bzMinNtt: opts.bzNtt ?? null,
  });
  return {
    lead: "Estimated operational context translates planetary space weather into provisional GNSS/HF guidance for Zimbabwe users — cross-read Live Metric drivers and Zimbabwe VTEC/S4. It is not a surveyed outage report.",
    insights,
    bullets: [
      `Flare class context: ${opts.flareClass}.`,
      opts.kp != null ? `Kp ${opts.kp.toFixed(1)}.` : "Kp unavailable.",
      opts.s4 != null ? `S4 ${opts.s4.toFixed(2)}.` : "S4 unavailable.",
      `RTK guidance: ${opts.rtk}`,
      `Scintillation guidance: ${opts.scint}`,
      "Zimbabwe impact: treat these cards as provisional. Confirm with live CORS VTEC, station health and S4 before changing field operations.",
    ],
  };
}

export function analyzeSolarActivityLevels(flareClass: string, kp: number | null): ChartAnalysisBlock {
  const insights = [
    `Current flare class context: ${flareClass} — compare with labelled peaks on the GOES X-ray chart.`,
    kp != null
      ? `Current Kp ${kp.toFixed(1)} maps roughly to ${kp >= 9 ? "Extreme" : kp >= 7 ? "Severe" : kp >= 5 ? "High/storm" : kp >= 4 ? "Moderate" : "Low/quiet"} planetary wording — still confirm Bz and Zimbabwe TEC/S4.`
      : "Kp unavailable — do not assign a planetary severity from flare class alone.",
    "Legend only: severity bands are for reading the Solar Activity tab, not a substitute for Live Metric timelines.",
  ];
  return {
    lead: "Solar activity levels are a severity legend for reading the Solar Activity tab — Low through Extreme — not a measured time series. Cross-read GOES class with Kp and Zimbabwe TEC.",
    insights,
    bullets: [
      `Current flare class context: ${flareClass}.`,
      kp != null
        ? `Current Kp ${kp.toFixed(1)} maps roughly to ${kp >= 9 ? "Extreme" : kp >= 7 ? "Severe" : kp >= 5 ? "High/storm" : kp >= 4 ? "Moderate" : "Low/quiet"} planetary wording.`
        : "Kp unavailable — do not assign a planetary severity from flare class alone.",
      "Zimbabwe impact: Extreme planetary labels (e.g. May 2024 G5) are rare at mid-latitudes. Always cross-check TEC and scintillation on the CORS network.",
    ],
  };
}
