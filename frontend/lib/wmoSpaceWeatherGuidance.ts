/**
 * WMO-No. 1197 (2026) Ch.6 / ITU-R RS.2456 aligned helpers for ZGIIS.
 * Measured-platform only — never invents missing observations.
 */

import { formatKpDisplay, noaaGScaleFromKp, s4ScintillationCondition } from "@/lib/spaceWeatherMetrics";
import type { SolarActivityFull, SpaceWeatherCurrent } from "@/lib/types";

export type WmoSector =
  | "GNSS / PNT"
  | "HF communications"
  | "Satellites"
  | "Power / GIC"
  | "Aviation";

export type WmoAdvisoryLevel = "quiet" | "watch" | "warning";

export type WmoSectorAdvisory = {
  sector: WmoSector;
  level: WmoAdvisoryLevel;
  note: string;
};

export type StationVtecSample = {
  station: string;
  vtec: number;
};

export type WmoGuidanceInput = {
  sw: SpaceWeatherCurrent | null;
  solar?: SolarActivityFull | null;
  liveMeanVtec?: number | null;
  stationsOnline?: number | null;
  stationsTotal?: number | null;
  stationVtec?: StationVtecSample[] | null;
  /** Instant used for EPB local-time window; defaults to now. */
  nowUtc?: Date;
};

export type SunEarthStage = {
  id: "flare" | "radio_burst" | "particle" | "cme_transit" | "geo_iono" | "quiet";
  title: string;
  timingHint: string;
  note: string;
};

export type VtecGradientAssessment = {
  stationCount: number;
  minTecu: number;
  maxTecu: number;
  rangeTecu: number;
  level: WmoAdvisoryLevel;
  note: string;
} | null;

export type S4PntWarning = {
  s4: number;
  condition: string;
  level: WmoAdvisoryLevel;
  note: string;
} | null;

export type EpbWindow = {
  inWindow: boolean;
  localHourCat: number;
  note: string;
};

export type WmoSensorRow = {
  label: string;
  wmoClass: string;
  value: string;
  available: boolean;
};

function finite(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value);
}

function fmt(value: number | null | undefined, digits = 1, unit = ""): string {
  if (!finite(value)) return "unavailable";
  return `${value.toFixed(digits)}${unit}`;
}

/** Zimbabwe uses CAT (UTC+2); no DST. */
export function zimbabweLocalHour(nowUtc: Date = new Date()): number {
  return (nowUtc.getUTCHours() + 2) % 24;
}

/**
 * Post-sunset EPB / scintillation watch window for equatorial–low-latitude Africa.
 * Rough operator window: 18:00–24:00 CAT.
 */
export function assessEpbWindow(nowUtc: Date = new Date()): EpbWindow {
  const localHourCat = zimbabweLocalHour(nowUtc);
  const inWindow = localHourCat >= 18 && localHourCat < 24;
  return {
    inWindow,
    localHourCat,
    note: inWindow
      ? `Local evening EPB watch window is open (~${localHourCat}:00 CAT). Prefer S4, station VTEC gradients and CORS lock quality over planetary Kp alone.`
      : `Outside the main post-sunset EPB window (now ~${localHourCat}:00 CAT). Evening scintillation risk is usually lower, but measured S4/TEC still rule.`,
  };
}

export function assessS4PntWarning(s4: number | null | undefined): S4PntWarning {
  if (!finite(s4)) return null;
  const condition = s4ScintillationCondition(s4) ?? "Unknown";
  if (s4 >= 0.5) {
    return {
      s4,
      condition,
      level: "warning",
      note: `S4 ${s4.toFixed(2)} (${condition}) — elevated amplitude scintillation. Treat as a PNT/SATCOM degradation warning for Zimbabwe GNSS users.`,
    };
  }
  if (s4 >= 0.3) {
    return {
      s4,
      condition,
      level: "watch",
      note: `S4 ${s4.toFixed(2)} (${condition}) — watch for GNSS amplitude scintillation and intermittent lock issues.`,
    };
  }
  return {
    s4,
    condition,
    level: "quiet",
    note: `S4 ${s4.toFixed(2)} (${condition}) — no strong scintillation signature in the available sample.`,
  };
}

