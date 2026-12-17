/**
 * Northern / central / southern Zimbabwe latitude bands for TEC comparison charts.
 * Thresholds match corsGeneticOptimizer regionHint (≈ −18.2° / −20.2°).
 */

import type { LiveObservation, LiveStationVtecSeries, Station } from "@/lib/types";
import { isSurveyorGeneral } from "@/lib/liveStationStatus";
import { hourOfDayUtc } from "@/lib/tecTeachingMath";

export type ZimbabweLatBandId = "northern" | "central" | "southern";

export const ZIMBABWE_LAT_BANDS: {
  id: ZimbabweLatBandId;
  label: string;
  color: string;
}[] = [
  { id: "northern", label: "Northern Zimbabwe", color: "#2563eb" },
  { id: "central", label: "Central Zimbabwe", color: "#16a34a" },
  { id: "southern", label: "Southern Zimbabwe", color: "#ea580c" },
];

/** One mean per UT hour, 00 through 23. */
export const LAT_BAND_DIURNAL_HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** Static catalog latitudes (CORS_FILES / stations.py) — used when live catalog is empty. */
export const ZIMBABWE_STATION_LATS: Record<string, number> = {
  muto: -17.40452552,
  mata: -20.84527778,
  muta: -18.97829762,
  bula: -20.16531328,
  gwer: -19.51195226,
  hacy: -17.825166,
  masv: -20.08775776,
  hara: -17.78140871,
  zinh: -17.78483089,
  lupa: -18.94696921,
  cent: -16.73144103,
  karo: -16.81896637,
  kwek: -18.93450249,
  gokw: -18.21248449,
  gsu: -20.43602472,
  chir: -21.04512914,
  chim: -19.80266433,
  chiv: -19.01795928,
  kari: -16.51946232,
  tsho: -19.77047206,
  vicf: -17.92673716,
  gutu: -19.646095,
  beit: -22.21018295,
  bing: -17.6250928,
  nkay: -18.98635139,
};

export function normalizeStationCode(code: string): string {
  return (code || "").toLowerCase().replace(/_+$/, "");
}

export function zimbabweLatBand(lat: number): ZimbabweLatBandId {
  if (lat > -18.2) return "northern";
  if (lat > -20.2) return "central";
  return "southern";
}

export function stationLatLookup(
  catalog?: Station[] | null,
): Map<string, number> {
  const map = new Map<string, number>();
  for (const [code, lat] of Object.entries(ZIMBABWE_STATION_LATS)) {
    map.set(code, lat);
  }
  if (catalog) {
    for (const s of catalog) {
      if (!Number.isFinite(s.lat)) continue;
      const code = normalizeStationCode(s.code);
      map.set(code, s.lat);
    }
  }
  return map;
}

export type LatBandDiurnalSeries = {
  hours: number[];
  northern: (number | null)[];
  central: (number | null)[];
  southern: (number | null)[];
  stationCounts: Record<ZimbabweLatBandId, number>;
  sampleCounts: Record<ZimbabweLatBandId, number>;
  hoursWithData: number;
};

function emptySeries(): LatBandDiurnalSeries {
  const hours = [...LAT_BAND_DIURNAL_HOURS];
  const nulls = hours.map(() => null);
  return {
    hours,
    northern: [...nulls],
    central: [...nulls],
    southern: [...nulls],
    stationCounts: { northern: 0, central: 0, southern: 0 },
    sampleCounts: { northern: 0, central: 0, southern: 0 },
    hoursWithData: 0,
  };
}

/** Keep the observation in its own UT hour. Do not fold it onto a 3-hour tick. */
function diurnalHourBin(hourUt: number): number | null {
  if (!Number.isFinite(hourUt)) return null;
  const hour = Math.floor(hourUt);
  if (hour < 0 || hour > 23) return null;
  return hour;
}

