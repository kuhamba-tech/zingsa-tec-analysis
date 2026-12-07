import { ZIMBABWE_TRANSLATION } from "@/lib/scientistBulletin";
import {
  formatKpDisplay,
  noaaGScaleFromKp,
  tecScaleFromVtec,
} from "@/lib/spaceWeatherMetrics";
import type { EkfStatus, SolarActivityFull, SpaceWeatherCurrent } from "@/lib/types";
import {
  formatWmoBriefSections,
  type StationVtecSample,
} from "@/lib/wmoSpaceWeatherGuidance";

export type ZimbabweBriefInput = {
  sw: SpaceWeatherCurrent | null;
  solar?: SolarActivityFull | null;
  ekf?: EkfStatus | null;
  liveMeanVtec?: number | null;
  stationsOnline?: number | null;
  stationsTotal?: number | null;
  stationVtec?: StationVtecSample[] | null;
  nowUtc?: Date;
};

function fmt(value: number | null | undefined, digits = 1, unit = ""): string {
  if (value == null || !Number.isFinite(value)) return "unavailable";
  return `${value.toFixed(digits)}${unit}`;
}

function latestEkfNote(ekf: EkfStatus | null | undefined): string | null {
  if (!ekf?.series) return null;
  const candidates = Object.entries(ekf.series)
    .map(([key, series]) => {
      const points = series?.points ?? [];
      for (let i = points.length - 1; i >= 0; i -= 1) {
        const point = points[i];
        if (point?.error == null || !Number.isFinite(point.error)) continue;
        return {
          key,
          error: Math.abs(point.error),
          confidence: point.confidence,
        };
      }
      return null;
    })
    .filter((row) => row !== null)
    .sort((a, b) => b.error - a.error);
  const top = candidates[0];
  if (!top) return null;
  const conf = top.confidence != null && Number.isFinite(top.confidence)
    ? `, confidence ${Number(top.confidence).toFixed(2)}`
    : "";
  return `Largest recent EKF |error| is ${top.error.toFixed(2)} on ${top.key.replace(/_/g, " ")}${conf}.`;
}

/** Deterministic, source-grounded Zimbabwe conditions note from live platform readings. */
export function buildZimbabweConditionsBrief(input: ZimbabweBriefInput): string {
  const { sw, solar, ekf, liveMeanVtec, stationsOnline, stationsTotal, stationVtec, nowUtc } = input;
  const kp = sw?.kp ?? null;
  const dst = sw?.dst ?? null;
  const s4 = sw?.s4 ?? null;
  const risk = sw?.gnss_risk ?? null;
  const wind = sw?.plasma_speed ?? solar?.solar_wind?.speed ?? null;
  const bz = solar?.solar_wind?.bz ?? null;
  const vtec = liveMeanVtec != null && Number.isFinite(liveMeanVtec) && liveMeanVtec > 0
    ? liveMeanVtec
    : sw?.mean_vtec ?? null;
  const g = noaaGScaleFromKp(kp);
  const tecBand = vtec == null ? null : tecScaleFromVtec(vtec);
  const online = stationsOnline ?? sw?.stations_online ?? null;
  const total = stationsTotal ?? sw?.stations_total ?? null;
  const updated = sw?.updated_utc
    ? sw.updated_utc.replace("T", " ").replace("Z", " UTC")
    : "observation time unavailable";
  const ekfNote = latestEkfNote(ekf);

  const lines: string[] = [
    "ZINGSA Zimbabwe conditions brief (live platform readings)",
    `Snapshot time: ${updated}`,
    "",
    "Observed drivers",
    `• Planetary Kp ${formatKpDisplay(kp)} → NOAA ${g.code} (${g.title}). ${g.note}.`,
    `• Dst ${fmt(dst, 0, " nT")}; solar wind ${fmt(wind, 0, " km/s")}; IMF Bz ${fmt(bz, 1, " nT")}.`,
    `• Network VTEC ${fmt(vtec, 1, " TECU")}${tecBand ? ` (${tecBand.title} magnitude band)` : ""}; scintillation S4 ${fmt(s4, 2)}.`,
    `• CORS connected ${online == null ? "unavailable" : `${online}${total != null ? ` / ${total}` : ""}`}; GNSS risk score ${risk ?? "unavailable"}.`,
  ];

  if (ekfNote) {
    lines.push(`• ${ekfNote}`);
  } else {
    lines.push("• No recent EKF prediction-error sample is available to quote.");
  }

  lines.push("", "Zimbabwe interpretation");
  const localEvidence = [
    vtec != null && tecBand && (tecBand.code === "H" || tecBand.code === "S" || tecBand.code === "X")
      ? "elevated network VTEC"
      : null,
    s4 != null && s4 >= 0.3 ? "elevated S4" : null,
    risk && risk !== "Low" ? `GNSS risk ${risk}` : null,
    ekfNote && /error/i.test(ekfNote) ? "EKF observed–predicted deviation" : null,
  ].filter(Boolean);

  if (g.isStorm && localEvidence.length) {
    lines.push(
      `• Geomagnetic activity is at/above G1 while local indicators also show ${localEvidence.join(", ")}. Treat this as a watch for Zimbabwe GNSS users, not a confirmed outage.`,
    );
  } else if (g.isStorm) {
    lines.push(
      "• Planetary geomagnetic activity is elevated, but Zimbabwe impact is not established from Kp/Dst alone. Wait for TEC, S4, or positioning evidence on the CORS network.",
    );
  } else if (localEvidence.length) {
    lines.push(
      `• Local indicators show ${localEvidence.join(", ")} while planetary Kp remains below the NOAA G1 threshold. Investigate the ionosphere/GNSS side before calling a geomagnetic storm.`,
    );
  } else {
    lines.push(
      "• No strong combined storm signature is present in the available readings. Continue normal monitoring of TEC diurnal behaviour and station connectivity.",
    );
  }

  lines.push(
    ...formatWmoBriefSections({
      sw,
      solar,
      liveMeanVtec: vtec,
      stationsOnline: online,
      stationsTotal: total,
      stationVtec,
      nowUtc,
    }),
  );

  lines.push(
    "",
    "Operator note",
    `• ${ZIMBABWE_TRANSLATION}`,
    "• Guidance framing follows WMO-No. 1197 Ch.6 / ITU-R RS.2456 themes (GNSS dual-use, scintillation, gradients, Sun→Earth timing). Values remain measured-platform only.",
    "• This brief uses measured platform values only. Unavailable fields stay unavailable — nothing is invented.",
  );

  return lines.join("\n");
}

export const ZIMBABWE_BRIEF_PROMPT =
  "Using only the live ZGIIS context injected for this request, write a short operator brief for Zimbabwe right now. Cover: (1) observed Kp/Dst/solar wind/Bz, (2) Zimbabwe network VTEC and S4 if present, (3) CORS connectivity and GNSS risk, (4) any EKF deviation, (5) Sun→Earth stage and post-sunset EPB context if supported by the numbers, (6) GNSS dual-use (sensor vs PNT impact) and sector awareness without inventing ICAO advisories, (7) what is and is not established for local GNSS users. Do not invent missing measurements. Keep it under 280 words.";
