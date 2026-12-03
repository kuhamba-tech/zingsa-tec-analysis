/**
 * Educational solar-wind chart captions (NOAA-style teaching overlays).
 * Shown only when multi-parameter conditions match — never fabricated.
 */

export type WindSample = { time: number; value: number };

export const SOLAR_WIND_EDU_TEXT = {
  bzFlop:
    "Solar storm hits & magnetic field flops north-south so substorm potential grows",
  strongSouthward:
    "Strong southward field means aurora is building quickly",
  densityClimb: "Density slowly climbing means faster wind is nearby",
  slowSpeed: "Solar wind speed remains slow so no aurora shows yet",
  speedJump:
    "Big speed jump means aurora may dip deep into mid-latitudes",
  hotSheath:
    "High temperature means we are likely in a compressed sheath region of the storm",
  sheathMarker: "Solar storm sheath",
  /** ACE EPAM / GOES proton teaching graphic — continued ion rise ahead of a shock. */
  ionRiseShock:
    "This continued rise indicates another shockwave is coming",
} as const;

export type SolarWindEduKey = "bz" | "density" | "speed" | "temperature" | "proton";

export type SolarWindEduCallout = {
  caption: string;
  color: string;
  /** Short chart callout pointing at the feature. */
  callout?: { x: number; y: number; label: string; color: string };
};

export type SolarWindEducationalAnnotations = {
  /** Shared vertical marker time when a sheath-like signature is present. */
  sheathTime: number | null;
  /** Shared shaded window when speed jump + southward Bz coincide (teaching graphic). */
  activityWindow: { start: number; end: number } | null;
  /** Shaded late climb on energetic ion / proton flux charts. */
  protonRiseWindow: { start: number; end: number } | null;
  byKey: Partial<Record<SolarWindEduKey, SolarWindEduCallout>>;
};

type SeriesBag = {
  bz?: WindSample[];
  density?: WindSample[];
  speed?: WindSample[];
  temperature?: WindSample[];
  bt?: WindSample[];
  /** GOES ≥10 MeV (or primary ion channel) flux in pfu. */
  proton?: WindSample[];
};

const MINUTE = 60_000;

function meanOf(samples: WindSample[]): number | null {
  if (!samples.length) return null;
  return samples.reduce((sum, sample) => sum + sample.value, 0) / samples.length;
}

function thirdStats(samples: WindSample[]) {
  if (samples.length < 6) return null;
  const n = Math.max(2, Math.floor(samples.length / 3));
  const early = samples.slice(0, n);
  const late = samples.slice(-n);
  const earlyMean = meanOf(early);
  const lateMean = meanOf(late);
  if (earlyMean == null || lateMean == null) return null;
  const values = samples.map((sample) => sample.value);
  const peak = samples.reduce((best, sample) => (sample.value >= best.value ? sample : best));
  const trough = samples.reduce((best, sample) => (sample.value <= best.value ? sample : best));
  return {
    earlyMean,
    lateMean,
    min: Math.min(...values),
    max: Math.max(...values),
    peak,
    trough,
    latest: samples[samples.length - 1],
  };
}

function densityIsClimbing(stats: NonNullable<ReturnType<typeof thirdStats>>): boolean {
  return stats.lateMean > stats.earlyMean * 1.2 && stats.lateMean - stats.earlyMean >= 1.5;
}

function temperatureIsHot(
  temp: NonNullable<ReturnType<typeof thirdStats>>,
  densityClimbing: boolean,
  btElevated: boolean,
): boolean {
  if (!densityClimbing && !btElevated) return false;
  const jump = temp.lateMean >= temp.earlyMean * 1.4 && temp.lateMean - temp.earlyMean >= 20_000;
  const peakHot = temp.peak.value >= temp.earlyMean * 1.8 && temp.peak.value >= 80_000;
  return jump || peakHot;
}

function bzFlops(stats: NonNullable<ReturnType<typeof thirdStats>>): boolean {
  return stats.max >= 5 && stats.min <= -5;
}

/** Sustained/strong southward driving (teaching graphic: red arrow on negative Bz). */
function bzStrongSouthward(stats: NonNullable<ReturnType<typeof thirdStats>>): boolean {
  return stats.min <= -8 || (stats.lateMean <= -5 && stats.min <= -5);
}

/** Continued energetic-ion / proton rise (EPAM / GOES teaching graphic). */
function continuedParticleRise(stats: NonNullable<ReturnType<typeof thirdStats>>): boolean {
  if (!(stats.lateMean > 0 && stats.earlyMean >= 0)) return false;
  const ratio = stats.earlyMean > 0 ? stats.lateMean / stats.earlyMean : Infinity;
  const absolute = stats.lateMean - stats.earlyMean;
  // Log-like climb: clear late rise without requiring an S1 threshold crossing.
  return (ratio >= 2.5 && absolute >= 0.05) || (stats.lateMean >= 1 && ratio >= 1.8);
}

function largestSpeedJump(samples: WindSample[]): {
  time: number;
  value: number;
  delta: number;
} | null {
  let event: { time: number; value: number; delta: number } | null = null;
  for (let end = 1; end < samples.length; end++) {
    const point = samples[end];
    for (let start = end - 1; start >= 0; start--) {
      const elapsed = point.time - samples[start].time;
      if (elapsed > 20 * MINUTE) break;
      const delta = point.value - samples[start].value;
      if (elapsed > 0 && delta >= 80 && (!event || delta > event.delta)) {
        event = { time: point.time, value: point.value, delta };
      }
    }
  }
  return event;
}

