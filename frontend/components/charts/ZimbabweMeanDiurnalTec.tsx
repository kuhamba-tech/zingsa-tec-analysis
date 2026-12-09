"use client";

import { useEffect, useMemo, useRef, useState, useContext } from "react";
import {
  Chart as ChartJS,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
  type Chart,
  type Plugin,
} from "chart.js";
import { Line } from "react-chartjs-2";
import ChartAnalysisBox from "@/components/dashboard/ChartAnalysisBox";
import { crossRelateVtecToOtherGraphs } from "@/lib/dashboardChartAnalysis";
import { getSolarActivity, getHeliosphericMonitor } from "@/lib/api";
import { peekHeliosphericMonitor } from "@/lib/heliosphericStore";
import type { HeliosphericMonitorResponse, SolarActivityFull } from "@/lib/types";
import { getGlobalVtecByStation, getLiveVtecByStation } from "@/lib/api";
import type { LiveStationVtecSeries } from "@/lib/types";
import {
  latBandDiurnalTimeline,
  latBandDiurnalMeanStd,
  utcDaysInStationSeries,
  type LatBandDiurnalStats,
  type ZimbabweLatBandId,
} from "@/lib/zimbabweLatBands";
import { ONE_H_MS, utcTimeAxisProps } from "@/lib/chartTimeAxis";
import { reportPlotAreaPlugin, type PlotAreaReporter } from "@/lib/chartPlotArea";
import { useAutoOpenOnView } from "@/lib/useAutoOpenOnView";

import ChartDateRange, { ChartDateRangeContext } from "./ChartDateRange";

ChartJS.register(LinearScale, PointElement, LineElement, Tooltip, Legend);
ChartJS.defaults.color = "#ffffff";
ChartJS.defaults.animation = false;

/** Same roles as the Italian latitude figure: nearer the equator, middle, further south. */
const BANDS: { id: ZimbabweLatBandId; label: string; color: string }[] = [
  { id: "northern", label: "Northern Zimbabwe", color: "#3b82f6" },
  { id: "central", label: "Central Zimbabwe", color: "#f97316" },
  { id: "southern", label: "Southern Zimbabwe", color: "#eab308" },
];

type RegionChoice = "all" | ZimbabweLatBandId | null;

type MeanPoint = {
  x: number;
  y: number | null;
  std: number | null;
  observed: number | null;
  source: "observed" | "global";
};

const REGION_CHOICES: { id: RegionChoice; label: string }[] = [
  { id: "all", label: "All regions" },
  { id: "northern", label: "North" },
  { id: "central", label: "Central" },
  { id: "southern", label: "South" },
];

function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatDayChip(day: string, today: string): string {
  if (day === today) return "Today";
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(ms)) return day;
  return new Date(ms).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  });
}

function pointAt(
  hour: number,
  observed: number | null,
  std: number | null,
  source: MeanPoint["source"] = "observed",
): MeanPoint {
  return { x: hour, y: observed, std, observed, source };
}

