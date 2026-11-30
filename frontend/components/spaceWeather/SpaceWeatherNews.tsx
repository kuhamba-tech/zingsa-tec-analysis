"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { getDailyOutlook, getHeliosphericMonitor, getTimelines, type SolarBriefOutlookDay } from "@/lib/api";
import { parseTimelineEpoch, utcTimeAxisProps } from "@/lib/chartTimeAxis";
import { readFlarePeak } from "@/lib/flareEruption";
import { loadLineChart } from "@/lib/loadLineChart";
import { formatKpDisplay, noaaGScaleFromKp } from "@/lib/spaceWeatherMetrics";
import type { SolarActivityFull, SpaceWeatherCurrent } from "@/lib/types";
import { startVisiblePolling } from "@/lib/visiblePolling";
import ScientificSpaceWeatherUpdates from "./ScientificSpaceWeatherUpdates";
import HourlyScienceBulletin from "./HourlyScienceBulletin";
import styles from "./SpaceWeatherNews.module.css";

const HOUR = 3_600_000;
const LineChart = dynamic(() => loadLineChart().then(module => module.default), { ssr: false });
const FORECAST = "https://www.swpc.noaa.gov/products/3-day-forecast";
const AURORA = "https://www.swpc.noaa.gov/products/aurora-30-minute-forecast";
const utc = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");
const number = (value: number) => value !== 0 && (Math.abs(value) < 0.01 || Math.abs(value) >= 100_000)
  ? value.toExponential(2)
  : value.toLocaleString("en", { maximumFractionDigits: 2 });
const probability = (value: number | null) => value == null ? "Unavailable" : `${value}%`;
const dayLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });

function ForecastGraphics({ days, now, loading }: { days: SolarBriefOutlookDay[]; now: number; loading: boolean }) {
  const today = now ? utc(now).slice(0, 10) : "";
  const currentDays = days.filter(day => day.date >= today);
  const displayDays = currentDays.length || !now ? currentDays : Array.from({ length: 3 }, (_, offset) => ({
    date: utc(Date.parse(today) + offset * 24 * HOUR).slice(0, 10),
    max_kp: null, r1_r2_percent: null, r3_percent: null, s1_percent: null,
  }));
  const topics = [
    { id: "geomagnetic", label: "Geomagnetic and aurora outlook", icon: "magnetic" },
    { id: "radio", label: "Dayside radio blackout outlook", icon: "solar" },
    { id: "radiation", label: "Solar radiation storm outlook", icon: "particles" },
  ] as const;

  return <section className={`card ${styles.outlook}`} aria-label="NOAA three-day outlook">
    <header className={styles.header}>
      <h3>NOAA three-day outlook</h3>
      <span>Forecast dates in UTC</span>
    </header>
    {!currentDays.length && <p role="status">{loading ? "Loading the NOAA outlook…" : "Current NOAA forecast values are temporarily unavailable."}</p>}
    {topics.map(topic => <section key={topic.id} className={`${styles.forecastBand} ${styles[topic.id]}`}>
      <h4>{topic.label}</h4>
      <div className={styles.days}>
        {displayDays.map(day => {
          const date = new Date(day.date);
          const scale = noaaGScaleFromKp(day.max_kp);
          const active = topic.id === "geomagnetic" && day.max_kp != null && day.max_kp >= 4;
          return <article className={styles.day} key={day.date}>
            <time dateTime={day.date}>
              <strong>{weekday.format(date)}</strong>
              <span>{dayLabel.format(date)}</span>
            </time>
            {topic.id === "geomagnetic" && <strong className={styles.condition} style={{ color: scale.color }}>{scale.display}</strong>}
            <div className={`${styles.icon} ${styles[topic.icon]} ${active ? styles.activeField : ""}`} aria-hidden="true"><i /><i /><i /></div>
            {topic.id === "geomagnetic" && <>
              <div className={styles.kpValue}><span>Peak Kp</span><strong>{day.max_kp == null ? "—" : formatKpDisplay(day.max_kp)}</strong></div>
              {day.max_kp != null && <span className={styles.scale}>NOAA {scale.code}</span>}
            </>}
            {topic.id === "radio" && <dl>
              <div><dt>R1–R2</dt><dd>{probability(day.r1_r2_percent)}</dd></div>
              <div><dt>R3+</dt><dd>{probability(day.r3_percent)}</dd></div>
            </dl>}
            {topic.id === "radiation" && <dl>
              <div><dt>S1+</dt><dd>{probability(day.s1_percent)}</dd></div>
            </dl>}
          </article>;
        })}
      </div>
      {topic.id === "geomagnetic" && <p><a href={AURORA}>NOAA short-term aurora viewing maps</a></p>}
    </section>)}
    <footer className={styles.source}>
      <a href={FORECAST}>NOAA forecast bulletin</a>
      <span>Imagery · <a href="https://science.nasa.gov/earth/earth-observatory/purple-haze-aurora/">NASA Johnson Space Center</a> · <a href="https://science.nasa.gov/image-article/apod-2022-february-13-earth-at-night/">NASA / Suomi NPP VIIRS</a></span>
    </footer>
  </section>;
}