function finalizeBuckets(
  buckets: Map<ZimbabweLatBandId, Map<number, number[]>>,
  stationsSeen: Map<ZimbabweLatBandId, Set<string>>,
): LatBandDiurnalSeries {
  const out = emptySeries();
  let hoursWithData = 0;
  for (const band of ZIMBABWE_LAT_BANDS) {
    out.stationCounts[band.id] = stationsSeen.get(band.id)?.size ?? 0;
    const byHour = buckets.get(band.id) ?? new Map();
    const arr = out[band.id];
    for (let i = 0; i < out.hours.length; i++) {
      const h = out.hours[i];
      const vals = byHour.get(h);
      if (!vals?.length) {
        arr[i] = null;
        continue;
      }
      const mean = vals.reduce((a: number, b: number) => a + b, 0) / vals.length;
      arr[i] = Math.round(mean * 100) / 100;
      out.sampleCounts[band.id] += vals.length;
      if (i === 0 || out.northern[i] != null || out.central[i] != null || out.southern[i] != null) {
        /* counted below */
      }
    }
  }
  for (let i = 0; i < out.hours.length; i++) {
    if (out.northern[i] != null || out.central[i] != null || out.southern[i] != null) {
      hoursWithData += 1;
    }
  }
  out.hoursWithData = hoursWithData;
  return out;
}

export type LatBandDiurnalStats = LatBandDiurnalSeries & {
  std: Record<ZimbabweLatBandId, (number | null)[]>;
  /** First and last UTC day that contributed a sample, YYYY-MM-DD. */
  period: [string, string] | null;
};

/** UTC days that contain a measured VTEC sample, oldest first. */
export function utcDaysInStationSeries(series: LiveStationVtecSeries[]): string[] {
  const days = new Set<string>();
  for (const row of series) {
    const code = normalizeStationCode(row.station);
    if (isSurveyorGeneral(code)) continue;
    for (const point of row.points ?? []) {
      if (point.vtec_tecu == null || !Number.isFinite(point.vtec_tecu)) continue;
      if (point.vtec_tecu <= 0 || point.vtec_tecu > 100) continue;
      const ms = Date.parse(point.time);
      if (!Number.isFinite(ms)) continue;
      days.add(new Date(ms).toISOString().slice(0, 10));
    }
  }
  return [...days].sort();
}

/** Mean and sample standard deviation of measured VTEC in each UT hour.
 *  `utcDay` (YYYY-MM-DD) keeps only that Universal Time day.
 */
export function latBandDiurnalMeanStd(
  series: LiveStationVtecSeries[],
  latByStation?: Map<string, number>,
  utcDay?: string | null,
): LatBandDiurnalStats {
  const lats = latByStation ?? stationLatLookup();
  const buckets = new Map<ZimbabweLatBandId, Map<number, number[]>>();
  const stationsSeen = new Map<ZimbabweLatBandId, Set<string>>();
  let firstMs = Number.POSITIVE_INFINITY;
  let lastMs = Number.NEGATIVE_INFINITY;
  for (const band of ZIMBABWE_LAT_BANDS) {
    buckets.set(band.id, new Map());
    stationsSeen.set(band.id, new Set());
  }

  for (const row of series) {
    const code = normalizeStationCode(row.station);
    if (isSurveyorGeneral(code)) continue;
    const lat = lats.get(code);
    if (lat == null || !Number.isFinite(lat)) continue;
    const band = zimbabweLatBand(lat);
    const hourMap = buckets.get(band)!;
    for (const point of row.points ?? []) {
      if (point.vtec_tecu == null || !Number.isFinite(point.vtec_tecu)) continue;
      if (point.vtec_tecu <= 0 || point.vtec_tecu > 100) continue;
      const ms = Date.parse(point.time);
      if (!Number.isFinite(ms)) continue;
      if (utcDay && new Date(ms).toISOString().slice(0, 10) !== utcDay) continue;
      const tick = diurnalHourBin(hourOfDayUtc(point.time) ?? Number.NaN);
      if (tick == null) continue;
      stationsSeen.get(band)!.add(code);
      const values = hourMap.get(tick) ?? [];
      values.push(point.vtec_tecu);
      hourMap.set(tick, values);
      if (ms < firstMs) firstMs = ms;
      if (ms > lastMs) lastMs = ms;
    }
  }

  const base = finalizeBuckets(buckets, stationsSeen);
  const std = {} as Record<ZimbabweLatBandId, (number | null)[]>;
  for (const band of ZIMBABWE_LAT_BANDS) {
    const byHour = buckets.get(band.id) ?? new Map();
    std[band.id] = base.hours.map((hour) => {
      const values = byHour.get(hour) ?? [];
      if (values.length < 2) return null;
      const mean = values.reduce((sum: number, value: number) => sum + value, 0) / values.length;
      const variance = values.reduce((sum: number, value: number) => sum + (value - mean) ** 2, 0) / (values.length - 1);
      return Math.round(Math.sqrt(variance) * 100) / 100;
    });
  }
  const period: [string, string] | null = Number.isFinite(firstMs) && Number.isFinite(lastMs)
    ? [new Date(firstMs).toISOString().slice(0, 10), new Date(lastMs).toISOString().slice(0, 10)]
    : null;
  return { ...base, std, period };
}

