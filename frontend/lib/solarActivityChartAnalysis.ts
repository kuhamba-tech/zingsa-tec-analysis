import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import type { SolarActivityFull } from "./types";
import type { SolarBriefResponse } from "./api";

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
  return {
    lead: "Earthside solar news summarises the visible disk, Earth-facing regions, and the L1 wind state that can affect Zimbabwe GNSS within hours to a day.",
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
): ChartAnalysisBlock {
  const alerts = solar?.alerts?.length ?? 0;
  const flares = solar?.donki_flares?.length ?? 0;
  const cmes = solar?.donki_cmes?.length ?? 0;
  return {
    lead: "Scientific updates collect NOAA SWPC discussion text and recent watches/warnings so the Solar Activity tab carries the official narrative next to the live graphs.",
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

export function analyzeFlareCatalogue(solar: SolarActivityFull | null): ChartAnalysisBlock {
  const regions = solar?.active_regions ?? [];
  const flares = solar?.donki_flares ?? [];
  const largest = flares
    .map((f) => String((f as Record<string, unknown>).classType ?? (f as Record<string, unknown>).flare_class ?? "").trim())
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a))[0];
  return {
    lead: "The flare-associated sources catalogue lists Earth-facing or recent flare regions with their largest class and magnetic complexity.",
    bullets: [
      `${regions.length} region row${regions.length === 1 ? "" : "s"} in the catalogue.`,
      largest ? `Largest listed flare class in the event feed: ${largest}.` : "No flare class is listed in the current event feed.",
      solar?.donki_date_start && solar?.donki_date_end
        ? `Event window ${solar.donki_date_start} → ${solar.donki_date_end}.`
        : "Event date window not established.",
      "Zimbabwe impact: an M/X flare can cause a minutes-scale dayside TEC jump. Sustained geomagnetic storms still need southward Bz and elevated Kp.",
    ],
  };
}

export function analyzeCmeCatalogue(solar: SolarActivityFull | null): ChartAnalysisBlock {
  const cmes = solar?.cme_rows?.length ? solar.cme_rows : (solar?.donki_cmes ?? []);
  const earthDirected = (solar?.cme_rows ?? []).filter((row) =>
    String(row.impact ?? "").toLowerCase().includes("earth"),
  ).length;
  return {
    lead: "Coronal mass ejections are the delayed driver. Speed and Earth-impact flags decide whether L1 may see a shock hours to days later.",
    bullets: [
      `${cmes.length} CME entr${cmes.length === 1 ? "y" : "ies"} in this window.`,
      earthDirected > 0
        ? `${earthDirected} row${earthDirected === 1 ? "" : "s"} marked with Earth-impact language.`
        : "No Earth-impact language is present in the CME table rows.",
      "Zimbabwe impact: a CME matters locally only after arrival with southward Bz. Until then keep watching RTSW Bz and Kp, not the CME table alone.",
    ],
  };
}

export function analyzeRadioBurstTable(rowCount: number): ChartAnalysisBlock {
  return {
    lead: "Solar radio observations complement GOES X-ray. Type II/III bursts can flag shock and particle acceleration, but this panel only shows measured feed rows.",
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
}): ChartAnalysisBlock {
  return {
    lead: "Estimated operational context translates planetary space weather into provisional GNSS/HF guidance for Zimbabwe users. It is not a surveyed outage report.",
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
  return {
    lead: "Solar activity levels are a severity legend for reading the Solar Activity tab — Low through Extreme — not a measured time series.",
    bullets: [
      `Current flare class context: ${flareClass}.`,
      kp != null
        ? `Current Kp ${kp.toFixed(1)} maps roughly to ${kp >= 9 ? "Extreme" : kp >= 7 ? "Severe" : kp >= 5 ? "High/storm" : kp >= 4 ? "Moderate" : "Low/quiet"} planetary wording.`
        : "Kp unavailable — do not assign a planetary severity from flare class alone.",
      "Zimbabwe impact: Extreme planetary labels (e.g. May 2024 G5) are rare at mid-latitudes. Always cross-check TEC and scintillation on the CORS network.",
    ],
  };
}
