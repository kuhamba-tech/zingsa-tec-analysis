/**
 * Shared Scientific Intelligence helpers for dashboard explanations.
 * Deterministic builders remain the source of truth for numbers;
 * this module standardises the specialist reasoning layout.
 */

import type { ChartAnalysisBlock, ChartAnalysisSections } from "./multiSourceChartAnalysis";

export const SCIENTIFIC_SECTION_ORDER = [
  "whatHappening",
  "whyHappening",
  "trends",
  "literature",
  "zimbabweImpact",
  "forecast",
  "recommendations",
  "confidence",
] as const;

export const SCIENTIFIC_SECTION_LABELS: Record<(typeof SCIENTIFIC_SECTION_ORDER)[number], string> = {
  whatHappening: "What is happening?",
  whyHappening: "Why is it happening?",
  trends: "Trend analysis",
  literature: "Scientific literature",
  zimbabweImpact: "Zimbabwe impact assessment",
  forecast: "Forecast and outlook",
  recommendations: "Recommended actions",
  confidence: "Data quality and confidence",
};

/** Build a ChartAnalysisBlock with Key Scientific Insights as the lead surface. */
export function buildScientificBlock(opts: {
  assessment: string;
  insights: string[];
  bullets?: string[];
  sections?: ChartAnalysisSections;
  confidence?: string;
  references?: ChartAnalysisBlock["references"];
}): ChartAnalysisBlock {
  const insights = opts.insights.filter(Boolean);
  const bullets = opts.bullets?.filter(Boolean) ?? [];
  return {
    lead: opts.assessment,
    insights,
    bullets: bullets.length ? bullets : insights.slice(0, 5),
    sections: opts.sections,
    confidence: opts.confidence,
    references: opts.references,
  };
}

/** Basic series stats for quantitative trend bullets (deterministic). */
export function seriesStats(values: Array<number | null | undefined>): {
  count: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  latest: number | null;
  delta: number | null;
  pctChange: number | null;
} {
  const nums = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (!nums.length) {
    return { count: 0, min: null, max: null, mean: null, latest: null, delta: null, pctChange: null };
  }
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const latest = nums[nums.length - 1];
  const first = nums[0];
  const delta = latest - first;
  const pctChange = first !== 0 ? (100 * delta) / Math.abs(first) : null;
  return { count: nums.length, min, max, mean, latest, delta, pctChange };
}

/** Proton-only solar-wind dynamic pressure (nPa). */
export function solarWindDynamicPressureNpa(densityCm3: number, speedKms: number): number | null {
  if (!Number.isFinite(densityCm3) || !Number.isFinite(speedKms)) return null;
  return 1.6726e-6 * densityCm3 * speedKms * speedKms;
}

/** Dawn–dusk electric field Ey ≈ −V × Bz × 10⁻³ (mV/m), GSM convention stated by caller. */
export function solarWindEyMvm(speedKms: number, bzNt: number): number | null {
  if (!Number.isFinite(speedKms) || !Number.isFinite(bzNt)) return null;
  return -speedKms * bzNt * 1e-3;
}
