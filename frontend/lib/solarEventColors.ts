/** GOES flare-class scale — NOAA/GOES soft X-ray (0.1–0.8 nm).
 * Letter steps are ×10 in peak flux; R1+ radio blackouts begin at M1.
 * @see https://www.spaceweather.gov/phenomena/solar-flares-radio-blackouts/
 */
export const FLARE_SCALE = [
  { cls: "A", color: "#22c55e", label: "A-Class", desc: "Quiet", flux: "≥10⁻⁸ W/m²" },
  { cls: "B", color: "#eab308", label: "B-Class", desc: "Low", flux: "≥10⁻⁷ W/m²" },
  { cls: "C", color: "#f97316", label: "C-Class", desc: "Small", flux: "≥10⁻⁶ W/m²" },
  { cls: "M", color: "#ef4444", label: "M-Class", desc: "Medium · R1 radio blackout", flux: "≥10⁻⁵ W/m² · NOAA R1" },
  { cls: "X", color: "#a855f7", label: "X-Class", desc: "Extreme", flux: "≥10⁻⁴ W/m² · R3+" },
] as const;

const QUIET = "#22c55e";
const MINOR = "#eab308";
const MODERATE = "#f97316";
const MAJOR = "#ef4444";
const EXTREME = "#a855f7";
const MUTED = "#ffffff";

const FLARE_RANK: Record<string, number> = { A: 1, B: 2, C: 3, M: 4, X: 5 };

function flareLetter(value: string | null | undefined): string {
  const letter = (value || "A")[0]?.toUpperCase();
  return letter && letter in FLARE_RANK ? letter : "A";
}

export function flareClassColor(flareClass: string | null | undefined): string {
  if (!flareClass || flareClass === "N/A") return MUTED;
  return FLARE_SCALE.find((f) => f.cls === flareLetter(flareClass))?.color ?? "#ffffff";
}

/** GOES 0.1–0.8 nm flux in W/m² → A/B/C/M/X colour from the class legend. */
export function xrayFluxColor(fluxWm2: number): string {
  if (!Number.isFinite(fluxWm2) || fluxWm2 < 1e-7) return FLARE_SCALE[0].color;
  if (fluxWm2 >= 1e-4) return FLARE_SCALE[4].color;
  if (fluxWm2 >= 1e-5) return FLARE_SCALE[3].color;
  if (fluxWm2 >= 1e-6) return FLARE_SCALE[2].color;
  return FLARE_SCALE[1].color;
}

/** Chart values are flux × 10⁷, so 5.6 is a B5.6. */
export function xrayScaledFluxColor(scaled: number): string {
  return xrayFluxColor(scaled * 1e-7);
}

function worstFlareLetter(flares: Record<string, unknown>[]): string {
  let worst = "A";
  for (const flare of flares) {
    const letter = flareLetter(String(flare.classType ?? flare.class ?? "A"));
    if ((FLARE_RANK[letter] ?? 0) > (FLARE_RANK[worst] ?? 0)) worst = letter;
  }
  return worst;
}

function cmeHasEarthDirected(cmes: Record<string, unknown>[]): boolean {
  return cmes.some((cme) => {
    const analyses = (cme.cmeAnalyses as Record<string, unknown>[] | undefined) ?? [];
    const analysis = analyses.find((a) => a.isMostAccurate) ?? analyses[0];
    const halfAngle = Number(analysis?.halfAngle ?? 0);
    return Boolean(cme.linkedEvents) || halfAngle >= 120;
  });
}

function maxGstKp(storms: Record<string, unknown>[]): number | null {
  let max: number | null = null;
  for (const storm of storms) {
    const rows = (storm.allKpIndex as { kpIndex?: number }[] | undefined) ?? [];
    for (const row of rows) {
      const kp = row.kpIndex;
      if (kp != null && Number.isFinite(kp) && (max == null || kp > max)) max = kp;
    }
  }
  return max;
}

/** 7-day flare count — worst class in the window, then event-rate fallback. */
export function donkiFlareCountColor(
  count: number,
  flares: Record<string, unknown>[],
): string {
  if (count === 0) return QUIET;
  if (flares.length > 0) return flareClassColor(worstFlareLetter(flares));
  if (count >= 40) return MAJOR;
  if (count >= 15) return MODERATE;
  if (count >= 5) return MINOR;
  return QUIET;
}

/** 7-day CME count — earth-directed/halo CMEs elevate severity. */
export function donkiCmeCountColor(count: number, cmes: Record<string, unknown>[]): string {
  if (count === 0) return QUIET;
  if (cmeHasEarthDirected(cmes)) return MAJOR;
  if (count >= 30) return MAJOR;
  if (count >= 12) return MODERATE;
  if (count >= 4) return MINOR;
  return QUIET;
}

/** 7-day geomagnetic storm count — uses peak Kp from GST records when available. */
export function donkiStormCountColor(
  count: number,
  storms: Record<string, unknown>[],
): string {
  if (count === 0) return QUIET;
  const peakKp = maxGstKp(storms);
  if (peakKp != null && peakKp >= 8) return EXTREME;
  if (peakKp != null && peakKp >= 6) return MAJOR;
  if (peakKp != null && peakKp >= 5) return MODERATE;
  if (count >= 3) return MAJOR;
  if (count >= 1) return MINOR;
  return QUIET;
}