type Series = { times: string[]; epoch_ms?: (number | null)[] };

function samplesInWindow(series: Series | undefined, values: (number | null)[] | undefined, start: number, end: number) {
  return values?.flatMap((value, index) => {
    const time = series?.epoch_ms?.[index] ?? (series?.times[index] ? parseTimelineEpoch(series.times[index]) : null);
    return value != null && Number.isFinite(value) && time != null && time > start && time <= end
      ? [{ time, value }]
      : [];
  }).sort((a, b) => a.time - b.time) ?? [];
}

function hourReading(series: Series | undefined, values: (number | null)[] | undefined, end: number) {
  const samples = samplesInWindow(series, values, end - HOUR, end);
  if (!samples.length) return null;
  return {
    latest: samples[samples.length - 1],
    first: samples[0],
    min: Math.min(...samples.map(({ value }) => value)),
    max: Math.max(...samples.map(({ value }) => value)),
  };
}

const MINUTE = 60_000;

function southwardInterval(samples: ReturnType<typeof samplesInWindow>) {
  let start: number | undefined;
  let previous = Number.NEGATIVE_INFINITY;
  let latest: { start: number; end: number } | undefined;
  for (const sample of samples) {
    if (sample.value > -5) {
      start = undefined;
    } else {
      if (start == null || sample.time - previous > 10 * MINUTE) start = sample.time;
      if (sample.time - start >= 15 * MINUTE) latest = { start, end: sample.time };
    }
    previous = sample.time;
  }
  return latest;
}

function largestSpeedRise(samples: ReturnType<typeof samplesInWindow>) {
  let event: { time: number; value: number; delta: number; minutes: number } | undefined;
  for (let end = 1; end < samples.length; end++) {
    const point = samples[end];
    for (let start = end - 1; start >= 0; start--) {
      const elapsed = point.time - samples[start].time;
      if (elapsed > 15 * MINUTE) break;
      const delta = point.value - samples[start].value;
      if (elapsed > 0 && delta >= 50 && (!event || delta > event.delta)) {
        event = { ...point, delta, minutes: elapsed / MINUTE };
      }
    }
  }
  return event;
}