/** Network RTK-relevant spatial VTEC spread across reporting CORS sites. */
export function assessVtecGradient(samples: StationVtecSample[] | null | undefined): VtecGradientAssessment {
  const values = (samples ?? [])
    .map((row) => row.vtec)
    .filter((v): v is number => finite(v) && v > 0);
  if (values.length < 3) return null;
  const minTecu = Math.min(...values);
  const maxTecu = Math.max(...values);
  const rangeTecu = maxTecu - minTecu;
  const stationCount = values.length;
  if (rangeTecu >= 20) {
    return {
      stationCount,
      minTecu,
      maxTecu,
      rangeTecu,
      level: "warning",
      note: `CORS VTEC spread ${rangeTecu.toFixed(1)} TECU across ${stationCount} sites (${minTecu.toFixed(1)}–${maxTecu.toFixed(1)}). Large spatial gradients can degrade network RTK / NRTK corrections.`,
    };
  }
  if (rangeTecu >= 12) {
    return {
      stationCount,
      minTecu,
      maxTecu,
      rangeTecu,
      level: "watch",
      note: `CORS VTEC spread ${rangeTecu.toFixed(1)} TECU across ${stationCount} sites (${minTecu.toFixed(1)}–${maxTecu.toFixed(1)}). Monitor gradients for network RTK users.`,
    };
  }
  return {
    stationCount,
    minTecu,
    maxTecu,
    rangeTecu,
    level: "quiet",
    note: `CORS VTEC spread ${rangeTecu.toFixed(1)} TECU across ${stationCount} sites — no large spatial gradient in the available samples.`,
  };
}

export function assessSunEarthStage(input: WmoGuidanceInput): SunEarthStage {
  const { sw, solar } = input;
  const flareClass = (solar?.flare_class ?? "").toUpperCase();
  const wind = sw?.plasma_speed ?? solar?.solar_wind?.speed ?? null;
  const bz = solar?.solar_wind?.bz ?? null;
  const dst = sw?.dst ?? null;
  const kp = sw?.kp ?? null;
  const s4 = sw?.s4 ?? null;
  const g = noaaGScaleFromKp(kp);
  const radioBursts = Array.isArray(solar?.radio_burst_rows) ? solar!.radio_burst_rows.length : 0;
  const cmes = Array.isArray(solar?.donki_cmes) ? solar!.donki_cmes.length : 0;

  if (/^[MX]/.test(flareClass)) {
    return {
      id: "flare",
      title: "Flare / radiative stage",
      timingHint: "~minutes (light-travel)",
      note: `GOES flare class ${flareClass} is reported. Radiative ionospheric effects (e.g. sunlit HF absorption) occur with the observed X-rays — not another eight minutes later.`,
    };
  }
  if (radioBursts > 0) {
    return {
      id: "radio_burst",
      title: "Solar radio-burst stage",
      timingHint: "~minutes",
      note: `${radioBursts} solar radio-burst row(s) are present in the platform catalogue. Radio bursts can interfere with GNSS/radar receivers even when geomagnetic indices are quiet.`,
    };
  }
  if (g.isStorm || (finite(dst) && dst <= -50) || (finite(s4) && s4 >= 0.3)) {
    return {
      id: "geo_iono",
      title: "Geomagnetic / ionospheric impact stage",
      timingHint: "hours–days after CME/HSS coupling",
      note: `Live signatures point to coupled geospace/ionosphere effects (Kp ${formatKpDisplay(kp)}, Dst ${fmt(dst, 0, " nT")}, S4 ${fmt(s4, 2)}). Prioritise local TEC/S4/CORS evidence for Zimbabwe users.`,
    };
  }
  if ((finite(wind) && wind >= 550) || (finite(bz) && bz <= -5) || cmes > 0) {
    return {
      id: "cme_transit",
      title: "Solar-wind / CME transit watch",
      timingHint: "~0.5–4 days after eruption",
      note: `Solar-wind / catalogue context suggests transit or coupling watch (wind ${fmt(wind, 0, " km/s")}, Bz ${fmt(bz, 1, " nT")}, DONKI CME rows ${cmes}). Arrival is not proven from catalogue count alone.`,
    };
  }
  return {
    id: "quiet",
    title: "Background monitoring",
    timingHint: "continuous",
    note: "No strong flare, radio-burst, or coupled geo/iono stage is established from the available readings. Continue Sun→Earth monitoring with measured drivers only.",
  };
}