export type LatBandTimelinePoint = {
  time: number;
  values: Record<ZimbabweLatBandId, number | null>;
  std: Record<ZimbabweLatBandId, number | null>;
};

/** Build measured hourly regional means for every UTC day in a shared time window. */
export function latBandDiurnalTimeline(
  series: LiveStationVtecSeries[],
  startMs: number,
  endMs: number,
  latByStation?: Map<string, number>,
): LatBandTimelinePoint[] {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];
  const rowsByDay = new Map<number, LiveStationVtecSeries[]>();
  for (const row of series) {
    const pointsByDay = new Map<number, LiveStationVtecSeries["points"]>();
    for (const point of row.points) {
      const time = Date.parse(point.time);
      if (!Number.isFinite(time) || time < startMs || time >= endMs) continue;
      const dayStart = Math.floor(time / 86_400_000) * 86_400_000;
      const points = pointsByDay.get(dayStart) ?? [];
      points.push(point);
      pointsByDay.set(dayStart, points);
    }
    for (const [dayStart, points] of pointsByDay) {
      const rows = rowsByDay.get(dayStart) ?? [];
      rows.push({ ...row, points });
      rowsByDay.set(dayStart, rows);
    }
  }
  const firstDay = Math.floor(startMs / 86_400_000) * 86_400_000;
  const output: LatBandTimelinePoint[] = [];

  for (let dayStart = firstDay; dayStart < endMs; dayStart += 86_400_000) {
    const stats = latBandDiurnalMeanStd(rowsByDay.get(dayStart) ?? [], latByStation);
    for (let index = 0; index < stats.hours.length; index++) {
      const time = dayStart + stats.hours[index] * 3_600_000;
      if (time < startMs || time >= endMs) continue;
      output.push({
        time,
        values: {
          northern: stats.northern[index],
          central: stats.central[index],
          southern: stats.southern[index],
        },
        std: {
          northern: stats.std.northern[index],
          central: stats.std.central[index],
          southern: stats.std.southern[index],
        },
      });
    }
  }
  return output;
}