function SolarWindExplainer({ monitor, now }: {
  monitor: Awaited<ReturnType<typeof getHeliosphericMonitor>> | null;
  now: number;
}) {
  const { imf, solar_wind: wind, kp, dst } = monitor ?? {};
  const domain = { min: now - 6 * HOUR, max: now };
  const southward = southwardInterval(samplesInWindow(imf, imf?.bz, domain.min, domain.max));
  const speedRise = largestSpeedRise(samplesInWindow(wind, wind?.speed, domain.min, domain.max));
  const latestSample = (series: Series | undefined, values: (number | null)[] | undefined) =>
    samplesInWindow(series, values, domain.min, domain.max).at(-1)?.value ?? null;
  const bz = latestSample(imf, imf?.bz);
  const speed = latestSample(wind, wind?.speed);
  const density = latestSample(wind, wind?.density);
  const observedKp = latestSample(kp, kp?.observed);
  const snapshot = [
    {
      label: "What is happening",
      text: speed == null
        ? "The latest solar-wind plasma sample is unavailable."
        : `Solar wind is ${number(speed)} km/s${density == null ? "" : ` with proton density ${number(density)} cm⁻³`}.`,
    },
    {
      label: "Why it matters",
      text: bz == null
        ? "Without a current IMF Bz sample, magnetic coupling cannot be assessed."
        : bz < 0
          ? `Bz is southward at ${number(bz)} nT. This orientation favours transfer of solar-wind energy into Earth’s magnetosphere; longer persistence increases storm-driving potential.`
          : `Bz is northward at ${number(bz)} nT. This orientation limits dayside magnetic coupling, even if solar-wind speed remains elevated.`,
    },
    {
      label: "Measured response",
      text: observedKp == null
        ? "Observed Kp is unavailable, so a planetary storm level cannot yet be confirmed."
        : observedKp >= 5
          ? `Observed Kp is ${formatKpDisplay(observedKp)}, at or above the NOAA G1 geomagnetic-storm threshold.`
          : `Observed Kp is ${formatKpDisplay(observedKp)}, below the NOAA G1 storm threshold. Solar-wind conditions alone are not a storm declaration.`,
    },
    {
      label: "Zimbabwe impact check",
      text: "Check Zimbabwe TEC and S4 together with Kp, Dst and southward Bz. A local GNSS effect is established by a measured ionospheric change, not by a flare or fast stream alone.",
    },
    {
      label: "What to watch next",
      text: "Watch for sustained southward Bz, rising density or pressure, increasing Kp, and a simultaneous change in Zimbabwe TEC or S4. Combined movements provide the clearest evidence of a developing local disturbance.",
    },
  ];
  const panels = [
    { name: "Magnetic field Bz", unit: "nT", color: "#ff858a", series: imf, values: imf?.bz, low: true,
      meaning: "Sustained negative Bz means the field points southward, which can increase energy transfer into Earth’s magnetic field." },
    { name: "Proton density", unit: "cm⁻³", color: "#ffbb70", series: wind, values: wind?.density,
      meaning: "Denser solar wind can raise dynamic pressure and compress Earth’s magnetic field. A density peak alone cannot identify a storm sheath." },
    { name: "Solar wind speed", unit: "km/s", color: "#ffe582", series: wind, values: wind?.speed,
      meaning: "Faster wind can strengthen geomagnetic driving when the magnetic field is favorable. Speed alone cannot predict aurora." },
    { name: "Proton temperature", unit: "K", color: "#7fe8ae", series: wind, values: wind?.temperature,
      meaning: "Heating alongside increases in density, pressure, and field strength can help identify compressed plasma." },
    { name: "Dynamic pressure", unit: "nPa", color: "#7ee2f5", series: wind, values: wind?.pressure,
      meaning: "Dynamic pressure reflects solar wind density and speed. Higher pressure can push Earth’s dayside magnetic boundary inward." },
    { name: "Magnetic field strength Bt", unit: "nT", color: "#d4b0ff", series: imf, values: imf?.bt,
      meaning: "Bt is the total field strength. Compare it with Bz to see whether a stronger field also had a southward orientation." },
    { name: "Observed Kp", unit: "Kp", color: "#aabaff", series: kp, values: kp?.observed,
      meaning: "Kp summarizes planetary geomagnetic activity in three-hour intervals. Kp 5 is the NOAA G1 storm threshold." },
    { name: "Kyoto Dst", unit: "nT", color: "#91dbff", series: dst, values: dst?.dst, low: true,
      meaning: "More negative Dst indicates a stronger global disturbance. Identify a storm phase only from a sequence of readings." },
  ];
  return <section className="card" aria-label="Solar wind with annotated charts">
    <h3>Solar wind · annotated observations</h3>
    {now > 0 && <p className="sw-supporting-text">{utc(domain.min)} to {utc(domain.max)} UTC · NOAA SWPC</p>}
    <div className={styles.snapshot} aria-label="Space weather snapshot explanation">
      {snapshot.map((item, index) => <article key={item.label}>
        <span>0{index + 1}</span>
        <div>
          <h4>{item.label}</h4>
          <p>{item.text}</p>
        </div>
        {index < snapshot.length - 1 && <strong aria-hidden="true">→</strong>}
      </article>)}
    </div>
    <div className={styles.readingGuide}>
      <article><ChainIllustration kind="imf" /><div><strong>Southward field → stronger coupling</strong><p>When Bz stays southward, the solar wind can transfer energy more efficiently into Earth’s magnetic field.</p></div></article>
      <article><ChainIllustration kind="wind" /><div><strong>Faster, denser wind → more pressure</strong><p>Compare speed, density, Bt and temperature at the same UTC time to look for signs of compression.</p></div></article>
    </div>
    {southward && <p className={styles.intervalNote}>Shaded interval · {utc(southward.start)} to {utc(southward.end)} UTC. Bz stayed at or below −5 nT in the available readings.</p>}
    <div className={styles.explainer}>
      {panels.map(panel => {
        const samples = samplesInWindow(panel.series, panel.values, domain.min, domain.max);
        const extreme = samples.reduce<(typeof samples)[number] | undefined>((best, sample) =>
          !best || (panel.low ? sample.value <= best.value : sample.value >= best.value) ? sample : best, undefined);
        const rise = panel.name === "Solar wind speed" ? speedRise : undefined;
        const point = rise ?? extreme;
        const label = panel.low ? "Low" : "Peak";
        const magnetic = panel.name === "Magnetic field Bz";
        const fieldStrength = magnetic ? new Map(samplesInWindow(imf, imf?.bt, domain.min, domain.max).map(sample => [sample.time, sample.value])) : null;
        const annotation = point && (rise ? `Rise +${number(rise.delta)} km/s` : `${label} ${number(point.value)} ${panel.unit}`);
        return <article className={styles.explainerPanel} key={panel.name}>
          <h4 style={{ color: panel.color }}>{panel.name}</h4>
          {point ? <LineChart
            labels={samples.map(sample => utc(sample.time))}
            xValues={samples.map(sample => sample.time)}
            datasets={[
              { label: panel.name, color: panel.color, data: samples.map(sample => sample.value), spanGaps: panel.name === "Observed Kp" ? 3 * HOUR : panel.name === "Kyoto Dst" ? HOUR : 15 * 60_000 },
              ...(fieldStrength?.size ? [{ label: "Field strength Bt", color: "#d4b0ff", data: samples.map(sample => fieldStrength.get(sample.time) ?? null), spanGaps: 15 * 60_000 }] : []),
            ]}
            thresholds={magnetic ? [
              { value: 0, label: "", color: "#57c8af", fillAbove: true },
              { value: 0, label: "Northward above zero · southward below", color: "#ef8188", fillBelow: true },
            ] : undefined}
            ySuggestedMin={magnetic ? -1 : undefined}
            ySuggestedMax={magnetic ? 1 : undefined}
            pointCallout={{ x: point.time, y: point.value, color: panel.color, label: annotation ?? "" }}
            highlightedWindow={southward}
            height={170} yLabel={panel.unit} pointRadius={samples.length < 3 ? 3 : 0} preserveSamples
            {...utcTimeAxisProps(domain, { majorHours: 1 })}
          /> : <p role="status">No readings available for this window.</p>}
          <p>{point && <strong style={{ color: panel.color }}>→ {annotation}{rise ? ` in ${number(rise.minutes)} min` : ""} at {utc(point.time).slice(11)} UTC. </strong>}{panel.meaning}</p>
        </article>;
      })}
    </div>
  </section>;
}

