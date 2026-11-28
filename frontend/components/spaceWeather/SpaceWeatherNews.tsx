"use client";

import { useEffect, useState } from "react";
import { getHeliosphericMonitor, getSolarBrief, getTimelines } from "@/lib/api";
import { parseTimelineEpoch } from "@/lib/chartTimeAxis";
import { readFlarePeak } from "@/lib/flareEruption";
import { formatKpDisplay, noaaGScaleFromKp } from "@/lib/spaceWeatherMetrics";
import type { SolarActivityFull } from "@/lib/types";
import { startVisiblePolling } from "@/lib/visiblePolling";
import ScientificSpaceWeatherUpdates from "./ScientificSpaceWeatherUpdates";

const HOUR = 3_600_000;
const FORECAST = "https://www.swpc.noaa.gov/products/3-day-forecast";
const AURORA = "https://www.swpc.noaa.gov/products/aurora-30-minute-forecast";
const utc = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");
const number = (value: number) => value !== 0 && (Math.abs(value) < 0.01 || Math.abs(value) >= 100_000)
  ? value.toExponential(2)
  : value.toLocaleString("en", { maximumFractionDigits: 2 });
const probability = (value: number | null) => value == null ? "Unavailable" : `${value}%`;

type Series = { times: string[]; epoch_ms?: (number | null)[] };

function hourReading(series: Series | undefined, values: (number | null)[] | undefined, end: number) {
  const samples = values?.flatMap((value, index) => {
    const time = series?.epoch_ms?.[index] ?? (series?.times[index] ? parseTimelineEpoch(series.times[index]) : null);
    return value != null && Number.isFinite(value) && time != null && time > end - HOUR && time <= end
      ? [{ time, value }]
      : [];
  }).sort((a, b) => a.time - b.time) ?? [];
  if (!samples.length) return null;
  return {
    latest: samples[samples.length - 1],
    first: samples[0],
    min: Math.min(...samples.map(({ value }) => value)),
    max: Math.max(...samples.map(({ value }) => value)),
  };
}

