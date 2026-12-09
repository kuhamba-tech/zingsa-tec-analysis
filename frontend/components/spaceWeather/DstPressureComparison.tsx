"use client";

import { useContext, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ChartDateRangeContext, utcDayBounds } from "@/components/charts/ChartDateRange";
import { loadLineChart } from "@/lib/loadLineChart";
import { clipDomainToSamples, utcTimeAxisProps } from "@/lib/chartTimeAxis";
import type { PlotAreaReporter } from "@/lib/chartPlotArea";
import { nearestReading, OBSERVATION_READOUT_TOLERANCE_MS, type AnalysisPoint } from "@/lib/stormAnalysis";
import { solarWindPressure, windBzComparison } from "@/lib/windBzComparison";
import { DST_RING_SCALE } from "@/lib/spaceWeatherMetrics";
import type { HeliosphericMonitorResponse } from "@/lib/types";
import type { SolarBriefResponse } from "@/lib/api";

const LineChart = dynamic(() => loadLineChart().then(module => module.default), { ssr: false });
const DST_GUIDES = DST_RING_SCALE.flatMap(band => "boundary" in band ? [{
  value: band.boundary,
  label: `${band.label} (−${Math.abs(band.boundary)} nT)`,
  color: band.color,
}] : []);

export default function DstPressureComparison({
  data,
  brief = null,
  analysisDomain,
  selectedTime,
  onPlotAreaChange,
  onPickTime,
}: {
  data: HeliosphericMonitorResponse;
  brief?: SolarBriefResponse | null;
  analysisDomain?: { min: number; max: number };
  selectedTime?: number;
  onPlotAreaChange?: PlotAreaReporter;
  onPickTime?: (time: number) => void;
}) {
  const calendar = useContext(ChartDateRangeContext);
  const [hours, setHours] = useState(48);
  const requestedDomain = useMemo(() => {
    if (analysisDomain) return analysisDomain;
    if (calendar?.day) return utcDayBounds(calendar.day);
    const end = Date.now();
    return { min: end - hours * 3600_000, max: end };
  }, [analysisDomain, calendar?.day, hours]);
  const sampleEpochs = useMemo(() => {
    const parse = (times: string[] | undefined) =>
      (times ?? []).map((time) => Date.parse(time)).filter((ms) => Number.isFinite(ms));
    return [parse(data.solar_wind.times), parse(data.dst?.times)];
  }, [data.solar_wind.times, data.dst?.times]);
  const domain = useMemo(
    () => clipDomainToSamples(requestedDomain, sampleEpochs) ?? requestedDomain,
    [requestedDomain, sampleEpochs],
  );
  const samples = useMemo(() => {
    const storedPressure = data.solar_wind.pressure ?? [];
    const pressure = storedPressure.some(value => value != null)
      ? storedPressure
      : solarWindPressure(data.solar_wind.speed ?? [], data.solar_wind.density ?? []);
    return windBzComparison(
      { times: data.solar_wind.times, values: pressure },
      { times: data.dst?.times ?? [], values: data.dst?.dst ?? [] },
      domain.min,
      domain.max,
      true,
    );
  }, [data, domain.min, domain.max]);
  const selectedReadings = useMemo(() => {
    if (selectedTime == null) return null;
    const read = (values: (number | null)[], tolerance: number) => nearestReading(
      samples.times.map((time, index): AnalysisPoint => ({ time, value: values[index] ?? null })),
      selectedTime,
      tolerance,
    );
    return {
      dst: read(samples.bz, 35 * 60_000),
      pressure: read(samples.speed, OBSERVATION_READOUT_TOLERANCE_MS),
    };
  }, [samples, selectedTime]);
  const markers = useMemo(() => {
    const times = data.xray?.times ?? [];
    const fluxes = data.xray?.flux ?? [];
    return times
      .map((time, index) => ({ time: Date.parse(time), flux: fluxes[index] }))
      .filter((point): point is { time: number; flux: number } => (
        Number.isFinite(point.time)
        && point.flux != null
        && point.flux >= 1e-5
        && point.time >= domain.min
        && point.time < domain.max
      ))
      .reduce<{ time: number; flux: number }[]>((peaks, point) => {
        const previous = peaks[peaks.length - 1];
        if (previous && point.time - previous.time < 6 * 60 * 60 * 1000) {
          if (point.flux > previous.flux) peaks[peaks.length - 1] = point;
        } else {
          peaks.push(point);
        }
        return peaks;
      }, [])
      .map((peak) => {
        const classText = peak.flux >= 1e-4
          ? `X${(peak.flux / 1e-4).toFixed(1)}`
          : `M${(peak.flux / 1e-5).toFixed(1)}`;
        return { x: peak.time, label: classText, color: "#ef4444" };
      });
  }, [data.xray, domain.min, domain.max]);
  const hasWind = samples.speed.some(value => value != null), hasBz = samples.bz.some(value => value != null);

  return <section className="card" aria-label="Dst and solar wind dynamic pressure comparison">
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: ".75rem" }}>
      <strong>Dst index and solar wind dynamic pressure</strong>
      {!analysisDomain && <div role="group" aria-label="Dst and pressure live window">
        {[24, 48, 72, 168, 720].map(value => <button key={value} type="button" className="btn" aria-pressed={hours === value} disabled={Boolean(calendar?.day)} onClick={() => setHours(value)}>{value === 720 ? "30D" : value === 168 ? "7D" : `${value} h`}</button>)}
      </div>}
    </div>
    <p style={{ fontSize: ".78rem" }}>NOAA SWPC Dst on the left axis · proton dynamic pressure on the right axis · UTC observation times</p>
    {selectedReadings && selectedTime != null && <p aria-live="polite" style={{ fontSize: ".8rem", margin: "0 0 .45rem" }}>
      Selected {new Date(selectedTime).toISOString().slice(0, 16).replace("T", " ")} UTC
      {" · "}Dst: {selectedReadings.dst ? `${selectedReadings.dst.value!.toFixed(1)} nT at ${new Date(selectedReadings.dst.time).toISOString().slice(11, 16)} UTC` : "N/A"}
      {" · "}Pressure: {selectedReadings.pressure ? `${selectedReadings.pressure.value!.toFixed(3)} nPa at ${new Date(selectedReadings.pressure.time).toISOString().slice(11, 16)} UTC` : "N/A"}
    </p>}
    <LineChart labels={samples.times.map(time => new Date(time).toISOString())} xValues={samples.times} epochMs={samples.times}
      datasets={[
        { label: "Dst", data: samples.bz, color: "#3b82f6", fill: false, omitMissingPoints: true, spanGaps: 65 * 60_000, tension: 0 },
        { label: "Solar wind pressure", data: samples.speed, color: "#f8fafc", yAxisId: "y2", fill: false, omitMissingPoints: true, spanGaps: 35 * 60_000, tension: 0 },
        { label: "Dst = 0 nT", data: samples.times.map(() => 0), color: "#94a3b8", dashed: true, borderWidth: 1 },
      ]} yLabel="Dst (nT)" secondaryYLabel="Psw (nPa)" height={300} pointRadius={0}
      thresholds={DST_GUIDES} ySuggestedMin={DST_RING_SCALE[4].boundary - 10}
      preserveSamples toggleableLegend verticalMarkers={analysisDomain ? undefined : markers}
      markerReadout={selectedReadings && selectedTime != null ? { x: selectedTime, lines: [
        `${new Date(selectedTime).toISOString().slice(11, 16)} UTC`,
        `Dst: ${selectedReadings.dst ? `${selectedReadings.dst.value!.toFixed(1)} nT at ${new Date(selectedReadings.dst.time).toISOString().slice(11, 16)} UTC` : "N/A"}`,
        `Pressure: ${selectedReadings.pressure ? `${selectedReadings.pressure.value!.toFixed(3)} nPa at ${new Date(selectedReadings.pressure.time).toISOString().slice(11, 16)} UTC` : "N/A"}`,
      ] } : undefined}
      onPlotAreaChange={onPlotAreaChange} onPickTime={onPickTime}
      {...utcTimeAxisProps(domain, { majorHours: 3 })} />
    {(!hasWind || !hasBz) && <p role="status">{!hasWind ? "Solar wind pressure" : ""}{!hasWind && !hasBz ? " and " : ""}{!hasBz ? "Dst" : ""} observations unavailable in this window. Missing data remains empty.</p>}
    <p style={{ fontSize: ".78rem" }}>Source fetched: {data.updated_utc ?? "unavailable"}. {!analysisDomain && markers.length > 0 && "Red lines mark M/X flare peaks from the latest NOAA flare list. "}Proton dynamic pressure (nPa) is calculated from simultaneous valid density and speed samples before archive binning; missing pairs are omitted. An isolated pressure spike is omitted only when an alternate NOAA source and adjacent primary readings disagree. Helium is not included. Dst stays at its measured hourly cadence; gaps longer than 65 minutes are not joined.</p>
  </section>;
}