export function buildSectorAdvisories(input: WmoGuidanceInput): WmoSectorAdvisory[] {
  const { sw, solar, stationsOnline, stationsTotal } = input;
  const kp = sw?.kp ?? null;
  const dst = sw?.dst ?? null;
  const s4 = sw?.s4 ?? null;
  const risk = sw?.gnss_risk ?? null;
  const wind = sw?.plasma_speed ?? solar?.solar_wind?.speed ?? null;
  const g = noaaGScaleFromKp(kp);
  const gradient = assessVtecGradient(input.stationVtec);
  const epb = assessEpbWindow(input.nowUtc);
  const s4Warn = assessS4PntWarning(s4);
  const online = stationsOnline ?? sw?.stations_online ?? null;
  const total = stationsTotal ?? sw?.stations_total ?? null;

  const gnssLevel: WmoAdvisoryLevel =
    (s4Warn && s4Warn.level === "warning") || (gradient && gradient.level === "warning") || (risk && risk !== "Low")
      ? "warning"
      : (s4Warn && s4Warn.level === "watch") || (gradient && gradient.level === "watch") || epb.inWindow
        ? "watch"
        : "quiet";

  const gnssBits = [
    s4Warn && s4Warn.level !== "quiet" ? s4Warn.note : null,
    gradient && gradient.level !== "quiet" ? gradient.note : null,
    risk && risk !== "Low" ? `Platform GNSS risk score: ${risk}.` : null,
    epb.inWindow ? "Post-sunset EPB window is open for low-latitude scintillation." : null,
    online != null && total != null && total > 0 && online / total < 0.5
      ? `CORS connectivity low (${online}/${total}) — separate data-quality from ionospheric impact.`
      : null,
  ].filter(Boolean);

  const hfLevel: WmoAdvisoryLevel = g.isStorm || (finite(dst) && dst <= -50) ? "watch" : "quiet";
  const satLevel: WmoAdvisoryLevel =
    g.isStorm || (finite(wind) && wind >= 600) || (finite(dst) && dst <= -70) ? "watch" : "quiet";
  const powerLevel: WmoAdvisoryLevel =
    g.isStorm || (finite(dst) && dst <= -50) ? (g.code === "G4" || g.code === "G5" || (finite(dst) && dst <= -100) ? "warning" : "watch") : "quiet";
  const avLevel: WmoAdvisoryLevel =
    g.isStorm || (s4Warn && s4Warn.level !== "quiet") ? "watch" : "quiet";

  return [
    {
      sector: "GNSS / PNT",
      level: gnssLevel,
      note:
        gnssBits[0] ??
        "GNSS is both a sensor (TEC/S4 from CORS) and an impact channel. No strong PNT degradation signature in the available samples.",
    },
    {
      sector: "HF communications",
      level: hfLevel,
      note: hfLevel === "quiet"
        ? "No strong planetary geomagnetic driver for HF absorption/outage is established from Kp/Dst alone."
        : `Geomagnetic activity (${g.code}) can accompany HF absorption/reflection changes. Zimbabwe impact still needs local evidence.`,
    },
    {
      sector: "Satellites",
      level: satLevel,
      note: satLevel === "quiet"
        ? "No strong drag/radiation watch from the available solar-wind / geomagnetic samples."
        : "Elevated geospace drivers can raise LEO drag and radiation exposure risk — platform does not invent orbit-specific impacts.",
    },
    {
      sector: "Power / GIC",
      level: powerLevel,
      note: powerLevel === "quiet"
        ? "No strong GIC watch from Kp/Dst in the available readings."
        : `Geomagnetic activity (${g.code}, Dst ${fmt(dst, 0, " nT")}) supports a power/GIC watch. Confirm with dedicated GIC monitors before operational action.`,
    },
    {
      sector: "Aviation",
      level: avLevel,
      note: avLevel === "quiet"
        ? "No ICAO-style SWXC advisory is generated here; available readings do not show a combined GNSS/HF watch."
        : "Combined geomagnetic / scintillation context supports heightened awareness for GNSS-based navigation reliability. This is not an ICAO SWXC advisory.",
    },
  ];
}