export default function SpaceWeatherNews({ solar }: { solar: SolarActivityFull | null }) {
  const [now, setNow] = useState(0);
  const [monitor, setMonitor] = useState<Awaited<ReturnType<typeof getHeliosphericMonitor>> | null>(null);
  const [brief, setBrief] = useState<Awaited<ReturnType<typeof getSolarBrief>> | null>(null);
  const [timelines, setTimelines] = useState<Awaited<ReturnType<typeof getTimelines>> | null>(null);
  const [loadingOutlook, setLoadingOutlook] = useState(true);

  useEffect(() => {
    let active = true;
    const clock = window.setInterval(() => setNow(Date.now()), 30_000);
    const stop = startVisiblePolling(async () => {
      setNow(Date.now());
      await Promise.allSettled([
        getHeliosphericMonitor().then(data => { if (active) setMonitor(data); }),
        getSolarBrief().then(data => { if (active) setBrief(data); })
          .finally(() => { if (active) setLoadingOutlook(false); }),
        getTimelines(168).then(data => { if (active) setTimelines(data); }),
      ]);
    }, 5 * 60_000);
    return () => { active = false; stop(); window.clearInterval(clock); };
  }, []);

  const wind = monitor?.solar_wind;
  const imf = monitor?.imf;
  const protons = monitor?.protons;
  const xray = monitor?.xray;
  const kp = monitor?.kp;
  const readings = [
    { label: "Solar wind speed", unit: "km/s", reading: hourReading(wind, wind?.speed, now) },
    { label: "Proton density", unit: "cm⁻³", reading: hourReading(wind, wind?.density, now) },
    { label: "Proton temperature", unit: "K", reading: hourReading(wind, wind?.temperature, now) },
    { label: "Dynamic pressure", unit: "nPa", reading: hourReading(wind, wind?.pressure, now) },
    { label: "IMF Bt", unit: "nT", reading: hourReading(imf, imf?.bt, now) },
    { label: "IMF By", unit: "nT", reading: hourReading(imf, imf?.by, now) },
    { label: "IMF Bz", unit: "nT", reading: hourReading(imf, imf?.bz, now) },
    { label: "GOES X-ray flux (0.1–0.8 nm)", unit: "W/m²", reading: hourReading(xray, xray?.flux, now) },
    ...Object.entries(protons?.series ?? {}).map(([channel, values]) => ({
      label: `GOES protons ${channel}`, unit: "pfu", reading: hourReading(protons, values, now),
    })),
    { label: "Observed Kp (3-hour index)", unit: "", reading: hourReading(kp, kp?.observed, now) },
    { label: "Kyoto Dst", unit: "nT", reading: hourReading(monitor?.dst, monitor?.dst?.dst, now) },
    ...([["Zimbabwe mean VTEC", "TECU", timelines?.mean_vtec], ["Zimbabwe scintillation S4", "", timelines?.s4]] as const)
      .map(([label, unit, points]) => ({
        label, unit, reading: hourReading({ times: points?.map(point => point.t) ?? [] }, points?.map(point => point.v), now),
      })),
  ];
  const speed = readings[0].reading;
  const bz = readings[6].reading;
  const flares = (solar?.donki_flares ?? []).flatMap(row => {
    const peak = readFlarePeak(row, true);
    return peak && peak.peakMs > now - HOUR && peak.peakMs <= now ? [peak] : [];
  }).sort((a, b) => b.peakMs - a.peakMs);
  const outlook = brief?.daily_outlook?.filter(day => day.date >= new Date(now).toISOString().slice(0, 10)) ?? [];

  return <div role="tabpanel" aria-label="Space Weather News" style={{ display: "grid", gap: "1rem" }}>
    <section className="card">
      <h2>Space Weather News</h2>
      <h3>Past hour</h3>
      {now > 0 && <p className="sw-supporting-text">{utc(now - HOUR)} to {utc(now)} UTC</p>}
      <p>
        {speed ? `Solar wind speed ranged from ${number(speed.min)} to ${number(speed.max)} km/s and was most recently ${number(speed.latest.value)} km/s.` : "No solar wind speed samples in this hour."}
        {" "}{bz ? `IMF Bz ranged from ${number(bz.min)} to ${number(bz.max)} nT${bz.min < 0 ? ", with southward values during the hour" : ""}.` : "No IMF Bz samples in this hour."}
      </p>
      <p>{flares.length
        ? `Cataloged flare peaks · ${flares.map(flare => `${flare.classText} at ${utc(flare.peakMs)} UTC`).join(" · ")}`
        : "No cataloged flare peaks available for this hour."}</p>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", textAlign: "left", borderSpacing: ".75rem .4rem" }}>
          <thead><tr><th scope="col">Parameter</th><th scope="col">Latest in hour</th><th scope="col">Range</th><th scope="col">Change</th></tr></thead>
          <tbody>{readings.map(({ label, unit, reading }) => <tr key={label}>
            <th scope="row">{label}</th>
            {reading ? <>
              <td>{number(reading.latest.value)} {unit} · {utc(reading.latest.time).slice(11)} UTC</td>
              <td>{number(reading.min)} to {number(reading.max)} {unit}</td>
              <td>{reading.latest.time === reading.first.time ? "—" : `${reading.latest.value > reading.first.value ? "+" : ""}${number(reading.latest.value - reading.first.value)} ${unit}`}</td>
            </> : <td colSpan={3}>No samples in this hour</td>}
          </tr>)}</tbody>
        </table>
      </div>
      <p className="sw-supporting-text">Change compares the first and last available sample in the hour. Sources include NOAA SWPC, Kyoto Dst, NASA DONKI and ZINGSA CORS.</p>
    </section>

    <section className="card">
      <h3>NOAA three-day outlook</h3>
      <div style={{ display: "grid", gap: ".75rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 205px), 1fr))" }}>
        {outlook.map(day => {
          const scale = noaaGScaleFromKp(day.max_kp);
          return <article className="card" key={day.date}>
            <h4><time dateTime={day.date}>{day.date} UTC</time></h4>
            <p style={{ color: scale.color }}><strong>{scale.display}</strong> · maximum Kp {day.max_kp == null ? "unavailable" : formatKpDisplay(day.max_kp)}</p>
            <dl>
              <dt>Dayside radio blackout · R1–R2 / R3+</dt>
              <dd>{probability(day.r1_r2_percent)} / {probability(day.r3_percent)}</dd>
              <dt>Solar radiation storm · S1+</dt>
              <dd>{probability(day.s1_percent)}</dd>
            </dl>
          </article>;
        })}
      </div>
      {!outlook.length && <p role="status">{loadingOutlook ? "Loading the NOAA outlook…" : "No current three-day forecast is available from the feed."}</p>}
      <p><a href={FORECAST}>NOAA forecast bulletin</a> · <a href={AURORA}>NOAA aurora maps and short-term outlook</a></p>
    </section>

    <ScientificSpaceWeatherUpdates solar={solar} />
  </div>;
}
