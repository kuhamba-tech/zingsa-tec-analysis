import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import type { AdvisoryCentreAssessment } from "./api";

export type AdvisorySectorId =
  | "overview"
  | "surveying"
  | "aviation"
  | "satellite"
  | "telecom"
  | "hf"
  | "power"
  | "agriculture"
  | "gnss_pnt";

export const ADVISORY_SECTORS: { id: AdvisorySectorId; label: string; blurb: string }[] = [
  { id: "overview", label: "National overview", blurb: "Combined colour scale across all tracks" },
  { id: "surveying", label: "Surveying & mining", blurb: "RTK / precision positioning" },
  { id: "gnss_pnt", label: "GNSS / PNT", blurb: "Zimbabwe CORS reliability" },
  { id: "aviation", label: "Aviation", blurb: "Situational awareness only" },
  { id: "hf", label: "HF communications", blurb: "HF / radio path awareness" },
  { id: "telecom", label: "Telecom & timing", blurb: "GNSS timing holdover" },
  { id: "satellite", label: "Satellites", blurb: "Orbit / SATCOM context" },
  { id: "power", label: "Power / GIC", blurb: "Grid GIC interest" },
  { id: "agriculture", label: "Agriculture", blurb: "Field GNSS / guidance" },
];

function fmtObs(value: number | string | null | undefined, digits = 1, unit = ""): string {
  if (value == null || value === "") return "unavailable";
  if (typeof value === "number" && Number.isFinite(value)) {
    return `${value.toFixed(digits)}${unit ? ` ${unit}` : ""}`;
  }
  return String(value);
}

function stakeholderOf(assessment: AdvisoryCentreAssessment, id: string) {
  return assessment.stakeholders.find((row) => row.id === id) ?? null;
}

function sectorLevel(
  assessment: AdvisoryCentreAssessment,
  sector: AdvisorySectorId,
): string {
  const stake = stakeholderOf(assessment, sector === "overview" ? "" : sector);
  if (stake && "sector_level" in stake && typeof (stake as { sector_level?: string }).sector_level === "string") {
    return (stake as { sector_level: string }).sector_level;
  }
  const geo = assessment.tracks.geomagnetic.level;
  const gnss = assessment.tracks.zimbabwe_gnss.level;
  const solar = assessment.tracks.solar_watch.level;
  const rank = (level: string) => ({ GREEN: 0, YELLOW: 1, ORANGE: 2, RED: 3 }[level] ?? 0);
  const maxLevel = (...levels: string[]) =>
    levels.reduce((best, level) => (rank(level) > rank(best) ? level : best), "GREEN");

  switch (sector) {
    case "surveying":
    case "gnss_pnt":
    case "agriculture":
      return gnss;
    case "power":
    case "satellite":
      return geo;
    case "hf":
      return maxLevel(solar, gnss);
    case "telecom":
      return maxLevel(gnss, geo);
    case "aviation":
      return maxLevel(geo, gnss, solar);
    default:
      return assessment.advisory_level;
  }
}

export function analyzeAdvisoryOverview(assessment: AdvisoryCentreAssessment): ChartAnalysisBlock {
  const obs = assessment.observations;
  return {
    lead: `National advisory is ${assessment.advisory_level} — ${assessment.advisory_label}. Global geomagnetic hazard and Zimbabwe GNSS reliability are graded on separate tracks.`,
    bullets: [
      `Global geomagnetic track: ${assessment.separation.global_geomagnetic_level}${assessment.tracks.geomagnetic.g_scale?.code ? ` (NOAA ${assessment.tracks.geomagnetic.g_scale.code})` : ""}.`,
      `Zimbabwe GNSS track: ${assessment.separation.zimbabwe_gnss_level}.`,
      `Solar-wind / IMF watch: ${assessment.separation.solar_watch_level} — wind alone never confirms a storm.`,
      `Live samples: Kp ${fmtObs(obs.kp, 1)} · Dst ${fmtObs(obs.dst, 0, "nT")} · VTEC ${fmtObs(obs.mean_vtec, 1, "TECU")} · S4 ${fmtObs(obs.s4, 2)} · wind ${fmtObs(obs.plasma_speed, 0, "km/s")}.`,
      `Confidence: ${assessment.confidence.label} — ${assessment.confidence.rationale}`,
      "Zimbabwe impact: use the sector tabs below for operational wording. Do not treat a YELLOW solar watch as a confirmed geomagnetic storm.",
    ],
  };
}