function trendOf(reading: ReturnType<typeof hourReading>, unit: string): string {
  if (!reading || reading.latest.time === reading.first.time) return "→ No change";
  const difference = reading.latest.value - reading.first.value;
  if (difference === 0) return "→ No change";
  return `${difference > 0 ? "↑ Rising" : "↓ Falling"} · ${difference > 0 ? "+" : ""}${number(difference)} ${unit}`.trim();
}

function ChainIllustration({ kind }: { kind: "sun" | "wind" | "imf" | "storm" | "earth" }) {
  const common = { viewBox: "0 0 120 76", className: styles.chainArt, "aria-hidden": true as const };
  if (kind === "sun") return <svg {...common}>
    <circle cx="60" cy="38" r="16" fill="#ffd35a" />
    <g stroke="#ffd35a" strokeWidth="4" strokeLinecap="round">
      <path d="M60 5v10M60 61v10M27 38h11M82 38h11M36 14l8 8M76 54l8 8M84 14l-8 8M44 54l-8 8" />
    </g>
    <path d="M6 67C36 55 78 54 114 67" fill="none" stroke="#ff9f43" strokeWidth="3" />
  </svg>;
  if (kind === "wind") return <svg {...common}>
    <circle cx="12" cy="38" r="10" fill="#ffd35a" />
    <g fill="none" stroke="#8be9fd" strokeWidth="3" strokeLinecap="round">
      <path d="M28 18h70l-8-8M28 38h83l-9-8M28 58h70l-8 8" />
      <path d="M90 10l8 8-8 8M102 30l9 8-9 8M90 58l8 8-8 8" />
    </g>
  </svg>;
  if (kind === "imf") return <svg {...common}>
    <path d="M8 15c28 12 58 12 104 0M8 38c30-15 67-15 104 0M8 61c28-12 58-12 104 0" fill="none" stroke="#9be7ff" strokeWidth="3" />
    <path d="M75 8v60" stroke="#f78da7" strokeWidth="7" />
    <path d="M68 53l7 12 7-12" fill="none" stroke="#f78da7" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
  if (kind === "storm") return <svg {...common}>
    <circle cx="60" cy="38" r="17" fill="#2c73d9" />
    <ellipse cx="60" cy="38" rx="51" ry="23" fill="none" stroke="#70f0ca" strokeWidth="2" transform="rotate(-18 60 38)" />
    <ellipse cx="60" cy="38" rx="51" ry="23" fill="none" stroke="#b18cff" strokeWidth="2" transform="rotate(18 60 38)" />
    <path d="M60 4v11M60 61v11M17 38h16M87 38h16" stroke="#e8f6ff" strokeWidth="3" />
  </svg>;
  return <svg {...common}>
    <circle cx="60" cy="38" r="27" fill="#247fbc" />
    <path d="M46 16c13 9 18 20 16 47M67 12c-10 12-9 36 3 51M34 32c15 8 37 11 53 7" fill="none" stroke="#72dc84" strokeWidth="6" />
    <g fill="#ffd35a"><circle cx="53" cy="34" r="3" /><circle cx="68" cy="47" r="3" /><circle cx="59" cy="20" r="3" /></g>
    <path d="M5 64c26-15 83-15 110 0" fill="none" stroke="#ffba66" strokeWidth="3" />
  </svg>;
}

