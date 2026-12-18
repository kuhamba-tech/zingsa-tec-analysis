"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import PublicNews from "./PublicNews";
import dynamic from "next/dynamic";
import { getDailyOutlook, getEkfStatus, getHeliosphericMonitor, getHourlyScience, getHourlyScienceArchive, getLiveStationReadings, getNewsStories, getTimelines, type SolarBriefOutlookDay } from "@/lib/api";
import { parseTimelineEpoch, utcTimeAxisProps } from "@/lib/chartTimeAxis";
import { readFlarePeak } from "@/lib/flareEruption";
import { peekHeliosphericMonitor } from "@/lib/heliosphericStore";
import type { HourlyScience, NewsStory } from "@/lib/hourlyScience";
import { getLoadProfile } from "@/lib/loadBudget";
import { loadLineChart } from "@/lib/loadLineChart";
import type { ChartAnalysisBlock } from "@/lib/multiSourceChartAnalysis";
import {
  crossRelateImfToOtherGraphs,
  crossRelateKpDstToSolarDrivers,
  crossRelateSolarWindToOtherGraphs,
} from "@/lib/dashboardChartAnalysis";
import {
  buildSolarWindEducationalAnnotations,
  SOLAR_WIND_EDU_TEXT,
  type SolarWindEduKey,
} from "@/lib/solarWindEducationalAnnotations";
import { formatKpDisplay, noaaGScaleFromKp, SOLAR_WIND_SPEED_SCALE } from "@/lib/spaceWeatherMetrics";
import { useAutoOpenOnView } from "@/lib/useAutoOpenOnView";
import type { EkfPoint, EkfStatus, LiveStationVtecSeries, SolarActivityFull, SpaceWeatherCurrent } from "@/lib/types";
import type { ObservatorySnapshot } from "./observatory/useObservatorySnapshot";
import { useSpaceWeatherAudience } from "@/lib/spaceWeatherAudience";
import { startVisiblePolling } from "@/lib/visiblePolling";
import { isSurveyorGeneral } from "@/lib/liveStationStatus";
import DeferredMount from "./DeferredMount";
import SpaceWeatherNewsArticle from "./SpaceWeatherNewsArticle";
import SwSectionBanner from "./SwSectionBanner";
import styles from "./SpaceWeatherNews.module.css";

const HOUR = 3_600_000;
const archiveClock = new Intl.DateTimeFormat("en-ZW", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Harare" });
const LineChart = dynamic(() => loadLineChart().then(module => module.default), { ssr: false });
const ChartAnalysisBox = dynamic(() => import("@/components/dashboard/ChartAnalysisBox"), { ssr: false });
const HourlyScienceBulletin = dynamic(() => import("./HourlyScienceBulletin"), {
  loading: () => <p role="status">Loading engineering bulletin…</p>,
});
function ObservatoryLoading() {
  return (
    <section className={`card ${styles.pastHour}`} aria-busy="true">
      <p role="status">Loading Live Sun–Earth Observatory…</p>
    </section>
  );
}

const LiveSunEarthObservatory = dynamic(
  () => import("./observatory/LiveSunEarthObservatory"),
  {
    ssr: false,
    loading: ObservatoryLoading,
  },
);
const FORECAST = "https://www.swpc.noaa.gov/products/3-day-forecast";
const AURORA = "https://www.swpc.noaa.gov/products/aurora-30-minute-forecast";
const utc = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");
const number = (value: number) => value !== 0 && (Math.abs(value) < 0.01 || Math.abs(value) >= 100_000)
  ? value.toExponential(2)
  : value.toLocaleString("en", { maximumFractionDigits: 2 });
const probability = (value: number | null) => value == null ? "Unavailable" : `${value}%`;
const dayLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });

function geomagneticOutlook(day: SolarBriefOutlookDay) {
  const scale = noaaGScaleFromKp(day.max_kp);
  const kp = day.max_kp;
  const g1 = day.g1_percent;
  const g2 = day.g2_percent;
  const g35 = day.g3_g5_percent;
  const watch = kp != null && kp >= 5
    ? "Storm Watch"
    : kp != null && kp >= 4
      ? "Wind Watch"
      : kp != null && kp >= 3
        ? "Mostly Calm"
        : "Mostly Calm";
  const chanceColor = (g2 != null && g2 >= 20) || (g1 != null && g1 >= 40) || (kp != null && kp >= 5)
    ? "#ff8c00"
    : scale.color;
  const chance = [
    g1 != null && `${g1}% G1`,
    g2 != null && `${g2}% G2`,
    g35 != null && `${g35}% G3–G5`,
  ].filter(Boolean).join(" · ") || `Peak Kp ${kp}`;
  return {
    status: scale.display.toUpperCase(),
    statusColor: scale.color,
    watch,
    scale: scale.code === "—" ? "—" : `(${scale.code})`,
    chance,
    chanceColor,
    iconMode: kp != null && kp >= 4 ? "storm" : kp != null && kp >= 3 ? "wind" : "calm",
  };
}

function radioOutlook(day: SolarBriefOutlookDay) {
  const r12 = day.r1_r2_percent;
  const r3 = day.r3_percent;
  const elevated = (r12 != null && r12 >= 25) || (r3 != null && r3 >= 5);
  const partial = r12 == null || r3 == null;
  const quietScore = r12 == null ? null : Math.max(0, Math.min(99, Math.round(100 - r12)));
  return {
    status: quietScore == null ? "—" : String(quietScore),
    statusColor: elevated ? "#ff8c00" : "#00ff88",
    watch: elevated ? "Radio Watch" : partial ? "Partial forecast" : "Low Noise",
    scale: elevated ? "(R1+)" : partial ? "—" : "(R0)",
    chance: `${probability(r12)} M-Class (R1–R2)`,
    chanceSecondary: `${probability(r3)} X-Class (R3)`,
    chanceColor: elevated ? "#ff8c00" : "#00ff88",
    iconMode: "calm" as const,
  };
}