export type LatBandReferenceTimelinePoint = {
  time: number;
  values: Record<ZimbabweLatBandId, number | null>;
  median5: Record<ZimbabweLatBandId, number | null>;
  median27: Record<ZimbabweLatBandId, number | null>;
  samples5: Record<ZimbabweLatBandId, number>;
  samples27: Record<ZimbabweLatBandId, number>;
};

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Match each regional observation to prior measured values at the same UTC hour. */
export function latBandReferenceTimeline(
  series: LiveStationVtecSeries[],
  historyStartMs: number,
  endMs: number,
  displayStartMs = historyStartMs,
  latByStation?: Map<string, number>,
): LatBandReferenceTimelinePoint[] {
  const history = latBandDiurnalTimeline(series, historyStartMs, endMs, latByStation);
  const byDayHour = new Map<number, LatBandTimelinePoint>();
  for (const point of history) {
    const day = Math.floor(point.time / 86_400_000);
    const hour = new Date(point.time).getUTCHours();
    byDayHour.set(day * 24 + hour, point);
  }
  return history.filter(point => point.time >= displayStartMs).map(point => {
    const day = Math.floor(point.time / 86_400_000);
    const hour = new Date(point.time).getUTCHours();
    const median5 = {} as Record<ZimbabweLatBandId, number | null>;
    const median27 = {} as Record<ZimbabweLatBandId, number | null>;
    const samples5 = {} as Record<ZimbabweLatBandId, number>;
    const samples27 = {} as Record<ZimbabweLatBandId, number>;
    for (const band of ZIMBABWE_LAT_BANDS) {
      const previous: number[] = [];
      for (let offset = 1; offset <= 27; offset++) {
        const value = byDayHour.get((day - offset) * 24 + hour)?.values[band.id];
        if (value != null && Number.isFinite(value)) previous.push(value);
        if (offset === 5) {
          samples5[band.id] = previous.length;
          median5[band.id] = previous.length >= 3 ? median(previous) : null;
        }
      }
      samples27[band.id] = previous.length;
      median27[band.id] = previous.length >= 10 ? median(previous) : null;
    }
    return {
      time: point.time,
      values: point.values,
      median5,
      median27,
      samples5,
      samples27,
    };
  });
}

export function latBandDiurnalFromStationSeries(
  series: LiveStationVtecSeries[],
  latByStation?: Map<string, number>,
): LatBandDiurnalSeries {
  const lats = latByStation ?? stationLatLookup();
  const buckets = new Map<ZimbabweLatBandId, Map<number, number[]>>();
  const stationsSeen = new Map<ZimbabweLatBandId, Set<string>>();
  for (const band of ZIMBABWE_LAT_BANDS) {
    buckets.set(band.id, new Map());
    stationsSeen.set(band.id, new Set());
  }

  for (const s of series) {
    const code = normalizeStationCode(s.station);
    if (isSurveyorGeneral(code)) continue;
    const lat = lats.get(code);
    if (lat == null || !Number.isFinite(lat)) continue;
    const band = zimbabweLatBand(lat);
    stationsSeen.get(band)!.add(code);
    const hourMap = buckets.get(band)!;
    for (const p of s.points ?? []) {
      if (p.vtec_tecu == null || !Number.isFinite(p.vtec_tecu)) continue;
      if (p.vtec_tecu <= 0 || p.vtec_tecu > 100) continue;
      const h = hourOfDayUtc(p.time);
      if (h == null) continue;
      const tick = diurnalHourBin(h);
      if (tick == null) continue;
      const arr = hourMap.get(tick) ?? [];
      arr.push(p.vtec_tecu);
      hourMap.set(tick, arr);
    }
  }
  return finalizeBuckets(buckets, stationsSeen);
}