export default function SpaceWeatherNews({ solar }: { solar: SolarActivityFull | null; current?: SpaceWeatherCurrent | null }) {
  const [now, setNow] = useState(0);
  const [monitor, setMonitor] = useState<Awaited<ReturnType<typeof getHeliosphericMonitor>> | null>(null);
  const [outlook, setOutlook] = useState<SolarBriefOutlookDay[]>([]);
  const [timelines, setTimelines] = useState<Awaited<ReturnType<typeof getTimelines>> | null>(null);
  const [loadingOutlook, setLoadingOutlook] = useState(true);

  useEffect(() => {
    let active = true;
    const clock = window.setInterval(() => setNow(Date.now()), 30_000);
    const stop = startVisiblePolling(async () => {
      setNow(Date.now());
      await Promise.allSettled([
        getHeliosphericMonitor().then(data => { if (active) setMonitor(data); }),
        getDailyOutlook().then(days => { if (active && days.length) setOutlook(days); })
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
  const readingByLabel = new Map(readings.map(item => [item.label, item]));
  const latest = (label: string) => readingByLabel.get(label)?.reading?.latest.value ?? null;
  const kpValue = latest("Observed Kp (3-hour index)");
  const dstValue = latest("Kyoto Dst");
  const vtecValue = latest("Zimbabwe mean VTEC");
  const s4Value = latest("Zimbabwe scintillation S4");
  const xrayValue = latest("GOES X-ray flux (0.1–0.8 nm)");
  const illustratedSteps = [
    {
      kind: "sun" as const,
      title: "Solar flare and X-rays",
      lead: xrayValue != null ? `GOES measured ${number(xrayValue)} W/m².` : "No fresh X-ray sample.",
      text: "X-rays reach Earth in about eight minutes and ionise the sunlit lower ionosphere. Strong flares can absorb HF radio; local TEC and S4 must be checked separately.",
    },
    {
      kind: "wind" as const,
      title: "Solar wind at L1",
      lead: speed ? `${number(speed.latest.value)} km/s · ${trendOf(speed, "km/s")}.` : "No fresh solar-wind speed.",
      text: "Speed, density and pressure describe the plasma approaching Earth. A faster stream does not by itself prove a geomagnetic storm; the IMF and geospace response determine coupling.",
    },
    {
      kind: "imf" as const,
      title: "Magnetic coupling",
      lead: bz ? `Bz ${number(bz.latest.value)} nT · ${trendOf(bz, "nT")}.` : "No fresh IMF Bz sample.",
      text: bz && bz.latest.value < 0
        ? "Southward Bz opens Earth’s magnetic field to the solar wind. Longer sustained southward intervals generally permit stronger energy transfer."
        : "Northward Bz limits dayside coupling. A later southward turn can change the geomagnetic response quickly.",
    },
    {
      kind: "storm" as const,
      title: "Geomagnetic response",
      lead: kpValue != null || dstValue != null
        ? `Kp ${kpValue == null ? "unavailable" : formatKpDisplay(kpValue)} · Dst ${dstValue == null ? "unavailable" : `${number(dstValue)} nT`}.`
        : "Kp and Dst are unavailable.",
      text: "Kp measures planetary disturbance on a 3-hour scale. Dst tracks the ring current; more negative values indicate stronger storm-time magnetic disturbance.",
    },
    {
      kind: "earth" as const,
      title: "Zimbabwe ionosphere",
      lead: `${vtecValue == null ? "VTEC unavailable" : `VTEC ${number(vtecValue)} TECU`} · ${s4Value == null ? "S4 unavailable" : `S4 ${number(s4Value)}`}.`,
      text: "TEC is the electron-column density affecting GNSS delay. S4 describes amplitude scintillation. Zimbabwe impacts are confirmed only when local observations change together with the driver conditions.",
    },
  ];
  const chainExplanation = [
    bz?.latest.value != null
      ? bz.latest.value < 0
        ? "↓ Southward IMF Bz favours energy transfer into the magnetosphere."
        : "↑ Northward IMF Bz reduces dayside magnetic coupling."
      : "IMF Bz is unavailable, so magnetic coupling cannot be confirmed.",
    kpValue != null
      ? kpValue >= 5
        ? `↑ Kp ${formatKpDisplay(kpValue)} indicates a NOAA G-scale geomagnetic storm.`
        : `→ Kp ${formatKpDisplay(kpValue)} remains below the G1 storm threshold.`
      : "Kp is unavailable.",
    dstValue != null
      ? dstValue <= -50
        ? `↓ Dst ${number(dstValue)} nT indicates ring-current storm conditions.`
        : `→ Dst ${number(dstValue)} nT does not show a G1-strength ring-current disturbance.`
      : "Dst is unavailable.",
    vtecValue != null || s4Value != null
      ? `${vtecValue != null ? `Zimbabwe VTEC ${number(vtecValue)} TECU` : "Zimbabwe VTEC unavailable"}${s4Value != null ? `; S4 ${number(s4Value)}` : "; S4 unavailable"}. Confirm local GNSS impact from these observations, not from solar activity alone.`
      : "Zimbabwe TEC and S4 are unavailable, so a local GNSS impact cannot be confirmed.",
  ].join(" ");
  const flares = (solar?.donki_flares ?? []).flatMap(row => {
    const peak = readFlarePeak(row, true);
    return peak && peak.peakMs > now - HOUR && peak.peakMs <= now ? [peak] : [];
  }).sort((a, b) => b.peakMs - a.peakMs);

  return <div role="tabpanel" aria-label="Space Weather News" style={{ display: "grid", gap: "1rem" }}>
    <HourlyScienceBulletin />
    <section className="card">
      <h2>Space Weather News</h2>
      <h3>Past hour</h3>
      {now > 0 && <p className="sw-supporting-text">{utc(now - HOUR)} to {utc(now)} UTC</p>}
      <p>
        {speed ? `Solar wind speed ranged from ${number(speed.min)} to ${number(speed.max)} km/s and was most recently ${number(speed.latest.value)} km/s.` : "No solar wind speed samples in this hour."}
        {" "}{bz ? `IMF Bz ranged from ${number(bz.min)} to ${number(bz.max)} nT${bz.min < 0 ? ", with southward values during the hour" : ""}.` : "No IMF Bz samples in this hour."}
      </p>
      <div className={styles.chain} aria-label="Measured Sun to Zimbabwe space weather chain">
        <span>Sun / flare</span><strong aria-hidden="true">→</strong>
        <span>Solar wind</span><strong aria-hidden="true">→</strong>
        <span>IMF Bz</span><strong aria-hidden="true">→</strong>
        <span>Magnetosphere · Kp / Dst</span><strong aria-hidden="true">→</strong>
        <span>Zimbabwe · TEC / S4</span>
      </div>
      <p className={styles.chainExplanation}>{chainExplanation}</p>
      <div className={styles.illustratedChain} aria-label="Illustrated Sun to Zimbabwe explanation">
        {illustratedSteps.map((step, index) => <div className={styles.stepWrap} key={step.title}>
          <article className={styles.step}>
            <ChainIllustration kind={step.kind} />
            <span className={styles.stepNumber}>0{index + 1}</span>
            <h4>{step.title}</h4>
            <strong>{step.lead}</strong>
            <p>{step.text}</p>
          </article>
          {index < illustratedSteps.length - 1 && <span className={styles.stepArrow} aria-hidden="true">→</span>}
        </div>)}
      </div>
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
              <td>{trendOf(reading, unit)}</td>
            </> : <td colSpan={3}>No samples in this hour</td>}
          </tr>)}</tbody>
        </table>
      </div>
      <p className="sw-supporting-text">Change compares the first and last available sample in the hour. Sources include NOAA SWPC, Kyoto Dst, NASA DONKI and ZINGSA CORS.</p>
    </section>

    <ForecastGraphics days={outlook} now={now} loading={loadingOutlook} />

    <SolarWindExplainer monitor={monitor} now={now} />

    <ScientificSpaceWeatherUpdates solar={solar} />
  </div>;
}
