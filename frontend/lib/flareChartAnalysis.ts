import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import type { FlareFrequenciesResponse, FlareMonthDay, StormDaysResponse } from "./types";

function sum(values: (number | null | undefined)[]): number {
  return values.reduce<number>((total, value) => total + (value != null && Number.isFinite(value) ? value : 0), 0);
}

function peakDay(
  days: FlareMonthDay[],
  pick: (day: FlareMonthDay) => number,
): FlareMonthDay | null {
  let best: FlareMonthDay | null = null;
  let peak = -1;
  for (const day of days) {
    const value = pick(day);
    if (value > peak) {
      peak = value;
      best = day;
    }
  }
  return best;
}

export function analyzeFlareMonthChart(days: FlareMonthDay[]): ChartAnalysisBlock {
  const withFlares = days.filter((day) => (day.c_count ?? 0) + (day.m_count ?? 0) + (day.x_count ?? 0) > 0);
  const cTotal = sum(days.map((day) => day.c_count));
  const mTotal = sum(days.map((day) => day.m_count));
  const xTotal = sum(days.map((day) => day.x_count));
  const ssnValues = days.map((day) => day.ssn).filter((value): value is number => value != null && Number.isFinite(value));
  const ssnLatest = ssnValues.at(-1) ?? null;
  const ssnPeak = ssnValues.length ? Math.max(...ssnValues) : null;
  const ssnFloor = ssnValues.length ? Math.min(...ssnValues) : null;
  const busiest = peakDay(days, (day) => (day.c_count ?? 0) + (day.m_count ?? 0) + (day.x_count ?? 0));
  const mPeak = peakDay(days, (day) => day.m_count ?? 0);
  const xPeak = peakDay(days, (day) => day.x_count ?? 0);

  return {
    lead: "This graph counts daily C-, M- and X-class solar flares (stacked bars) against the daily sunspot number (blue line). Sunspot number tracks how spotted and magnetically complex the Earth-facing disk is. Flare bars show how often that complexity released soft X-rays. It is a solar-activity chronicle, not a geomagnetic storm forecast and not a Zimbabwe TEC map.",
    bullets: [
      withFlares.length
        ? `In this window there were ${cTotal} C-class, ${mTotal} M-class and ${xTotal} X-class flares across ${withFlares.length} active days.`
        : "No C-, M- or X-class flare counts are available in this window.",
      ssnLatest != null && ssnPeak != null && ssnFloor != null
        ? `Sunspot number ends near ${Math.round(ssnLatest)}, ranging from about ${Math.round(ssnFloor)} to ${Math.round(ssnPeak)}. Higher sunspot number raises the chance of flares over days to weeks; it does not by itself mean a storm has hit Earth.`
        : "Sunspot number is incomplete for part of this window.",
      busiest && ((busiest.c_count ?? 0) + (busiest.m_count ?? 0) + (busiest.x_count ?? 0)) > 0
        ? `The busiest flare day was ${busiest.label || busiest.date} with ${(busiest.c_count ?? 0) + (busiest.m_count ?? 0) + (busiest.x_count ?? 0)} flares (C ${busiest.c_count ?? 0}, M ${busiest.m_count ?? 0}, X ${busiest.x_count ?? 0}).`
        : "No single day stands out with elevated flare counts.",
      mPeak && (mPeak.m_count ?? 0) > 0
        ? `M-class activity peaked on ${mPeak.label || mPeak.date} (${mPeak.m_count} M-flares). M1 and above can drive R1 radio blackouts on the sunlit side.`
        : "No M-class flares are recorded in this window.",
      xPeak && (xPeak.x_count ?? 0) > 0
        ? `X-class activity peaked on ${xPeak.label || xPeak.date} (${xPeak.x_count} X-flares). X-class events can cause stronger R-scale blackouts and deserve a CME / Earth-directed check.`
        : "No X-class flares are recorded in this window.",
      "Zimbabwe impact: flares affect HF radio and dayside ionosphere within minutes of the X-ray peak when Zimbabwe is in daylight. Compare the GOES X-ray and D-RAP panels for blackout risk. Geomagnetic storms and CORS TEC changes usually need a later CME/solar-wind arrival — do not treat a flare bar alone as a TEC storm over Zimbabwe.",
    ],
  };
}