export function buildWmoSensorInventory(input: WmoGuidanceInput): WmoSensorRow[] {
  const { sw, solar, liveMeanVtec, stationsOnline, stationsTotal } = input;
  const vtec =
    finite(liveMeanVtec) && liveMeanVtec > 0 ? liveMeanVtec : sw?.mean_vtec ?? null;
  const wind = sw?.plasma_speed ?? solar?.solar_wind?.speed ?? null;
  const bz = solar?.solar_wind?.bz ?? null;
  const online = stationsOnline ?? sw?.stations_online ?? null;
  const total = stationsTotal ?? sw?.stations_total ?? null;

  return [
    {
      label: "Solar flux / flare class",
      wmoClass: "Solar radio / X-ray monitors",
      value: solar?.flare_class
        ? `flare ${solar.flare_class}${finite(sw?.f107) ? `, F10.7 ${sw!.f107!.toFixed(0)}` : ""}`
        : fmt(sw?.f107, 0, " SFU (F10.7)"),
      available: Boolean(solar?.flare_class) || finite(sw?.f107),
    },
    {
      label: "Solar wind / IMF",
      wmoClass: "L1 plasma & magnetometer",
      value: `V ${fmt(wind, 0, " km/s")}, Bz ${fmt(bz, 1, " nT")}`,
      available: finite(wind) || finite(bz),
    },
    {
      label: "Geomagnetic indices",
      wmoClass: "Ground magnetometer networks",
      value: `Kp ${formatKpDisplay(sw?.kp)}, Dst ${fmt(sw?.dst, 0, " nT")}`,
      available: finite(sw?.kp) || finite(sw?.dst),
    },
    {
      label: "GNSS TEC (RNSS)",
      wmoClass: "RNSS ionospheric sensing",
      value: fmt(vtec, 1, " TECU"),
      available: finite(vtec),
    },
    {
      label: "Scintillation S4",
      wmoClass: "RNSS scintillation",
      value: fmt(sw?.s4, 2),
      available: finite(sw?.s4),
    },
    {
      label: "CORS network",
      wmoClass: "Ground GNSS infrastructure",
      value:
        online == null
          ? "unavailable"
          : `${online}${total != null ? ` / ${total}` : ""} connected`,
      available: online != null,
    },
  ];
}

/** Structured operator pack used by AskSpaceWeather UI + brief text. */
export function buildWmoOperatorPack(input: WmoGuidanceInput) {
  return {
    stage: assessSunEarthStage(input),
    epb: assessEpbWindow(input.nowUtc),
    s4: assessS4PntWarning(input.sw?.s4),
    gradient: assessVtecGradient(input.stationVtec),
    sectors: buildSectorAdvisories(input),
    sensors: buildWmoSensorInventory(input),
  };
}

export function formatWmoBriefSections(input: WmoGuidanceInput): string[] {
  const pack = buildWmoOperatorPack(input);
  const lines: string[] = [
    "",
    "Sun→Earth stage (WMO/ITU radio-spectrum framing)",
    `• ${pack.stage.title} [${pack.stage.timingHint}]: ${pack.stage.note}`,
    "",
    "GNSS dual role",
    "• CORS/RNSS is both an ionospheric sensor (TEC/S4) and a user impact channel (PNT).",
  ];

  if (pack.s4) {
    lines.push(`• ${pack.s4.note}`);
  } else {
    lines.push("• Scintillation S4 is unavailable — PNT scintillation warning cannot be assessed from that channel.");
  }

  if (pack.gradient) {
    lines.push(`• ${pack.gradient.note}`);
  } else {
    lines.push("• Station VTEC gradient not assessed (need ≥3 positive station samples).");
  }

  lines.push("", "Equatorial / post-sunset context", `• ${pack.epb.note}`);

  lines.push("", "Sector awareness (measured drivers only — not an ICAO SWXC product)");
  for (const sector of pack.sectors) {
    lines.push(`• ${sector.sector} [${sector.level}]: ${sector.note}`);
  }

  lines.push("", "Observation inventory (WMO sensor classes)");
  for (const row of pack.sensors) {
    lines.push(
      `• ${row.label} (${row.wmoClass}): ${row.available ? row.value : "unavailable"}`,
    );
  }

  return lines;
}