function radiationOutlook(day: SolarBriefOutlookDay) {
  const s1 = day.s1_percent;
  const elevated = s1 != null && s1 >= 10;
  return {
    status: elevated ? "ELEVATED" : "NORMAL",
    statusColor: elevated ? "#ff8c00" : "#00ff88",
    watch: elevated ? "Radiation Watch" : "Quiet",
    scale: elevated ? "(S1+)" : "(S0)",
    chance: `${probability(s1)} Risk Radiation Storm (S1+)`,
    chanceColor: elevated ? "#ff8c00" : "#00ff88",
    iconMode: "calm" as const,
  };
}

function ForecastGraphics({ days, now, loading }: { days: SolarBriefOutlookDay[]; now: number; loading: boolean }) {
  const today = now ? utc(now).slice(0, 10) : "";
  const currentDays = days.filter(day => day.date >= today);
  const displayDays = currentDays.length || !now ? currentDays : Array.from({ length: 3 }, (_, offset) => ({
    date: utc(Date.parse(today) + offset * 24 * HOUR).slice(0, 10),
    max_kp: null, r1_r2_percent: null, r3_percent: null, s1_percent: null,
  }));
  const topics = [
    {
      id: "geomagnetic" as const,
      label: "Solar Storm Mid-Latitude Aurora Outlook",
      icon: "magnetic",
      build: geomagneticOutlook,
    },
    {
      id: "radio" as const,
      label: "Solar Flare and Dayside Radio Blackout Outlook",
      icon: "solar",
      build: radioOutlook,
    },
    {
      id: "radiation" as const,
      label: "Radiation Storm and Polar Aviation Outlook",
      icon: "particles",
      build: radiationOutlook,
    },
  ];

  return <section className={`card ${styles.outlook}`} aria-label="NOAA three-day outlook">
    <SwSectionBanner title="NOAA three-day outlook" meta={<span>Forecast dates in UTC</span>} />
    {!currentDays.length && <p role="status">{loading ? "Loading the NOAA outlook…" : "Current NOAA forecast values are temporarily unavailable."}</p>}
    {topics.map(topic => <section key={topic.id} className={`${styles.forecastBand} ${styles[topic.id]}`}>
      <h4>{topic.label}</h4>
      {topic.id === "radio" && (
        <p>Each column gives the forecast for one day. The percentages show the chance of flares that could weaken long-distance shortwave (HF) radio where it is daylight. R1–R2 means minor to moderate effects. R3 means strong effects.</p>
      )}
      <div className={styles.days} style={{ gridTemplateColumns: `repeat(${Math.max(displayDays.length, 1)}, minmax(0, 1fr))` }}>
        {displayDays.map(day => {
          const date = new Date(day.date);
          const missing = topic.id === "geomagnetic" ? day.max_kp == null
            : topic.id === "radio" ? day.r1_r2_percent == null && day.r3_percent == null
            : day.s1_percent == null;
          const forecast = topic.build(day);
          const stormy = topic.id === "geomagnetic" && day.max_kp != null && day.max_kp >= 4;
          return <article className={styles.day} key={day.date}>
            <time dateTime={day.date}>
              <strong>{weekday.format(date)}</strong>
              <span>{dayLabel.format(date)}</span>
            </time>
            {missing ? <span className={styles.watch}>Forecast unavailable</span> : <>
            {topic.id !== "radio" && (
              <strong className={styles.condition} style={{ color: forecast.statusColor }}>{forecast.status}</strong>
            )}
            <div
              className={[
                styles.icon,
                styles[topic.icon],
                stormy ? styles.activeField : "",
                forecast.iconMode === "storm" ? styles.iconStorm : forecast.iconMode === "wind" ? styles.iconWind : styles.iconCalm,
              ].filter(Boolean).join(" ")}
              aria-hidden="true"
            ><i /><i /><i /></div>
            <span className={styles.watch}>{forecast.watch}</span>
            <span className={styles.scaleCode} style={{ color: forecast.statusColor }}>{forecast.scale}</span>
            <span className={styles.chance} style={{ color: forecast.chanceColor }}>{forecast.chance}</span>
            {"chanceSecondary" in forecast && typeof forecast.chanceSecondary === "string" && (
              <span className={styles.chance} style={{ color: forecast.chanceColor }}>{forecast.chanceSecondary}</span>
            )}
            </>}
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

function ExplainerPanel({
  analysis,
  children,
}: {
  analysis: ChartAnalysisBlock;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  useAutoOpenOnView(ref, open, setOpen);

  return (
    <article ref={ref} className={styles.explainerPanel}>
      {children}
      <button
        type="button"
        className={styles.explainerExplainBtn}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "Hide explanation" : "What does this graph mean?"}
      </button>
      {open && (
        <ChartAnalysisBox
          block={analysis}
          title="What does this graph mean?"
          afterLeadTitle="Scientific interpretation"
        />
      )}
    </article>
  );
}

function SolarWindExplainer({ monitor, now, ekfPoints }: {
  monitor: Awaited<ReturnType<typeof getHeliosphericMonitor>> | null;
  now: number;
  ekfPoints: EkfPoint[];
}) {
  const { imf, solar_wind: wind, kp, dst } = monitor ?? {};
  const domain = { min: now - 6 * HOUR, max: now };
  const kpEkfByTime = new Map<number, EkfPoint>();
  for (const point of ekfPoints) {
    const time = parseTimelineEpoch(point.t);
    if (time != null && Number.isFinite(time) && Number.isFinite(point.predicted)) kpEkfByTime.set(time, point);
  }
  const southward = southwardInterval(samplesInWindow(imf, imf?.bz, domain.min, domain.max));
  const speedRise = largestSpeedRise(samplesInWindow(wind, wind?.speed, domain.min, domain.max));
  const edu = buildSolarWindEducationalAnnotations({
    bz: samplesInWindow(imf, imf?.bz, domain.min, domain.max),
    density: samplesInWindow(wind, wind?.density, domain.min, domain.max),
    speed: samplesInWindow(wind, wind?.speed, domain.min, domain.max),
    temperature: samplesInWindow(wind, wind?.temperature, domain.min, domain.max),
    bt: samplesInWindow(imf, imf?.bt, domain.min, domain.max),
  });
  const sheathMarkers = edu.sheathTime != null
    ? [{ x: edu.sheathTime, label: SOLAR_WIND_EDU_TEXT.sheathMarker, color: "#38bdf8", highlighted: true }]
    : undefined;
  const latestSample = (series: Series | undefined, values: (number | null)[] | undefined) =>
    samplesInWindow(series, values, domain.min, domain.max).at(-1)?.value ?? null;
  const bz = latestSample(imf, imf?.bz);
  const speed = latestSample(wind, wind?.speed);
  const density = latestSample(wind, wind?.density);
  const observedKp = latestSample(kp, kp?.observed);
  const peakSpeed = samplesInWindow(wind, wind?.speed, domain.min, domain.max).reduce<number | null>(
    (best, sample) => (best == null || sample.value > best ? sample.value : best),
    null,
  );
  const mostSouthBz = samplesInWindow(imf, imf?.bz, domain.min, domain.max).reduce<number | null>(
    (best, sample) => (best == null || sample.value < best ? sample.value : best),
    null,
  );
  const peakKp = samplesInWindow(kp, kp?.observed, domain.min, domain.max).reduce<number | null>(
    (best, sample) => (best == null || sample.value > best ? sample.value : best),
    null,
  );
  const troughDst = samplesInWindow(dst, dst?.dst, domain.min, domain.max).reduce<number | null>(
    (best, sample) => (best == null || sample.value < best ? sample.value : best),
    null,
  );
  const newsCross = {
    windPeakKms: peakSpeed,
    windLatestKms: speed,
    bzMinNtt: mostSouthBz,
    bzLatestNtt: bz,
    peakKp,
    troughDst,
  };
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
  const panels: Array<{
    name: string;
    unit: string;
    color: string;
    series: Series | undefined;
    values: (number | null)[] | undefined;
    low?: boolean;
    fill: boolean;
    meaning: string;
    eduKey?: SolarWindEduKey;
    thresholds?: Array<{ value: number; label: string; color: string; fillAbove?: boolean }>;
  }> = [
    {
      name: "Magnetic field Bz", unit: "nT", color: "#ef4444", series: imf, values: imf?.bz, low: true, fill: true,
      eduKey: "bz",
      meaning: "Sustained negative Bz means the field points southward, which can increase energy transfer into Earth’s magnetic field.",
      thresholds: [
        { value: 0, label: "Northward above zero · southward below", color: "#94a3b8" },
        { value: -5, label: "Moderate opening", color: "#f97316" },
        { value: -10, label: "Strong/Severe", color: "#ef4444" },
      ],
    },
    {
      name: "Proton density", unit: "cm⁻³", color: "#38bdf8", series: wind, values: wind?.density, fill: true,
      eduKey: "density",
      meaning: "Denser solar wind can raise dynamic pressure and compress Earth’s magnetic field. A density peak alone cannot identify a storm sheath.",
    },
    {
      name: "Solar wind speed", unit: "km/s", color: "#eab308", series: wind, values: wind?.speed, fill: true,
      eduKey: "speed",
      meaning: "Faster wind can strengthen geomagnetic driving when the magnetic field is favorable. Speed alone cannot predict aurora.",
      thresholds: SOLAR_WIND_SPEED_SCALE.slice(1).map(band => ({
        value: band.boundary,
        label: `${band.label} ${band.short}`,
        color: band.color,
        fillAbove: band.id === "extreme",
      })),
    },
    {
      name: "Proton temperature", unit: "K", color: "#f97316", series: wind, values: wind?.temperature, fill: true,
      eduKey: "temperature",
      meaning: "Heating alongside increases in density, pressure, and field strength can help identify compressed plasma.",
    },
    {
      name: "Dynamic pressure", unit: "nPa", color: "#3b82f6", series: wind, values: wind?.pressure, fill: true,
      meaning: "Dynamic pressure reflects solar wind density and speed. Higher pressure can push Earth’s dayside magnetic boundary inward.",
    },
    {
      name: "Magnetic field strength Bt", unit: "nT", color: "#f8fafc", series: imf, values: imf?.bt, fill: false,
      meaning: "Bt is the total field strength. Compare it with Bz to see whether a stronger field also had a southward orientation.",
      thresholds: [
        { value: 5, label: "Moderate ≥5 nT", color: "#eab308" },
        { value: 10, label: "Elevated ≥10 nT", color: "#f97316" },
        { value: 20, label: "Strong/Severe ≥20 nT", color: "#fb7185" },
      ],
    },
    {
      name: "Observed Kp", unit: "Kp", color: "#22c55e", series: kp, values: kp?.observed, fill: false,
      meaning: "Kp summarizes planetary geomagnetic activity in three-hour intervals. Kp 5 is the NOAA G1 storm threshold.",
      thresholds: [{ value: 5, label: "G1 storm threshold", color: "#ff8c00", fillAbove: true }],
    },
    {
      name: "Kyoto Dst", unit: "nT", color: "#34d399", series: dst, values: dst?.dst, low: true, fill: true,
      meaning: "More negative Dst indicates a stronger global disturbance. Identify a storm phase only from a sequence of readings.",
      thresholds: [
        { value: -50, label: "Moderate disturbance", color: "#ff8c00" },
        { value: -100, label: "Intense disturbance", color: "#ef4444" },
      ],
    },
  ];
  return <section className={`card ${styles.explainer}`} aria-label="Solar wind with annotated charts">
    <SwSectionBanner
      as="h3"
      title="Solar wind · annotated observations"
      meta={now > 0 ? <span>{utc(domain.min)} to {utc(domain.max)} UTC · NOAA SWPC</span> : undefined}
    />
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
    {edu.sheathTime != null && (
      <p className={styles.intervalNote}>
        Blue marker · {utc(edu.sheathTime)} UTC · {SOLAR_WIND_EDU_TEXT.sheathMarker}. Shown only when density, field, and/or temperature rise together.
      </p>
    )}
    {edu.activityWindow && (
      <p className={styles.intervalNote}>
        Shaded activity window · {utc(edu.activityWindow.start)} to {utc(edu.activityWindow.end)} UTC. Speed jump with strong southward Bz — aurora risk can deepen.
      </p>
    )}
    <div className={styles.explainerCharts}>
      {panels.map(panel => {
        const samples = samplesInWindow(panel.series, panel.values, domain.min, domain.max);
        const extreme = samples.reduce<(typeof samples)[number] | undefined>((best, sample) =>
          !best || (panel.low ? sample.value <= best.value : sample.value >= best.value) ? sample : best, undefined);
        const rise = panel.name === "Solar wind speed" ? speedRise : undefined;
        const eduNote = panel.eduKey ? edu.byKey[panel.eduKey] : undefined;
        const point = eduNote?.callout
          ? { time: eduNote.callout.x, value: eduNote.callout.y }
          : rise ?? extreme;
        const label = panel.low ? "Low" : "Peak";
        const magnetic = panel.name === "Magnetic field Bz";
        const fieldStrength = magnetic ? new Map(samplesInWindow(imf, imf?.bt, domain.min, domain.max).map(sample => [sample.time, sample.value])) : null;
        const annotation = point && (eduNote?.callout?.label
          ?? (rise ? `Rise +${number(rise.delta)} km/s` : `${label} ${number(point.value)} ${panel.unit}`));
        const spanGaps = panel.name === "Observed Kp" ? 3 * HOUR : panel.name === "Kyoto Dst" ? HOUR : 15 * 60_000;
        const kpEkf = panel.name === "Observed Kp"
          ? samples.map(sample => kpEkfByTime.get(sample.time) ?? null)
          : null;
        const kpEkfValues = kpEkf?.map(sample => sample?.predicted ?? null) ?? [];
        const hasKpEkf = kpEkfValues.some(value => value != null && Number.isFinite(value));
        const calloutColor = eduNote?.callout?.color ?? panel.color;
        const chartHeight = typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches
          ? 240
          : 320;
        const insights =
          panel.name === "Solar wind speed" || panel.name === "Proton density" || panel.name === "Dynamic pressure" || panel.name === "Proton temperature"
            ? crossRelateSolarWindToOtherGraphs({
                ...newsCross,
                peakSpeed,
                latestSpeed: speed,
              })
            : panel.name === "Magnetic field Bz" || panel.name === "Magnetic field strength Bt"
              ? crossRelateImfToOtherGraphs({
                  ...newsCross,
                  mostSouthBz,
                  latestBz: bz,
                })
              : panel.name === "Observed Kp" || panel.name === "Kyoto Dst"
                ? crossRelateKpDstToSolarDrivers({
                    peakKp: peakKp != null ? { time: domain.max, value: peakKp } : null,
                    troughDst: troughDst != null ? { time: domain.max, value: troughDst } : null,
                    windPeakKms: peakSpeed,
                    bzMinNtt: mostSouthBz,
                  })
                : [
                    "Cross-read this annotated panel with GOES soft X-ray (Solar Activity / Live Metric), L1 wind/Bz, Kp/Dst and Zimbabwe VTEC/S4 before claiming a local GNSS impact.",
                  ];
        const analysis: ChartAnalysisBlock = {
          lead: `This graph means ${panel.name} in the annotated solar-wind window from ${utc(domain.min)} to ${utc(domain.max)} UTC. Cross-read neighbouring drivers and Zimbabwe TEC/S4.`,
          insights,
          bullets: [
            panel.meaning,
            ...(eduNote?.caption ? [eduNote.caption] : []),
            ...(point && annotation
              ? [`${annotation}${rise ? ` in ${number(rise.minutes)} min` : ""} at ${utc(point.time)} UTC.`]
              : ["No extreme sample is marked in this window."]),
            ...(hasKpEkf
              ? ["The dashed cyan line is the Extended Kalman Filter Kp forecast made before each observed sample."]
              : []),
          ],
        };
        return <DeferredMount
          key={panel.name}
          minHeight={chartHeight + 72}
          rootMargin="80px 0px"
          fallback={<article className={styles.explainerPanel}><p role="status">Loading {panel.name}…</p></article>}
        >
          <ExplainerPanel analysis={analysis}>
          <header className={styles.explainerHead}>
            <h4 style={{ color: panel.color }}>{panel.name}</h4>
            {point && <span className={styles.explainerBadge} style={{ color: calloutColor, borderColor: calloutColor }}>{annotation}</span>}
          </header>
          {samples.length ? <LineChart
            labels={samples.map(sample => utc(sample.time))}
            xValues={samples.map(sample => sample.time)}
            datasets={[
              {
                label: panel.name === "Observed Kp" ? "Observed" : panel.name,
                color: panel.color,
                data: samples.map(sample => sample.value),
                fill: panel.fill,
                borderWidth: 2,
                spanGaps,
              },
              ...(hasKpEkf ? [{
                label: "EKF Predicted",
                color: "#38bdf8",
                data: kpEkfValues,
                dashed: true,
                borderWidth: 2,
                spanGaps,
                meta: kpEkf!.map(sample => sample
                  ? { error: sample.error, confidence: sample.confidence }
                  : null),
              }] : []),
              ...(fieldStrength?.size ? [{
                label: "Field strength Bt",
                color: "#f8fafc",
                data: samples.map(sample => fieldStrength.get(sample.time) ?? null),
                dashed: true,
                borderWidth: 1.5,
                spanGaps: 15 * 60_000,
              }] : []),
            ]}
            thresholds={panel.thresholds}
            ySuggestedMin={magnetic ? -1 : panel.name === "Kyoto Dst" ? -20 : undefined}
            ySuggestedMax={magnetic ? 1 : panel.name === "Kyoto Dst" ? 25 : undefined}
            pointCallout={point ? { x: point.time, y: point.value, color: calloutColor, label: annotation ?? "" } : undefined}
            verticalMarkers={sheathMarkers}
            highlightedWindow={edu.activityWindow ?? southward}
            height={chartHeight}
            yLabel={panel.unit}
            yMin={panel.name === "Observed Kp" ? 0 : panel.name === "Kyoto Dst" ? -20 : undefined}
            yMax={panel.name === "Observed Kp" ? 9 : panel.name === "Kyoto Dst" ? 25 : undefined}
            yAxisWidth={72}
            pointRadius={samples.length < 3 ? 3 : 0}
            preserveSamples
            {...utcTimeAxisProps(domain, { majorHours: 1 })}
          /> : <p role="status">No readings available for this window.</p>}
          <p className={styles.explainerNote}>
            {eduNote ? (
              <strong style={{ color: eduNote.color }}>→ {eduNote.caption}. </strong>
            ) : point ? (
              <strong style={{ color: panel.color }}>→ {annotation}{rise ? ` in ${number(rise.minutes)} min` : ""} at {utc(point.time).slice(11)} UTC. </strong>
            ) : null}
            {panel.meaning}
          </p>
          </ExplainerPanel>
        </DeferredMount>;
      })}
    </div>
  </section>;
}

function trendMeta(reading: ReturnType<typeof hourReading>, unit: string) {
  if (!reading || reading.latest.time === reading.first.time) {
    return { dir: "flat" as const, label: "No change", delta: null as string | null };
  }
  const difference = reading.latest.value - reading.first.value;
  if (difference === 0) return { dir: "flat" as const, label: "No change", delta: null as string | null };
  return {
    dir: difference > 0 ? "up" as const : "down" as const,
    label: difference > 0 ? "Rising" : "Falling",
    delta: `${difference > 0 ? "+" : ""}${number(difference)}${unit ? ` ${unit}` : ""}`,
  };
}

function trendOf(reading: ReturnType<typeof hourReading>, unit: string): string {
  const trend = trendMeta(reading, unit);
  if (trend.dir === "flat") return "→ No change";
  return `${trend.dir === "up" ? "↑" : "↓"} ${trend.label} · ${trend.delta}`.trim();
}

type ChainTone = "ok" | "watch" | "alert" | "off";
type ChainKind = "sun" | "wind" | "imf" | "storm" | "earth";

function ChainIllustration({ kind }: { kind: ChainKind }) {
  const common = { viewBox: "0 0 120 76", className: styles.chainArt, "aria-hidden": true as const };
  if (kind === "sun") return <svg {...common}>
    <defs>
      <radialGradient id="swSunCore" cx="38%" cy="32%" r="65%">
        <stop offset="0%" stopColor="#fff6c8" />
        <stop offset="55%" stopColor="#ffc24a" />
        <stop offset="100%" stopColor="#ee7a31" />
      </radialGradient>
      <filter id="swSunGlow" x="-40%" y="-40%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="2.4" result="blur" />
        <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
      </filter>
    </defs>
    <circle cx="60" cy="36" r="22" fill="#ffb14533" />
    <circle cx="60" cy="36" r="15" fill="url(#swSunCore)" filter="url(#swSunGlow)" />
    <g stroke="#ffd35a" strokeWidth="3.2" strokeLinecap="round" opacity="0.95">
      <path d="M60 6v8M60 58v8M28 36h8M84 36h8M37 14l6 6M77 52l6 6M83 14l-6 6M43 52l-6 6" />
    </g>
    <path d="M8 66C36 54 78 53 112 66" fill="none" stroke="#ff9f43" strokeWidth="3" strokeLinecap="round" />
  </svg>;
  if (kind === "wind") return <svg {...common}>
    <defs>
      <linearGradient id="swWindFlow" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#8be9fd55" />
        <stop offset="100%" stopColor="#8be9fd" />
      </linearGradient>
    </defs>
    <circle cx="16" cy="38" r="11" fill="#ffd35a" />
    <circle cx="16" cy="38" r="16" fill="#ffd35a22" />
    <g fill="none" stroke="url(#swWindFlow)" strokeWidth="3.2" strokeLinecap="round">
      <path d="M34 18h62l-9-8" />
      <path d="M34 38h72l-10-8" />
      <path d="M34 58h62l-9 8" />
    </g>
  </svg>;
  if (kind === "imf") return <svg {...common}>
    <defs>
      <linearGradient id="swImfField" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#9be7ff88" />
        <stop offset="100%" stopColor="#9be7ff" />
      </linearGradient>
    </defs>
    <path d="M8 16c28 12 58 12 104 0M8 38c30-15 67-15 104 0M8 60c28-12 58-12 104 0" fill="none" stroke="url(#swImfField)" strokeWidth="3" />
    <path d="M76 10v56" stroke="#f78da7" strokeWidth="6" strokeLinecap="round" />
    <path d="M68 52l8 12 8-12" fill="none" stroke="#f78da7" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
  if (kind === "storm") return <svg {...common}>
    <defs>
      <radialGradient id="swEarthCore" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stopColor="#6ec8ff" />
        <stop offset="100%" stopColor="#1f5fbf" />
      </radialGradient>
    </defs>
    <ellipse cx="60" cy="38" rx="50" ry="22" fill="none" stroke="#70f0ca" strokeWidth="2" transform="rotate(-18 60 38)" opacity="0.9" />
    <ellipse cx="60" cy="38" rx="50" ry="22" fill="none" stroke="#b18cff" strokeWidth="2" transform="rotate(18 60 38)" opacity="0.9" />
    <circle cx="60" cy="38" r="16" fill="url(#swEarthCore)" />
    <path d="M60 8v8M60 60v8M22 38h10M88 38h10" stroke="#e8f6ff" strokeWidth="2.5" strokeLinecap="round" />
  </svg>;
  return <svg {...common}>
    <defs>
      <radialGradient id="swZwCore" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stopColor="#5ec8ef" />
        <stop offset="100%" stopColor="#1d6fa8" />
      </radialGradient>
    </defs>
    <circle cx="60" cy="38" r="26" fill="url(#swZwCore)" />
    <path d="M46 16c13 9 18 20 16 47M67 12c-10 12-9 36 3 51M34 32c15 8 37 11 53 7" fill="none" stroke="#72dc84" strokeWidth="5" strokeLinecap="round" />
    <g fill="#ffd35a"><circle cx="53" cy="34" r="2.6" /><circle cx="68" cy="47" r="2.6" /><circle cx="59" cy="20" r="2.6" /></g>
    <path d="M8 64c26-14 80-14 104 0" fill="none" stroke="#ffba66" strokeWidth="3" strokeLinecap="round" />
  </svg>;
}

function chainToneLabel(tone: ChainTone) {
  if (tone === "alert") return "Elevated";
  if (tone === "watch") return "Watch";
  if (tone === "ok") return "Quiet";
  return "No data";
}

function chainToneClass(tone: ChainTone) {
  if (tone === "alert") return styles.toneAlert;
  if (tone === "watch") return styles.toneWatch;
  if (tone === "ok") return styles.toneOk;
  return styles.toneOff;
}

export default function SpaceWeatherNews({ solar, current, liveMeanVtec, observatory }: {
  solar: SolarActivityFull | null;
  current?: SpaceWeatherCurrent | null;
  liveMeanVtec?: number | null;
  observatory: ObservatorySnapshot;
}) {
  const [now, setNow] = useState(0);
  const [monitor, setMonitor] = useState<Awaited<ReturnType<typeof getHeliosphericMonitor>> | null>(
    () => (typeof window !== "undefined" ? peekHeliosphericMonitor() : null),
  );
  const [outlook, setOutlook] = useState<SolarBriefOutlookDay[]>([]);
  const [timelines, setTimelines] = useState<Awaited<ReturnType<typeof getTimelines>> | null>(null);
  const [ekfStatus, setEkfStatus] = useState<EkfStatus | null>(null);
  const [loadingOutlook, setLoadingOutlook] = useState(true);
  const { audience, setAudience } = useSpaceWeatherAudience();
  const [liveBulletin, setLiveBulletin] = useState<HourlyScience | null>(null);
  const [newsStations, setNewsStations] = useState<LiveStationVtecSeries[]>([]);
  const [bulletinLoading, setBulletinLoading] = useState(true);
  const [archivedBulletin, setArchivedBulletin] = useState<HourlyScience | null>(null);
  const [archiveItems, setArchiveItems] = useState<Awaited<ReturnType<typeof getHourlyScienceArchive>>["items"]>([]);
  const [archiveReference, setArchiveReference] = useState("");
  const [newsStories, setNewsStories] = useState<NewsStory[]>([]);
  const [bulletinStatus, setBulletinStatus] = useState("Loading space weather news…");

  // Public News first paint: bulletin + outlook + archive only.
  useEffect(() => {
    let active = true;
    let nextBulletin = 0;
    const clock = window.setInterval(() => setNow(Date.now()), 30_000);
    const stop = startVisiblePolling(async () => {
      setNow(Date.now());
      await Promise.allSettled([
        getHourlyScienceArchive().then(value => { if (active) setArchiveItems(value.items); }).catch(() => {}),
        getNewsStories().then(value => { if (active && value.available) setNewsStories(value.items); }).catch(() => {}),
      ]);
    }, 5 * 60_000);
    const stopBulletin = startVisiblePolling(async () => {
      if (Date.now() < nextBulletin) return;
      try {
        const bulletin = await getHourlyScience();
        if (!active) return;
        setNow(Date.now());
        setLiveBulletin(bulletin);
        setBulletinStatus("");
        nextBulletin = Date.now() + 5 * 60_000;
      } catch {
        if (active) setBulletinStatus("The space weather news feed could not be refreshed; retrying.");
      } finally {
        if (active) setBulletinLoading(false);
      }
    }, 30_000);
    let nextOutlook = 0;
    const stopOutlook = startVisiblePolling(async () => {
      if (Date.now() < nextOutlook) return;
      try {
        const days = await getDailyOutlook();
        if (active && days.length) {
          setNow(Date.now());
          setOutlook(days);
          nextOutlook = Date.now() + 5 * 60_000;
        }
      } finally {
        if (active) setLoadingOutlook(false);
      }
    }, 30_000);
    const stopStations = startVisiblePolling(async () => {
      try {
        const rows = await getLiveStationReadings();
        if (active) {
          setNow(Date.now());
          setNewsStations(rows.filter(row => !isSurveyorGeneral(row.station)));
        }
      } catch {
        if (active) setNewsStations([]);
      }
    }, 60_000);
    return () => { active = false; stop(); stopBulletin(); stopOutlook(); stopStations(); window.clearInterval(clock); };
  }, []);

  // Engineer feeds: heliospheric / timelines / EKF — only while Engineers is open.
  useEffect(() => {
    if (audience !== "engineers") return;
    let active = true;
    const cached = peekHeliosphericMonitor();
    if (cached) setMonitor(cached);
    const timelinePoints = getLoadProfile().lightPayload ? 72 : 168;
    const stop = startVisiblePolling(async () => {
      await Promise.allSettled([
        getHeliosphericMonitor().then(data => { if (active) setMonitor(data); }),
        getTimelines(timelinePoints).then(data => { if (active) setTimelines(data); }),
        getEkfStatus().then(data => { if (active) setEkfStatus(data); }),
      ]);
    }, 5 * 60_000);
    return () => { active = false; stop(); };
  }, [audience]);

  useEffect(() => {
    if (!archiveReference) {
      setArchivedBulletin(null);
      return;
    }
    let active = true;
    getHourlyScienceArchive(archiveReference).then(result => {
      if (!active) return;
      setArchivedBulletin(result.bulletin);
      if (!result.bulletin) setBulletinStatus("That archived bulletin is unavailable.");
    }).catch(() => {
      if (active) setBulletinStatus("The archived bulletin could not be loaded.");
    });
    return () => { active = false; };
  }, [archiveReference]);

  const bulletin = archiveReference ? archivedBulletin : liveBulletin;
  const archiveLabel = (time: string | null) => {
    const date = new Date(time || "");
    return Number.isFinite(date.getTime()) ? `${archiveClock.format(date)} CAT` : "Unavailable";
  };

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
  const sunTone: ChainTone = xrayValue == null ? "off" : xrayValue >= 1e-4 ? "alert" : xrayValue >= 1e-5 ? "watch" : "ok";
  const windTone: ChainTone = speed == null ? "off" : speed.latest.value >= 700 ? "alert" : speed.latest.value >= 500 ? "watch" : "ok";
  const imfTone: ChainTone = bz == null ? "off" : bz.latest.value <= -10 ? "alert" : bz.latest.value < 0 ? "watch" : "ok";
  const stormTone: ChainTone = kpValue == null && dstValue == null
    ? "off"
    : (kpValue != null && kpValue >= 5) || (dstValue != null && dstValue <= -50)
      ? "alert"
      : (kpValue != null && kpValue >= 4) || (dstValue != null && dstValue <= -30)
        ? "watch"
        : "ok";
  const earthTone: ChainTone = vtecValue == null && s4Value == null
    ? "off"
    : s4Value != null && s4Value >= 0.5
      ? "alert"
      : s4Value != null && s4Value >= 0.3
        ? "watch"
        : "ok";
  const illustratedSteps = [
    {
      kind: "sun" as const,
      accent: styles.stepSun,
      tone: sunTone,
      title: "Solar flare and X-rays",
      value: xrayValue != null ? `${number(xrayValue)} W/m²` : "—",
      detail: xrayValue != null ? "GOES 0.1–0.8 nm" : "No fresh X-ray sample",
      text: "X-rays reach Earth in about eight minutes and ionise the sunlit lower ionosphere. Strong flares can absorb HF radio; local TEC and S4 must be checked separately.",
    },
    {
      kind: "wind" as const,
      accent: styles.stepWind,
      tone: windTone,
      title: "Solar wind at L1",
      value: speed ? `${number(speed.latest.value)} km/s` : "—",
      detail: speed ? trendOf(speed, "km/s") : "No fresh solar-wind speed",
      text: "Speed, density and pressure describe the plasma approaching Earth. A faster stream does not by itself prove a geomagnetic storm; the IMF and geospace response determine coupling.",
    },
    {
      kind: "imf" as const,
      accent: styles.stepImf,
      tone: imfTone,
      title: "Magnetic coupling",
      value: bz ? `${number(bz.latest.value)} nT` : "—",
      detail: bz ? `Bz · ${trendOf(bz, "nT")}` : "No fresh IMF Bz sample",
      text: bz && bz.latest.value < 0
        ? "Southward Bz opens Earth’s magnetic field to the solar wind. Longer sustained southward intervals generally permit stronger energy transfer."
        : "Northward Bz limits dayside coupling. A later southward turn can change the geomagnetic response quickly.",
    },
    {
      kind: "storm" as const,
      accent: styles.stepStorm,
      tone: stormTone,
      title: "Geomagnetic response",
      value: kpValue != null || dstValue != null
        ? `Kp ${kpValue == null ? "—" : formatKpDisplay(kpValue)}`
        : "—",
      detail: dstValue == null ? "Dst unavailable" : `Dst ${number(dstValue)} nT`,
      text: "Kp measures planetary disturbance on a 3-hour scale. Dst tracks the ring current; more negative values indicate stronger storm-time magnetic disturbance.",
    },
    {
      kind: "earth" as const,
      accent: styles.stepEarth,
      tone: earthTone,
      title: "Zimbabwe ionosphere",
      value: vtecValue == null ? "—" : `${number(vtecValue)} TECU`,
      detail: s4Value == null ? "S4 unavailable" : `S4 ${number(s4Value)}`,
      text: "TEC is the electron-column density affecting GNSS delay. S4 describes amplitude scintillation. Zimbabwe impacts are confirmed only when local observations change together with the driver conditions.",
    },
  ];
  const chainNodes = [
    { label: "Sun / flare", tone: sunTone },
    { label: "Solar wind", tone: windTone },
    { label: "IMF Bz", tone: imfTone },
    { label: "Magnetosphere · Kp / Dst", tone: stormTone },
    { label: "Zimbabwe · TEC / S4", tone: earthTone },
  ];
  const chainSignals: { tone: ChainTone; label: string; text: string }[] = [
    {
      tone: imfTone,
      label: "IMF Bz",
      text: bz?.latest.value != null
        ? bz.latest.value < 0
          ? "Southward IMF Bz favours energy transfer into the magnetosphere."
          : "Northward IMF Bz reduces dayside magnetic coupling."
        : "IMF Bz is unavailable, so magnetic coupling cannot be confirmed.",
    },
    {
      tone: stormTone,
      label: "Kp",
      text: kpValue != null
        ? kpValue >= 5
          ? `Kp ${formatKpDisplay(kpValue)} indicates a NOAA G-scale geomagnetic storm.`
          : `Kp ${formatKpDisplay(kpValue)} remains below the G1 storm threshold.`
        : "Kp is unavailable.",
    },
    {
      tone: stormTone,
      label: "Dst",
      text: dstValue != null
        ? dstValue <= -50
          ? `Dst ${number(dstValue)} nT indicates ring-current storm conditions.`
          : `Dst ${number(dstValue)} nT does not show a G1-strength ring-current disturbance.`
        : "Dst is unavailable.",
    },
    {
      tone: earthTone,
      label: "Local GNSS",
      text: vtecValue != null || s4Value != null
        ? `${vtecValue != null ? `Zimbabwe VTEC ${number(vtecValue)} TECU` : "Zimbabwe VTEC unavailable"}${s4Value != null ? `; S4 ${number(s4Value)}` : "; S4 unavailable"}. Confirm local impact from these observations.`
        : "Zimbabwe TEC and S4 are unavailable, so a local GNSS impact cannot be confirmed.",
    },
  ];
  const flares = (solar?.donki_flares ?? []).flatMap(row => {
    const peak = readFlarePeak(row, true);
    return peak && peak.peakMs > now - HOUR && peak.peakMs <= now ? [peak] : [];
  }).sort((a, b) => b.peakMs - a.peakMs);

  const outlookBlock = <ForecastGraphics days={outlook} now={now} loading={loadingOutlook} />;

  return <div role="tabpanel" aria-label="Space Weather News" className={styles.newsPanel}>
    <div className={styles.audienceBar} role="group" aria-label="News audience">
      <div className={styles.audienceToggle}>
        <button
          type="button"
          className={`btn ${styles.audienceBtn} ${audience === "public" ? styles.audienceActive : ""}`}
          aria-pressed={audience === "public"}
          onClick={() => setAudience("public")}
        >
          Public news
        </button>
        <button
          type="button"
          className={`btn ${styles.audienceBtn} ${audience === "engineers" ? styles.audienceActive : ""}`}
          aria-pressed={audience === "engineers"}
          onClick={() => setAudience("engineers")}
        >
          Engineers
        </button>
      </div>
      {audience === "engineers" && !!archiveItems.length && (
        <label className={styles.archiveLabel}>
          Published archive
          <select
            value={archiveReference}
            onChange={event => {
              setArchivedBulletin(null);
              setBulletinStatus("");
              setArchiveReference(event.target.value);
            }}
          >
            <option value="">Live analysis</option>
            {archiveItems.map(record => (
              <option key={record.id} value={record.id}>
                {archiveLabel(record.issued_utc)} · {record.headline}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>

    {audience === "public" && <PublicNews
      renderForecast={days => <ForecastGraphics days={days} now={now} loading={loadingOutlook} />}
      solarFeed={solar} current={current} days={outlook} data={liveBulletin} archive={newsStories} status={bulletinStatus} loading={bulletinLoading} stations={newsStations} now={now} />}
    {audience === "engineers" && (
      <>
        <DeferredMount fallback={<ObservatoryLoading />}>
          <LiveSunEarthObservatory snapshot={observatory} fallbackVtec={liveMeanVtec ?? current?.mean_vtec ?? null} />
        </DeferredMount>
        {bulletin ? (
          <SpaceWeatherNewsArticle
            data={bulletin}
            outlookSlot={outlookBlock}
            archived={!!archiveReference}
            liveVtec={liveMeanVtec ?? current?.mean_vtec ?? null}
            liveBz={latest("IMF Bz") ?? solar?.solar_wind?.bz ?? null}
            liveDst={latest("Kyoto Dst") ?? current?.dst ?? null}
          />
        ) : (
          <section className={`card ${styles.pastHour}`}>
            <SwSectionBanner title="ZINGSA Space Weather News" tone="off" meta={<span>Loading</span>} />
            <p role="status">{bulletinStatus || "Loading space weather news…"}</p>
          </section>
        )}
        <HourlyScienceBulletin
          bulletin={bulletin}
          status={bulletinStatus}
          hideArchivePicker
        />
    <section className={`card ${styles.pastHour}`}>
      <SwSectionBanner
        title="Past hour"
        tone={now > 0 ? "ok" : "off"}
        meta={now > 0 ? <span>{utc(now - HOUR)} to {utc(now)} UTC</span> : <span>Waiting for clock</span>}
      />
      <p className={styles.lead}>
        {speed ? `Solar wind speed ranged from ${number(speed.min)} to ${number(speed.max)} km/s and was most recently ${number(speed.latest.value)} km/s.` : "No solar wind speed samples in this hour."}
        {" "}{bz ? `IMF Bz ranged from ${number(bz.min)} to ${number(bz.max)} nT${bz.min < 0 ? ", with southward values during the hour" : ""}.` : "No IMF Bz samples in this hour."}
      </p>
      <div className={styles.chain} aria-label="Measured Sun to Zimbabwe space weather chain">
        {chainNodes.map((node, index) => <div className={styles.chainNode} key={node.label}>
          <span className={`${styles.chainPill} ${chainToneClass(node.tone)}`}>
            <i className={styles.chainDot} aria-hidden="true" />
            {node.label}
          </span>
          {index < chainNodes.length - 1 && <strong className={styles.chainArrow} aria-hidden="true">→</strong>}
        </div>)}
      </div>
      <div className={styles.chainSignals} aria-label="Coupling and impact signals">
        {chainSignals.map(signal => <article key={signal.label} className={`${styles.signalCard} ${chainToneClass(signal.tone)}`}>
          <header>
            <strong>{signal.label}</strong>
            <span>{chainToneLabel(signal.tone)}</span>
          </header>
          <p>{signal.text}</p>
        </article>)}
      </div>
      <div className={styles.illustratedChain} aria-label="Illustrated Sun to Zimbabwe explanation">
        {illustratedSteps.map((step, index) => <div className={styles.stepWrap} key={step.title}>
          <article className={`${styles.step} ${step.accent} ${chainToneClass(step.tone)}`}>
            <div className={styles.stepArt}>
              <ChainIllustration kind={step.kind} />
              <span className={styles.stepNumber}>0{index + 1}</span>
            </div>
            <div className={styles.stepBody}>
              <div className={styles.stepMeta}>
                <h4>{step.title}</h4>
                <span className={styles.stepBadge}>{chainToneLabel(step.tone)}</span>
              </div>
              <strong className={styles.stepValue}>{step.value}</strong>
              <small className={styles.stepDetail}>{step.detail}</small>
              <p>{step.text}</p>
            </div>
          </article>
          {index < illustratedSteps.length - 1 && <span className={styles.stepArrow} aria-hidden="true">→</span>}
        </div>)}
      </div>
      <p className={styles.flareNote}>{flares.length
        ? `Cataloged flare peaks · ${flares.map(flare => `${flare.classText} at ${utc(flare.peakMs)} UTC`).join(" · ")}`
        : "No cataloged flare peaks available for this hour."}</p>
      <div className={styles.tableWrap}>
        <table className={styles.pastTable}>
          <thead>
            <tr>
              <th scope="col">Parameter</th>
              <th scope="col">Latest in hour</th>
              <th scope="col">Range</th>
              <th scope="col">Change</th>
            </tr>
          </thead>
          <tbody>{readings.map(({ label, unit, reading }) => {
            const trend = reading ? trendMeta(reading, unit) : null;
            return <tr key={label}>
              <th scope="row"><span className={styles.paramLabel}>{label}</span></th>
              {reading && trend ? <>
                <td>
                  <div className={styles.latestCell}>
                    <strong className={styles.latestValue}>{number(reading.latest.value)}{unit ? ` ${unit}` : ""}</strong>
                    <span className={styles.latestTime}>{utc(reading.latest.time).slice(11)} UTC</span>
                  </div>
                </td>
                <td>
                  <span className={styles.rangeCell}>{number(reading.min)} to {number(reading.max)}{unit ? ` ${unit}` : ""}</span>
                </td>
                <td>
                  <span className={`${styles.trend} ${trend.dir === "up" ? styles.trendUp : trend.dir === "down" ? styles.trendDown : styles.trendFlat}`}>
                    <span className={styles.trendArrow} aria-hidden="true">{trend.dir === "up" ? "↑" : trend.dir === "down" ? "↓" : "→"}</span>
                    <span className={styles.trendLabel}>{trend.label}</span>
                    {trend.delta && <span className={styles.trendDelta}>{trend.delta}</span>}
                  </span>
                </td>
              </> : <td colSpan={3} className={styles.emptyCell}>No samples in this hour</td>}
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="sw-supporting-text">Change compares the first and last available sample in the hour. Sources include NOAA SWPC, Kyoto Dst, NASA DONKI and ZINGSA CORS.</p>
    </section>

    {outlookBlock}

    <SolarWindExplainer monitor={monitor} now={now} ekfPoints={ekfStatus?.series.kp?.points ?? []} />
      </>
    )}
  </div>;
}