/** Hourly mean VTEC by lat band from raw live observations (GOPI or Gg rows). */
export function latBandDiurnalFromObservations(
  rows: LiveObservation[],
  latByStation?: Map<string, number>,
): LatBandDiurnalSeries {
  const lats = latByStation ?? stationLatLookup();
  const buckets = new Map<ZimbabweLatBandId, Map<number, number[]>>();
  const stationsSeen = new Map<ZimbabweLatBandId, Set<string>>();
  for (const band of ZIMBABWE_LAT_BANDS) {
    buckets.set(band.id, new Map());
    stationsSeen.set(band.id, new Set());
  }

  for (const o of rows) {
    if (o.vtec_tecu == null || !Number.isFinite(o.vtec_tecu)) continue;
    if (o.vtec_tecu <= 0 || o.vtec_tecu > 100) continue;
    const code = normalizeStationCode(o.station);
    if (isSurveyorGeneral(code)) continue;
    const lat = lats.get(code);
    if (lat == null || !Number.isFinite(lat)) continue;
    const band = zimbabweLatBand(lat);
    stationsSeen.get(band)!.add(code);
    const h = hourOfDayUtc(o.time);
    if (h == null) continue;
    const tick = diurnalHourBin(h);
    if (tick == null) continue;
    const hourMap = buckets.get(band)!;
    const arr = hourMap.get(tick) ?? [];
    arr.push(o.vtec_tecu);
    hourMap.set(tick, arr);
  }
  return finalizeBuckets(buckets, stationsSeen);
}

/**
 * Reconstruct a full-day Gg lat-band curve by applying measured station mean
 * ΔVTEC (Gg − GOPI) from the comparison window onto the denser GOPI station series.
 */
export function latBandDiurnalGgFromGopiPlusDelta(
  gopiSeries: LiveStationVtecSeries[],
  gopiRows: LiveObservation[],
  ggRows: LiveObservation[],
  latByStation?: Map<string, number>,
): LatBandDiurnalSeries & { mode: "direct" | "offset"; meanDeltaTecu: number | null } {
  const direct = latBandDiurnalFromObservations(ggRows, latByStation);
  if (direct.hoursWithData >= 5) {
    return { ...direct, mode: "direct", meanDeltaTecu: null };
  }

  const key = (o: LiveObservation) =>
    `${normalizeStationCode(o.station)}|${o.prn ?? ""}|${o.time}`;
  // Prefer per-station mean Δ from matched samples; fall back to global mean Δ.
  const gopiByKey = new Map<string, number>();
  for (const o of gopiRows) {
    if (o.vtec_tecu == null || !Number.isFinite(o.vtec_tecu)) continue;
    gopiByKey.set(key(o), o.vtec_tecu);
  }
  const deltaByStation = new Map<string, number[]>();
  const allDeltas: number[] = [];
  for (const o of ggRows) {
    if (o.vtec_tecu == null || !Number.isFinite(o.vtec_tecu)) continue;
    const g = gopiByKey.get(key(o));
    if (g == null) continue;
    const d = o.vtec_tecu - g;
    allDeltas.push(d);
    const code = normalizeStationCode(o.station);
    const arr = deltaByStation.get(code) ?? [];
    arr.push(d);
    deltaByStation.set(code, arr);
  }
  const stationDelta = new Map<string, number>();
  for (const [code, vals] of deltaByStation) {
    stationDelta.set(code, vals.reduce((a, b) => a + b, 0) / vals.length);
  }
  const globalDelta =
    allDeltas.length > 0
      ? allDeltas.reduce((a, b) => a + b, 0) / allDeltas.length
      : null;

  if (globalDelta == null && stationDelta.size === 0) {
    return { ...direct, mode: "direct", meanDeltaTecu: null };
  }

  const adjusted: LiveStationVtecSeries[] = gopiSeries.map((s) => {
    const code = normalizeStationCode(s.station);
    const d = stationDelta.get(code) ?? globalDelta ?? 0;
    return {
      ...s,
      points: (s.points ?? []).map((p) => ({
        ...p,
        vtec_tecu: Math.round((p.vtec_tecu + d) * 100) / 100,
      })),
      latest_vtec:
        s.latest_vtec != null
          ? Math.round((s.latest_vtec + d) * 100) / 100
          : null,
      mean_vtec:
        s.mean_vtec != null ? Math.round((s.mean_vtec + d) * 100) / 100 : null,
    };
  });

  const series = latBandDiurnalFromStationSeries(adjusted, latByStation);
  return {
    ...series,
    mode: "offset",
    meanDeltaTecu: globalDelta != null ? Math.round(globalDelta * 100) / 100 : null,
  };
}