export function analyzeAdvisoryTrack(
  assessment: AdvisoryCentreAssessment,
  track: "solar_watch" | "geomagnetic" | "zimbabwe_gnss",
): ChartAnalysisBlock {
  const obs = assessment.observations;
  if (track === "solar_watch") {
    const panel = assessment.tracks.solar_watch;
    return {
      lead: `Solar-wind / IMF watch is ${panel.level}. This track screens L1 drivers; it cannot by itself escalate the national product to ORANGE or RED.`,
      bullets: [
        `Speed ${fmtObs(obs.plasma_speed, 0, "km/s")} · density ${fmtObs(obs.density, 1, "cm⁻³")} · Bt ${fmtObs(obs.bt, 1, "nT")} · Bz ${fmtObs(obs.bz, 1, "nT")}.`,
        ...panel.evidence.slice(0, 3),
        "Zimbabwe impact: elevated wind is a watch for later coupling. Confirm with Kp, Dst and CORS VTEC/S4 before changing field operations.",
      ],
    };
  }
  if (track === "geomagnetic") {
    const panel = assessment.tracks.geomagnetic;
    const gScale = panel.g_scale?.code;
    return {
      lead: `Geomagnetic storm monitoring is ${panel.level}. Observed Kp maps to the NOAA G-scale; Dst shows ring-current intensity.`,
      bullets: [
        `Kp ${fmtObs(obs.kp, 1)} · Dst ${fmtObs(obs.dst, 0, "nT")}${gScale ? ` · ${gScale}` : ""}.`,
        ...panel.evidence.slice(0, 3),
        "Zimbabwe impact: planetary storms are high-latitude wording first. Mid-latitude GNSS effects still need the Zimbabwe ionosphere track.",
      ],
    };
  }
  const panel = assessment.tracks.zimbabwe_gnss;
  return {
    lead: `Zimbabwe ionosphere / GNSS reliability is ${panel.level}. This is the local operational track for CORS users.`,
    bullets: [
      `VTEC ${fmtObs(obs.mean_vtec, 1, "TECU")} · S4 ${fmtObs(obs.s4, 2)} · risk ${fmtObs(obs.gnss_risk)}${obs.stations_online != null ? ` · CORS ${obs.stations_online}/${obs.stations_total ?? "?"}` : ""}.`,
      ...panel.evidence.slice(0, 3),
      "Zimbabwe impact: elevated local GNSS indicators are a reliability warning — not automatically a global geomagnetic storm.",
    ],
  };
}

export function analyzeAdvisorySector(
  assessment: AdvisoryCentreAssessment,
  sector: AdvisorySectorId,
): ChartAnalysisBlock {
  if (sector === "overview") return analyzeAdvisoryOverview(assessment);
  const level = sectorLevel(assessment, sector);
  const stake = stakeholderOf(assessment, sector);
  const title = stake?.title ?? ADVISORY_SECTORS.find((row) => row.id === sector)?.label ?? sector;
  const advice = stake?.advice ?? "No sector-specific advice is available for this assessment.";
  const obs = assessment.observations;

  const focusBullets: string[] = [];
  if (sector === "surveying" || sector === "gnss_pnt" || sector === "agriculture") {
    focusBullets.push(
      `Primary track: Zimbabwe GNSS ${assessment.tracks.zimbabwe_gnss.level} · VTEC ${fmtObs(obs.mean_vtec, 1, "TECU")} · S4 ${fmtObs(obs.s4, 2)}.`,
    );
  } else if (sector === "power" || sector === "satellite") {
    focusBullets.push(
      `Primary track: geomagnetic ${assessment.tracks.geomagnetic.level} · Kp ${fmtObs(obs.kp, 1)} · Dst ${fmtObs(obs.dst, 0, "nT")}.`,
    );
  } else if (sector === "hf") {
    focusBullets.push(
      `HF focus: solar watch ${assessment.tracks.solar_watch.level} with ionosphere ${assessment.tracks.zimbabwe_gnss.level} · wind ${fmtObs(obs.plasma_speed, 0, "km/s")}.`,
    );
  } else if (sector === "telecom") {
    focusBullets.push(
      `Timing/telecom focus: GNSS ${assessment.tracks.zimbabwe_gnss.level} and geomagnetic ${assessment.tracks.geomagnetic.level}.`,
    );
  } else if (sector === "aviation") {
    focusBullets.push(
      "Aviation wording is situational awareness only — it does not replace approved MET/aeronautical products.",
    );
  }

  return {
    lead: `${title}: sector reading ${level} against the national ${assessment.advisory_level} advisory.`,
    bullets: [
      advice,
      ...focusBullets,
      `National separation — geo ${assessment.separation.global_geomagnetic_level} · GNSS ${assessment.separation.zimbabwe_gnss_level} · solar watch ${assessment.separation.solar_watch_level}.`,
      "Zimbabwe impact: follow this sector's advice while keeping the national colour product as the shared reference. Missing measurements stay disclosed as unavailable.",
    ],
  };
}