export function analyzeDailyStormKpChart(
  days: FlareMonthDay[],
  peaks: (number | null)[],
): ChartAnalysisBlock {
  const pairs = days.map((day, index) => ({ day, kp: peaks[index] ?? null }))
    .filter((row): row is { day: FlareMonthDay; kp: number } => row.kp != null && Number.isFinite(row.kp));
  const peak = pairs.reduce<(typeof pairs)[number] | null>((best, row) => (!best || row.kp > best.kp ? row : best), null);
  const stormDays = pairs.filter((row) => row.kp >= 5).length;
  const activeDays = pairs.filter((row) => row.kp >= 4 && row.kp < 5).length;

  return {
    lead: "This graph shows the highest observed planetary Kp for each UTC day in the Analysis window. Colour bands mark NOAA G-scale storm levels: G1 begins near Kp 5. Kp is a global mid-latitude disturbance index. It is not Zimbabwe TEC, S4, or HF absorption by itself.",
    bullets: [
      pairs.length
        ? `Kp is available on ${pairs.length} of ${days.length} days in this window.`
        : "No daily Kp peaks are available for these dates.",
      peak
        ? `The highest daily maximum was Kp ${peak.kp.toFixed(2)} on ${peak.day.label || peak.day.date}${peak.kp >= 5 ? " — that day reached geomagnetic storm territory (G1 or stronger)." : peak.kp >= 4 ? " — active but below the G1 storm threshold." : " — quiet to unsettled."}`
        : "No peak Kp day can be named yet.",
      `Storm-level days (daily max Kp ≥ 5): ${stormDays}. Active days (4 ≤ Kp < 5): ${activeDays}.`,
      "Zimbabwe impact: G-scale wording is high-latitude oriented. For Zimbabwe (~20°S), treat elevated Kp as a cue to inspect local CORS TEC, scintillation S4, and ΔVTEC against the quiet reference — especially when IMF Bz was south and solar wind was fast on the same UTC days.",
    ],
  };
}

export function analyzeFlareFrequencyChart(payload: FlareFrequenciesResponse | null): ChartAnalysisBlock {
  const points = payload?.points ?? [];
  const latest = points.at(-1) ?? null;
  const peakYear = points.reduce<(typeof points)[number] | null>((best, row) => {
    const total = (row.c_count ?? 0) + (row.m_count ?? 0) + (row.x_count ?? 0);
    const bestTotal = best ? (best.c_count ?? 0) + (best.m_count ?? 0) + (best.x_count ?? 0) : -1;
    return total > bestTotal ? row : best;
  }, null);

  return {
    lead: "This graph shows yearly counts of C-, M- and X-class solar flares with the yearly mean sunspot number. It places today’s disk activity on the solar-cycle scale. It is not a live radio-blackout product and not a Zimbabwe ionosphere forecast.",
    bullets: [
      latest
        ? `Latest year ${latest.year}: C ${latest.c_count ?? "—"}, M ${latest.m_count ?? "—"}, X ${latest.x_count ?? "—"}, mean sunspot number ${latest.ssn == null ? "—" : Math.round(latest.ssn)}.`
        : "Yearly flare frequency samples are not loaded yet.",
      peakYear
        ? `The busiest year in this record is ${peakYear.year} with ${(peakYear.c_count ?? 0) + (peakYear.m_count ?? 0) + (peakYear.x_count ?? 0)} C/M/X flares.`
        : "No peak year can be named yet.",
      "Zimbabwe impact: solar-cycle context explains why flare seasons cluster. Operational decisions for HF, GNSS and power still need the live GOES, D-RAP, Kp/Dst and CORS TEC panels for the same UTC day.",
    ],
  };
}

export function analyzeStormDaysChart(payload: StormDaysResponse | null): ChartAnalysisBlock {
  const years = payload?.years ?? [];
  const latest = years.at(-1) ?? null;
  const peak = years.reduce<(typeof years)[number] | null>((best, row) => {
    const total = row.g1 + row.g2 + row.g3 + row.g4 + row.g5;
    const bestTotal = best ? best.g1 + best.g2 + best.g3 + best.g4 + best.g5 : -1;
    return total > bestTotal ? row : best;
  }, null);

  return {
    lead: "This graph counts how many days each year reached a geomagnetic storm on the GFZ Kp record. A day is counted once at the strongest G-level reached that day. G1 begins when the day’s highest Kp reaches about 5. It is a storm-climatology chart, not a Zimbabwe TEC time series.",
    bullets: [
      latest
        ? `Latest year ${latest.year}: G1 ${latest.g1}, G2 ${latest.g2}, G3 ${latest.g3}, G4 ${latest.g4}, G5 ${latest.g5} storm days (year-to-date if incomplete).`
        : "Storm-day yearly samples are not loaded yet.",
      peak
        ? `The stormiest year in this plot is ${peak.year} with ${peak.g1 + peak.g2 + peak.g3 + peak.g4 + peak.g5} storm days.`
        : "No peak storm year can be named yet.",
      "Zimbabwe impact: more G-days in a year raise the chance of disturbed ionosphere episodes, but each event must still be checked with local TEC, S4, Bz and solar wind. High-latitude G wording can overstate surface impact near 20°S.",
    ],
  };
}