function nearestSample(samples: WindSample[] | undefined, time: number): WindSample | null {
  if (!samples?.length) return null;
  let best = samples[0];
  let bestDist = Math.abs(samples[0].time - time);
  for (const sample of samples) {
    const dist = Math.abs(sample.time - time);
    if (dist < bestDist) {
      best = sample;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Build educational annotations for stacked solar-wind charts.
 * Captions mirror NOAA teaching graphics; only emit when evidence supports them.
 */
export function buildSolarWindEducationalAnnotations(
  series: SeriesBag,
): SolarWindEducationalAnnotations {
  const byKey: SolarWindEducationalAnnotations["byKey"] = {};
  const bzSamples = series.bz ?? [];
  const speedSamples = series.speed ?? [];
  const bz = thirdStats(bzSamples);
  const density = thirdStats(series.density ?? []);
  const speed = thirdStats(speedSamples);
  const temperature = thirdStats(series.temperature ?? []);
  const bt = thirdStats(series.bt ?? []);
  const proton = thirdStats(series.proton ?? []);

  const densityClimbing = density ? densityIsClimbing(density) : false;
  const btElevated = bt ? bt.lateMean >= 8 || bt.peak.value >= 10 : false;
  const speedSlow = speed ? speed.latest.value < 450 && speed.lateMean < 480 : false;
  const speedJump = largestSpeedJump(speedSamples);

  if (bz && bzStrongSouthward(bz)) {
    const south = bz.trough;
    byKey.bz = {
      caption: SOLAR_WIND_EDU_TEXT.strongSouthward,
      color: "#ef4444",
      callout: {
        x: south.time,
        y: south.value,
        label: "Strong southward Bz",
        color: "#ef4444",
      },
    };
  } else if (bz && bzFlops(bz)) {
    const south = bz.trough;
    byKey.bz = {
      caption: SOLAR_WIND_EDU_TEXT.bzFlop,
      color: "#ef4444",
      callout: {
        x: south.time,
        y: south.value,
        label: "Bz flop south",
        color: "#ef4444",
      },
    };
  }

  if (density && densityClimbing) {
    byKey.density = {
      caption: SOLAR_WIND_EDU_TEXT.densityClimb,
      color: "#f97316",
      callout: {
        x: density.peak.time,
        y: density.peak.value,
        label: "Density climbing",
        color: "#f97316",
      },
    };
  }

  if (speedJump) {
    byKey.speed = {
      caption: SOLAR_WIND_EDU_TEXT.speedJump,
      color: "#eab308",
      callout: {
        x: speedJump.time,
        y: speedJump.value,
        label: `Speed +${Math.round(speedJump.delta)} km/s`,
        color: "#eab308",
      },
    };
  } else if (speed && speedSlow && densityClimbing) {
    byKey.speed = {
      caption: SOLAR_WIND_EDU_TEXT.slowSpeed,
      color: "#eab308",
      callout: {
        x: speed.latest.time,
        y: speed.latest.value,
        label: "Still slow wind",
        color: "#eab308",
      },
    };
  }

  const hotSheath = temperature
    ? temperatureIsHot(temperature, densityClimbing, btElevated)
    : false;

  let sheathTime: number | null = null;
  if (hotSheath && temperature) {
    sheathTime = temperature.peak.time;
    byKey.temperature = {
      caption: SOLAR_WIND_EDU_TEXT.hotSheath,
      color: "#22c55e",
      callout: {
        x: temperature.peak.time,
        y: temperature.peak.value,
        label: "Hot sheath plasma",
        color: "#22c55e",
      },
    };
  } else if (densityClimbing && btElevated && density) {
    sheathTime = density.peak.time;
  }

  if (sheathTime != null && density) {
    const densNear = nearestSample(series.density, sheathTime);
    if (densNear && densNear.value < Math.max(density.earlyMean * 1.1, density.earlyMean + 1)) {
      if (!hotSheath) sheathTime = null;
    }
  }

  if (proton && continuedParticleRise(proton)) {
    byKey.proton = {
      caption: SOLAR_WIND_EDU_TEXT.ionRiseShock,
      color: "#facc15",
      callout: {
        x: proton.peak.time,
        y: proton.peak.value,
        label: "Ion flux rising",
        color: "#facc15",
      },
    };
  }

  // Green teaching window: concurrent speed jump + strong southward Bz.
  let activityWindow: { start: number; end: number } | null = null;
  if (speedJump && bz && bzStrongSouthward(bz)) {
    const start = Math.min(speedJump.time, bz.trough.time) - 10 * MINUTE;
    const endSamples = [...bzSamples, ...speedSamples].map((sample) => sample.time);
    const seriesEnd = endSamples.length ? Math.max(...endSamples) : speedJump.time + 2 * 60 * MINUTE;
    activityWindow = {
      start,
      end: Math.max(seriesEnd, speedJump.time + 30 * MINUTE),
    };
  }

  let protonRiseWindow: { start: number; end: number } | null = null;
  if (byKey.proton) {
    const samples = series.proton ?? [];
    const n = Math.max(2, Math.floor(samples.length / 3));
    const late = samples.slice(-n);
    if (late.length >= 2) {
      protonRiseWindow = { start: late[0].time, end: late[late.length - 1].time };
    }
  }

  return { sheathTime, activityWindow, protonRiseWindow, byKey };
}