function hourReading(values: (number | null)[], pick: "last" | "peak"): { hour: number; value: number } | null {
  let best: { hour: number; value: number } | null = null;
  values.forEach((value, hour) => {
    if (value == null || !Number.isFinite(value)) return;
    if (pick === "last") {
      best = { hour, value };
      return;
    }
    if (!best || value > best.value) best = { hour, value };
  });
  return best;
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00 UT`;
}

function globalRowsFromPayload(payload: {
  available?: boolean;
  epoch?: string | null;
  stations?: { station: string; points?: { time: string; vtec_tecu: number }[]; latest_vtec?: number | null }[];
  latest?: { station: string; vtec_tecu: number }[];
} | null): LiveStationVtecSeries[] {
  if (!payload?.available) return [];
  const epoch = payload.epoch || new Date().toISOString();
  const byStation = new Map<string, LiveStationVtecSeries>();
  for (const row of payload.stations ?? []) {
    // Global-map values have no receiver observation count.
    const points = (row.points ?? []).filter((point) => Number.isFinite(point.vtec_tecu) && point.vtec_tecu > 0)
      .map(point => ({ ...point, obs_count: 0 }));
    if (!points.length) continue;
    byStation.set(row.station, {
      station: row.station,
      name: row.station,
      points,
      latest_vtec: row.latest_vtec ?? null,
      mean_vtec: null,
    });
  }
  for (const row of payload.latest ?? []) {
    if (!Number.isFinite(row.vtec_tecu) || row.vtec_tecu <= 0) continue;
    const sample = { time: epoch, vtec_tecu: row.vtec_tecu, obs_count: 0 };
    const existing = byStation.get(row.station);
    if (!existing) {
      byStation.set(row.station, {
        station: row.station,
        name: row.station,
        points: [sample],
        latest_vtec: row.vtec_tecu,
        mean_vtec: null,
      });
      continue;
    }
    if (!existing.points.some((point) => point.time === epoch)) {
      existing.points = [...existing.points, sample];
    }
    existing.latest_vtec = row.vtec_tecu;
  }
  return [...byStation.values()];
}

const errorBars: Plugin<"line"> = {
  id: "zimbabweLatStd",
  afterDatasetsDraw(chart: Chart) {
    const yScale = chart.scales.y;
    if (!yScale) return;
    const { ctx } = chart;
    chart.data.datasets.forEach((dataset, datasetIndex) => {
      const meta = chart.getDatasetMeta(datasetIndex);
      if (meta.hidden) return;
      const color = typeof dataset.borderColor === "string" ? dataset.borderColor : "#ffffff";
      meta.data.forEach((element, index) => {
        const point = dataset.data[index] as MeanPoint | undefined;
        if (!point || point.y == null || point.std == null || point.std <= 0) return;
        const x = element.x;
        const top = yScale.getPixelForValue(point.y + point.std);
        const bottom = yScale.getPixelForValue(point.y - point.std);
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x, bottom);
        ctx.moveTo(x - 4, top);
        ctx.lineTo(x + 4, top);
        ctx.moveTo(x - 4, bottom);
        ctx.lineTo(x + 4, bottom);
        ctx.stroke();
        ctx.restore();
      });
    });
  },
};

function bandDatasets(
  stats: LatBandDiurnalStats,
  globalStats: LatBandDiurnalStats | null,
  region: RegionChoice,
) {
  const bands = region == null
    ? []
    : region === "all"
      ? BANDS
      : BANDS.filter((band) => band.id === region);
  const datasets: {
    label: string;
    data: MeanPoint[];
    borderColor: string;
    backgroundColor: string;
    borderWidth: number;
    borderDash?: number[];
    hidden?: boolean;
    pointRadius: number;
    pointHoverRadius: number;
    tension: number;
    spanGaps: boolean;
  }[] = [];

  for (const band of bands) {
    const observed = stats[band.id];
    datasets.push({
      label: region === "all" ? band.label : "Observed",
      data: stats.hours.map((hour, index) => pointAt(hour, observed[index], stats.std[band.id][index])),
      borderColor: band.color,
      backgroundColor: band.color,
      borderWidth: 2,
      pointRadius: 3,
      pointHoverRadius: 5,
      tension: 0.25,
      spanGaps: false,
    });
    const globalValues = globalStats?.[band.id];
    if (!globalValues?.some((value) => value != null)) continue;
    datasets.push({
      label: region === "all" ? `${band.label.replace(" Zimbabwe", "")} global` : "Global TEC",
      hidden: true,
      data: stats.hours.map((hour, index) => pointAt(hour, globalValues[index] ?? null, null, "global")),
      borderColor: band.color,
      backgroundColor: "transparent",
      borderWidth: 2,
      borderDash: [6, 4],
      pointRadius: 2,
      pointHoverRadius: 5,
      tension: 0.25,
      spanGaps: false,
    });
  }
  return datasets;
}

function seriesHasSamples(rows: LiveStationVtecSeries[]): boolean {
  return rows.some((row) => (row.points?.length ?? 0) > 0);
}

/** Seven days first, then a shorter window. One refused read must not leave the chart blank. */
async function loadRegionalDailyRows(
  isCancelled: () => boolean,
  refresh = false,
): Promise<LiveStationVtecSeries[] | null> {
  const windows: Array<[number, number, number]> = refresh ? [[24, 30, 40_000]] : [
    [168, 30, 45_000],
    [168, 30, 45_000],
    [48, 60, 40_000],
  ];
  let lastRows: LiveStationVtecSeries[] = [];
  for (const [hours, step, timeoutMs] of windows) {
    if (isCancelled()) return null;
    try {
      const payload = await getLiveVtecByStation(hours, step, timeoutMs);
      if (Array.isArray(payload)) {
        lastRows = payload;
        if (seriesHasSamples(payload)) return payload;
      }
    } catch {
      // A busy 7-day read is retried, then a 2-day read still draws today's curve.
    }
    if (isCancelled()) return null;
    await new Promise((resolve) => window.setTimeout(resolve, 800));
  }
  return lastRows;
}

export default function ZimbabweMeanDiurnalTec({
  embedded = false,
  analysisDomain,
  analysisDay,
  analysisRows,
  onPlotAreaChange,
}: {
  /** Hide the outer title when the parent panel already names the chart. */
  embedded?: boolean;
  analysisDomain?: { min: number; max: number };
  analysisDay?: string;
  analysisRows?: LiveStationVtecSeries[] | null;
  onPlotAreaChange?: PlotAreaReporter;
} = {}) {
  const calendar=useContext(ChartDateRangeContext);
  const [localRows, setRows] = useState<LiveStationVtecSeries[] | null>(null);
  const usesAnalysisRows = analysisRows !== undefined;
  const rows = usesAnalysisRows ? analysisRows : localRows;
  const [globalRows, setGlobalRows] = useState<LiveStationVtecSeries[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [dayChoice, setDayChoice] = useState<string>(analysisDomain ? "all" : "latest");
  const chooseDay = (day: string) => {
    setDayChoice(day);
    if (calendar && !analysisDomain) calendar.setDay(day === "all" || day === "latest" ? "" : day);
  };
  const [region, setRegion] = useState<RegionChoice>(analysisDomain ? "all" : null);
  const [explainOpen, setExplainOpen] = useState(false);
  const explainRef = useRef<HTMLElement | null>(null);
  const [driverSolar, setDriverSolar] = useState<SolarActivityFull | null>(null);
  const [driverHelio, setDriverHelio] = useState<HeliosphericMonitorResponse | null>(() => peekHeliosphericMonitor());

  useEffect(() => {
    let cancelled = false;
    getSolarActivity()
      .then((payload) => {
        if (!cancelled) setDriverSolar(payload);
      })
      .catch(() => {
        /* Optional cross-graph context. */
      });
    getHeliosphericMonitor(false, true)
      .then((payload) => {
        if (!cancelled) setDriverHelio(payload);
      })
      .catch(() => {
        /* Keep peeked cache if present. */
      });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    if (!usesAnalysisRows) {
      setRefreshing(true);
      loadRegionalDailyRows(() => cancelled, refresh > 0)
        .then((payload) => {
          if (cancelled || payload == null) return;
          if (!seriesHasSamples(payload)) { setFailed(true); return; }
          setRows(current => {
            if (!current || refresh === 0) return payload;
            const merged = new Map(current.map(row => [row.station, row]));
            const cutoff = Date.now() - 8 * 86400000;
            for (const row of payload) {
              const previous = merged.get(row.station);
              const points = new Map((previous?.points ?? []).map(point => [point.time, point]));
              for (const point of row.points) points.set(point.time, point);
              merged.set(row.station, { ...row, points: [...points.values()]
                .filter(point => Date.parse(point.time) >= cutoff)
                .sort((a, b) => a.time.localeCompare(b.time)) });
            }
            return [...merged.values()];
          });
          setFailed(false);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        })
        .finally(() => { if (!cancelled) setRefreshing(false); });
    } else {
      setRefreshing(false);
    }
    const applyGlobal = (payload: Parameters<typeof globalRowsFromPayload>[0]) => {
      const incoming = globalRowsFromPayload(payload);
      if (!incoming.length) return;
      setGlobalRows((current) => {
        const map = new Map<string, LiveStationVtecSeries>();
        for (const row of current ?? []) {
          map.set(row.station, { ...row, points: [...row.points] });
        }
        for (const row of incoming) {
          const existing = map.get(row.station);
          if (!existing) {
            map.set(row.station, row);
            continue;
          }
          const seen = new Set(existing.points.map((point) => point.time));
          existing.points = [
            ...existing.points,
            ...row.points.filter((point) => !seen.has(point.time)),
          ];
          if (row.latest_vtec != null) existing.latest_vtec = row.latest_vtec;
        }
        return [...map.values()];
      });
    };
    getGlobalVtecByStation(2, true)
      .then((payload) => {
        if (!cancelled) applyGlobal(payload);
      })
      .catch(() => null);
    // Match the multi-day observation view, including the oldest day's midnight.
    // Refresh only the recent tail after the initial history has loaded.
    getGlobalVtecByStation(refresh > 0 ? 24 : 192)
      .then((payload) => {
        if (cancelled) return;
        applyGlobal(payload);
        setGlobalRows((current) => current ?? []);
      })
      .catch(() => {
        if (!cancelled) setGlobalRows((current) => current ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [refresh, usesAnalysisRows]);

  useEffect(() => {
    if (refreshing) return;
    const timer = window.setTimeout(() => setRefresh(value => value + 1), 90_000);
    return () => window.clearTimeout(timer);
  }, [refreshing, refresh]);

  const rowsForView = useMemo(() => {
    if (!rows || !analysisDomain) return rows;
    return rows.map(row => ({
      ...row,
      points: row.points.filter(point => {
        const time = Date.parse(point.time);
        return Number.isFinite(time) && time >= analysisDomain.min && time < analysisDomain.max;
      }),
    })).filter(row => row.points.length > 0);
  }, [rows, analysisDomain]);
  const globalRowsForView = useMemo(() => {
    if (!globalRows || !analysisDomain) return globalRows;
    return globalRows.map(row => ({
      ...row,
      points: row.points.filter(point => {
        const time = Date.parse(point.time);
        return Number.isFinite(time) && time >= analysisDomain.min && time < analysisDomain.max;
      }),
    })).filter(row => row.points.length > 0);
  }, [globalRows, analysisDomain]);
  const latestObservation = useMemo(() => {
    let latest = 0;
    for (const row of rowsForView ?? []) for (const point of row.points) {
      const stamp = Date.parse(point.time);
      if (point.vtec_tecu != null && Number.isFinite(point.vtec_tecu) && Number.isFinite(stamp)) latest = Math.max(latest, stamp);
    }
    return latest ? new Date(latest).toISOString().slice(0, 16).replace("T", " ") + " UTC" : null;
  }, [rowsForView]);

  const days = useMemo(() => (rowsForView ? utcDaysInStationSeries(rowsForView) : []), [rowsForView]);
  const today = utcToday();
  const analysisStartDay = analysisDomain ? new Date(analysisDomain.min).toISOString().slice(0, 10) : "";
  const analysisEndDay = analysisDomain ? new Date(analysisDomain.max - 1).toISOString().slice(0, 10) : "";
  const visibleDays = analysisDomain
    ? days.filter(day => day >= analysisStartDay && day <= analysisEndDay)
    : days;
  const analysisDayInRange = analysisDay != null && analysisDay >= analysisStartDay && analysisDay <= analysisEndDay;
  const selectedDay = analysisDomain
    ? dayChoice === "all"
      ? null
      : dayChoice !== "latest" && dayChoice >= analysisStartDay && dayChoice <= analysisEndDay
      ? dayChoice
      : analysisDayInRange ? analysisDay : visibleDays[visibleDays.length - 1] ?? null
    : calendar
      ? calendar.day || (dayChoice === "all" ? null : days[days.length - 1] ?? null)
      : dayChoice === "all" ? null : dayChoice === "latest" ? days[days.length - 1] ?? null : dayChoice;
  const dayIndex = selectedDay ? visibleDays.indexOf(selectedDay) : -1;

  const stats = useMemo(
    () => (rowsForView ? latBandDiurnalMeanStd(rowsForView, undefined, selectedDay) : null),
    [rowsForView, selectedDay],
  );
  const globalStats = useMemo(
    () => (globalRowsForView && globalRowsForView.length ? latBandDiurnalMeanStd(globalRowsForView, undefined, selectedDay) : null),
    [globalRowsForView, selectedDay],
  );

  const visibleBands = region == null
    ? []
    : region === "all"
      ? BANDS
      : BANDS.filter((band) => band.id === region);
  const datasets = useMemo(
    () => (stats ? bandDatasets(stats, globalStats, region) : []),
    [stats, globalStats, region],
  );
  const plottedDatasets = useMemo(() => {
    if (!analysisDomain) return datasets;
    const selectedRows = selectedDay
      ? (rowsForView ?? []).map(row => ({
          ...row,
          points: row.points.filter(point => Number.isFinite(Date.parse(point.time))
            && new Date(point.time).toISOString().slice(0, 10) === selectedDay),
        }))
      : rowsForView ?? [];
    const selectedGlobalRows = selectedDay
      ? (globalRowsForView ?? []).map(row => ({
          ...row,
          points: row.points.filter(point => Number.isFinite(Date.parse(point.time))
            && new Date(point.time).toISOString().slice(0, 10) === selectedDay),
        }))
      : globalRowsForView ?? [];
    const observed = latBandDiurnalTimeline(selectedRows, analysisDomain.min, analysisDomain.max);
    const global = latBandDiurnalTimeline(selectedGlobalRows, analysisDomain.min, analysisDomain.max);
    const bands = region == null
      ? []
      : region === "all"
        ? BANDS
        : BANDS.filter(band => band.id === region);
    return bands.flatMap(band => {
      const observedDataset = {
        label: region === "all" ? band.label : "Observed",
        data: observed.map(point => ({
          x: point.time,
          y: point.values[band.id],
          std: point.std[band.id],
          observed: point.values[band.id],
          source: "observed" as const,
        })),
        borderColor: band.color,
        backgroundColor: band.color,
        borderWidth: 2,
        pointRadius: 3,
        pointHoverRadius: 5,
        tension: 0.25,
        spanGaps: false,
      };
      const globalDataset = global.some(point => point.values[band.id] != null) ? [{
        label: region === "all" ? `${band.label.replace(" Zimbabwe", "")} global` : "Global TEC",
        hidden: true,
        data: global.map(point => ({
          x: point.time,
          y: point.values[band.id],
          std: null,
          observed: point.values[band.id],
          source: "global" as const,
        })),
        borderColor: band.color,
        backgroundColor: "transparent",
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 2,
        pointHoverRadius: 5,
        tension: 0.25,
        spanGaps: false,
      }] : [];
      return [observedDataset, ...globalDataset];
    });
  }, [analysisDomain, datasets, selectedDay, rowsForView, globalRowsForView, region]);
  const analysisAxis = analysisDomain ? utcTimeAxisProps(analysisDomain, { majorHours: 6 }) : null;

  const yMax = useMemo(() => {
    let high = 8;
    for (const dataset of plottedDatasets) {
      for (const point of dataset.data) {
        if (point.y != null) high = Math.max(high, point.y + (point.std ?? 0));
      }
    }
    return Math.ceil(high + 1);
  }, [plottedDatasets]);

  const period = selectedDay
    ? `${selectedDay} UTC`
    : stats?.period
      ? `${stats.period[0]} to ${stats.period[1]} UTC`
      : "the measured window";
  const regionTitle = region == null
    ? "no region selected"
    : region === "all"
      ? "northern, central and southern Zimbabwe"
      : BANDS.find((band) => band.id === region)?.label ?? "Zimbabwe";
  const regionNote = region == null
    ? "Select All regions or one region to plot measured TEC."
    : region === "all"
      ? "Blue is northern Zimbabwe (latitude north of −18.2°), orange is central (north of −20.2°), and yellow is southern."
      : region === "northern"
        ? "Northern Zimbabwe is latitude north of −18.2°."
        : region === "central"
          ? "Central Zimbabwe is latitude from −20.2° to −18.2°."
          : "Southern Zimbabwe is latitude south of −20.2°.";
  const hasSamples = visibleBands.some((band) => stats?.[band.id].some((value) => value != null));
  const analysis = useMemo(() => {
    if (!stats) return { lead: "", bullets: [] as string[] };
    const coverage = visibleBands
      .map((band) => `${stats.stationCounts[band.id]} ${band.label.replace(" Zimbabwe", "").toLowerCase()}`)
      .join(", ");
    const observedLines = visibleBands.map((band) => {
      const latest = hourReading(stats[band.id], "last");
      const peak = hourReading(stats[band.id], "peak");
      if (!latest || !peak) return `${band.label} has no measured hour in this plot.`;
      const latestStd = stats.std[band.id][latest.hour];
      const spread = latestStd != null ? `, with a standard deviation of ${latestStd.toFixed(1)} TECU` : "";
      return `${band.label} latest is ${latest.value.toFixed(1)} TECU at ${hourLabel(latest.hour)}${spread}. Its highest hour in this plot is ${peak.value.toFixed(1)} TECU at ${hourLabel(peak.hour)}.`;
    });
    const globalLines = visibleBands.map((band) => {
      const observed = hourReading(stats[band.id], "last");
      const globalLatest = globalStats ? hourReading(globalStats[band.id], "last") : null;
      if (!observed) return null;
      if (globalRows == null) return `${band.label}: the DLR global line is still loading.`;
      if (!globalLatest) {
        return `${band.label}: the dashed global line is omitted. The DLR log on this chart covers the last 24 hours, and this day has no map sample for the region.`;
      }
      const sameHour = globalStats?.[band.id][observed.hour];
      if (sameHour == null) {
        const gap = globalLatest.value - observed.value;
        const direction = gap >= 0 ? "above" : "below";
        return `${band.label}: the DLR map at ${hourLabel(globalLatest.hour)} is ${globalLatest.value.toFixed(1)} TECU. The observed mean at ${hourLabel(observed.hour)} is ${observed.value.toFixed(1)} TECU, so the map is ${Math.abs(gap).toFixed(1)} TECU ${direction} that local hour. Those are neighbouring hours, not the same bin. The map is a smooth large-scale product, so that offset is not a storm rating.`;
      }
      const gap = sameHour - observed.value;
      const direction = gap >= 0 ? "above" : "below";
      return `${band.label}: at ${hourLabel(observed.hour)} the DLR map is ${sameHour.toFixed(1)} TECU, ${Math.abs(gap).toFixed(1)} TECU ${direction} the observed mean of ${observed.value.toFixed(1)} TECU. The map is a smooth large-scale product, so that offset is not a storm rating.`;
    }).filter((line): line is string => line != null);
    const tecPeaks = visibleBands
      .map((band) => hourReading(stats[band.id], "peak")?.value ?? null)
      .filter((value): value is number => value != null && Number.isFinite(value));
    const tecLatests = visibleBands
      .map((band) => hourReading(stats[band.id], "last")?.value ?? null)
      .filter((value): value is number => value != null && Number.isFinite(value));
    const kpVals = (driverHelio?.kp.observed ?? []).filter((v): v is number => v != null && Number.isFinite(v));
    const dstVals = (driverHelio?.dst?.dst ?? []).filter((v): v is number => v != null && Number.isFinite(v));
    const bzVals = (driverHelio?.imf.bz ?? []).filter((v): v is number => v != null && Number.isFinite(v));
    const flares = (driverSolar?.xray_timeline ?? [])
      .map((point) => {
        const time = Date.parse(point.t);
        const flux = point.long;
        return Number.isFinite(time) && flux != null && Number.isFinite(flux) && flux >= 1e-5
          ? { time, flux }
          : null;
      })
      .filter((row): row is { time: number; flux: number } => row != null)
      .slice(-6);
    const insights = crossRelateVtecToOtherGraphs({
      tecPeak: tecPeaks.length ? Math.max(...tecPeaks) : null,
      tecLatest: tecLatests.length ? tecLatests[tecLatests.length - 1]! : null,
      tecPeakTecu: tecPeaks.length ? Math.max(...tecPeaks) : null,
      flares,
      peakKp: kpVals.length ? Math.max(...kpVals) : null,
      troughDst: dstVals.length ? Math.min(...dstVals) : null,
      bzMinNtt: bzVals.length ? Math.min(...bzVals) : null,
      f107LatestSfu: null,
    });
    return {
      lead: `This graph means the mean GOPI code TEC at each Universal Time hour for ${regionTitle}. ${regionNote} The solid line is that observed mean. The bars are the standard deviation of the measured samples in that hour. The dashed line, when it is drawn, is the DLR global TEC map sampled at the same stations and averaged in the same hour. Surveyor General sites are left out. Its importance is the diurnal shape: the rise through the morning is the ordinary solar-EUV curve. Cross-read GOES M/X and Live Metric Kp/Dst/Bz before a geomagnetic sentence. Period: ${period}.`,
      insights,
      bullets: [
        `${coverage} stations contribute to this plot.`,
        ...observedLines,
        ...globalLines,
      ],
    };
  }, [globalRows, globalStats, period, regionNote, regionTitle, stats, visibleBands, driverHelio, driverSolar]);

  useAutoOpenOnView(explainRef, explainOpen, setExplainOpen, {
    enabled: Boolean(rows && plottedDatasets.length),
  });

  return (
    <section ref={explainRef} className="station-vtec-plots" aria-label="Mean daily TEC by Zimbabwe region">
      {!embedded && (
        <div className="station-vtec-plots-header">
          <div>
            <h2 className="metric-label" style={{ marginBottom: 4, whiteSpace: "normal", overflow: "visible" }}>
              Mean daily TEC — {regionTitle}
            </h2>
            <p className="sw-supporting-text" style={{ margin: 0 }}>
              Mean GOPI code TEC at each Universal Time hour. {regionNote} The solid line is the
              observed mean. The bars are the standard deviation of the measured samples in that
              hour. The dashed line is DLR global TEC at the same stations. Surveyor General sites
              are not included. Period: {period}.
            </p>
          </div>
        </div>
      )}
      {embedded && (
        <p className="sw-supporting-text" style={{ margin: "0 0 0.55rem" }}>
          Mean GOPI code TEC at each Universal Time hour. {regionNote} Solid = observed mean;
          bars = standard deviation; dashed = DLR global TEC. Surveyor General sites excluded.
          Period: {period}.
        </p>
      )}
      <div className="sw-supporting-text" role="status" style={{ marginBottom: "0.75rem" }}>
        Latest measured sample: {latestObservation ?? "not yet available"}. {usesAnalysisRows ? "Updates as Analysis loads archive days." : "Auto-refresh every 90 seconds."} Curves show hourly means.
        {!usesAnalysisRows && <button type="button" className="btn btn-secondary" disabled={refreshing} onClick={() => setRefresh(value => value + 1)} style={{ marginLeft: "0.5rem" }}>
          {refreshing ? "Refreshing..." : "Refresh TEC"}
        </button>}
        {!usesAnalysisRows && failed && " Refresh could not retrieve new measurements; retained observations are shown."}
      </div>
      {(days.length > 0 || analysisDomain != null) && (
        <div className="station-vtec-plots-controls">
          {!analysisDomain && <ChartDateRange />}
          <div className="station-vtec-day-filters" role="group" aria-label="UTC day">
            {(!calendar || analysisDomain) && <label className="regional-tec-date-picker">
              Day (UTC)
              <input
                type="date"
                aria-label="Select TEC observation day in UTC"
                value={selectedDay ?? (analysisDomain ? analysisDay : null) ?? ""}
                min={analysisDomain ? analysisStartDay : days[0]}
                max={analysisDomain ? analysisEndDay : days[days.length - 1]}
                onChange={(event) => {
                  const day = event.currentTarget.value;
                  const minDay = analysisDomain ? analysisStartDay : days[0];
                  const maxDay = analysisDomain ? analysisEndDay : days[days.length - 1];
                  if (day && day >= minDay && day <= maxDay) chooseDay(day);
                }}
              />
            </label>}
            <button
              type="button"
              className={selectedDay == null ? "active" : ""}
              onClick={() => chooseDay("all")}
            >
              All days
            </button>
            <button
              type="button"
              disabled={dayIndex <= 0}
              onClick={() => {
                if (dayIndex > 0) chooseDay(visibleDays[dayIndex - 1]);
              }}
            >
              Previous day
            </button>
            {visibleDays.map((day) => (
              <button
                key={day}
                type="button"
                className={selectedDay === day ? "active" : ""}
                title={`${day} UTC`}
                onClick={() => chooseDay(day)}
              >
                {formatDayChip(day, today)}
              </button>
            ))}
            <button
              type="button"
              disabled={dayIndex < 0 || dayIndex >= visibleDays.length - 1}
              onClick={() => {
                if (dayIndex >= 0 && dayIndex < visibleDays.length - 1) chooseDay(visibleDays[dayIndex + 1]);
              }}
            >
              Next day
            </button>
          </div>
          <div className="station-vtec-hour-filters" role="group" aria-label="Zimbabwe region">
            {REGION_CHOICES.map((choice) => (
              <button
                key={choice.id}
                type="button"
                className={region === choice.id ? "active" : ""}
                aria-pressed={region === choice.id}
                onClick={() => setRegion(current => !analysisDomain && current === choice.id ? null : choice.id)}
              >
                {choice.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {!usesAnalysisRows && failed && (
        <p className="station-vtec-plots-sub">The regional daily TEC graph could not be loaded.</p>
      )}
      {(usesAnalysisRows || !failed) && rows == null && (
        <p className="station-vtec-plots-sub">Loading measured TEC for the regional daily mean.</p>
      )}
      {(usesAnalysisRows || !failed) && stats && !hasSamples && (
        <p className="station-vtec-plots-sub">
          {region == null
            ? "Select All regions or one region to display the TEC graph."
            : `No measured GOPI for ${region === "all" ? "these regions" : regionTitle} on ${period}.`}
        </p>
      )}
      {stats && hasSamples && (
        <>
          <p className="station-vtec-plots-sub">
            {visibleBands
              .map((band) => `${stats.stationCounts[band.id]} ${band.label.replace(" Zimbabwe", "").toLowerCase()}`)
              .join(" · ")}{" "}
            stations
          </p>
          <div className="sw-chart-shell" style={{ height: 380 }}>
            <Line
              data={{ datasets: plottedDatasets }}
              plugins={onPlotAreaChange ? [errorBars, reportPlotAreaPlugin<"line">(onPlotAreaChange)] : [errorBars]}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                color: "#ffffff",
                animation: false,
                interaction: { mode: "nearest", intersect: false },
                plugins: {
                  legend: {
                    labels: { color: "#ffffff", boxWidth: 12, font: { size: 11 } },
                  },
                  tooltip: {
                    callbacks: {
                      title: (items) => {
                        const x = Number(items[0]?.parsed.x);
                        if (!Number.isFinite(x)) return "";
                        const hour = analysisDomain ? new Date(x).getUTCHours() : x;
                        if (!Number.isInteger(hour)) return "";
                        const clock = `${String(hour).padStart(2, "0")}:00–${String(hour + 1).padStart(2, "0")}:00 UT`;
                        return selectedDay ? `${selectedDay} ${clock}` : clock;
                      },
                      label: (item) => {
                        const point = item.raw as MeanPoint;
                        const lines = [`${item.dataset.label}`];
                        if (point.source === "global") {
                          lines.push(
                            point.observed == null ? "Global TEC: —" : `Global TEC: ${point.observed.toFixed(1)} TECU`,
                          );
                          return lines;
                        }
                        lines.push(
                          point.observed == null ? "Observed: —" : `Observed: ${point.observed.toFixed(1)} TECU`,
                        );
                        if (point.std != null) {
                          lines.push(`Standard deviation: ${point.std.toFixed(1)} TECU`);
                        }
                        return lines;
                      },
                    },
                  },
                },
                scales: {
                  x: {
                    type: "linear",
                    min: analysisDomain?.min ?? 0,
                    max: analysisDomain?.max ?? 23,
                    title: { display: true, text: analysisDomain ? "UTC" : "UT", color: "#ffffff", font: { weight: "bold" } },
                    ticks: analysisAxis ? {
                      color: "#ffffff",
                      stepSize: analysisAxis.xMajorStepMs ?? 6 * ONE_H_MS,
                      maxRotation: 0,
                      callback: (value) => analysisAxis.formatXTick?.(Number(value)) ?? "",
                    } : {
                      color: "#ffffff",
                      stepSize: 1,
                      autoSkip: false,
                      maxRotation: 0,
                      callback: (value) => {
                        const hour = Number(value);
                        return Number.isInteger(hour) ? String(hour) : "";
                      },
                    },
                    grid: { color: "#1e3a5f" },
                  },
                  y: {
                    afterFit: analysisDomain ? (axis) => { axis.width = 80; } : undefined,
                    min: 0,
                    max: yMax,
                    title: { display: true, text: "TEC (TECU)", color: "#ffffff", font: { weight: "bold" } },
                    ticks: { color: "#ffffff" },
                    grid: { color: "#1e3a5f" },
                  },
                },
              }}
            />
          </div>
          <button
            type="button"
            onClick={() => setExplainOpen((open) => !open)}
            aria-expanded={explainOpen}
            style={{
              marginTop: "0.55rem",
              background: "transparent",
              border: 0,
              padding: 0,
              color: "var(--accent)",
              fontSize: "0.72rem",
              fontWeight: 700,
              cursor: "pointer",
              textAlign: "left",
            }}
          >
            {explainOpen ? "Hide explanation" : "What does this graph mean?"}
          </button>
          {explainOpen && (
            <ChartAnalysisBox
              block={analysis}
              title="What does this graph mean?"
              afterLeadTitle="Scientific explanation"
            />
          )}
        </>
      )}
    </section>
  );
}
