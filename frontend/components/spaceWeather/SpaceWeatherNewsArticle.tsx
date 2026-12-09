"use client";

import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { HourlyScience, SeriesPoint, SolarGalleryImage } from "@/lib/hourlyScience";
import { utcTimeAxisProps } from "@/lib/chartTimeAxis";
import {
  analyzeDstTimeline,
  analyzeKpTimeline,
  analyzeSolarWindTimeline,
  analyzeTecTimeline,
  crossRelateImfToOtherGraphs,
} from "@/lib/dashboardChartAnalysis";
import { loadLineChart } from "@/lib/loadLineChart";
import type { ChartAnalysisBlock } from "@/lib/multiSourceChartAnalysis";
import { PUBLIC_SITE_ORIGIN, whatsAppShareUrl } from "@/lib/advisoryShare";
import { archiveFigureFreeze, newsSnapshotSpecs, renderNewsSnapshotPng, type NewsSnapshotKind } from "@/lib/newsSnapshot";
import { resolvePublicArticle } from "@/lib/publicNewsArticle";
import { safeClipboardWrite } from "@/lib/safeClipboard";
import {
  buildSolarWindEducationalAnnotations,
  SOLAR_WIND_EDU_TEXT,
  type SolarWindEduKey,
  type SolarWindEducationalAnnotations,
} from "@/lib/solarWindEducationalAnnotations";
import { dstColor, formatVtecDisplay, imfBzColor, solarWindColor, vtecColor } from "@/lib/spaceWeatherMetrics";
import { useAutoOpenOnView } from "@/lib/useAutoOpenOnView";
import type { TimelinePoint } from "@/lib/types";
import type { SpaceWeatherGraph } from "@/lib/api";
import ScienceArtwork, { type ScienceArtworkKind } from "../dashboard/ScienceArtwork";
import AnnotatedSolarDisk from "./AnnotatedSolarDisk";
import FlareAnnotatedSolarDisk from "./FlareAnnotatedSolarDisk";
import LiveRadioBlackout from "./LiveRadioBlackout";
import SunCoronalHoleExplain from "./SunCoronalHoleExplain";
import styles from "./SpaceWeatherNewsArticle.module.css";

const ChartAnalysisBox = dynamic(() => import("@/components/dashboard/ChartAnalysisBox"), { ssr: false });

const ZimbabweIonoTecMaps = dynamic(() => import("./ZimbabweIonoTecMaps"), {
  ssr: false,
  loading: () => <p role="status">Loading measured TEC maps…</p>,
});

function useNarrowViewport(query = "(max-width: 640px)") {
  return useSyncExternalStore(
    onStoreChange => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onStoreChange);
      return () => media.removeEventListener("change", onStoreChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

const LineChart = dynamic(() => loadLineChart().then(module => module.default), { ssr: false });
const NEWS_PATH = "/space-weather/?tab=news";
const NEWS_URL = `${PUBLIC_SITE_ORIGIN}${NEWS_PATH}`;

const IMPACT_ARTWORK_BY_TITLE = [
  [/^mobile phones\b/i, "navigation"],
  [/^surveyors\b/i, "surveying"],
  [/^farmers\b/i, "agriculture"],
  [/^mining\b/i, "construction"],
  [/^electricity\b/i, "electricity"],
  [/^telecommunications\b/i, "telecom"],
  [/^aviation\b/i, "flight"],
] as const satisfies readonly (readonly [RegExp, ScienceArtworkKind])[];

const IMPACT_ARTWORK_BY_ICON = {
  survey: "surveying",
  agriculture: "agriculture",
  power: "electricity",
  aviation: "flight",
  mobile: "navigation",
  construction: "construction",
  telecom: "telecom",
  navigation: "navigation",
  surveying: "surveying",
  electricity: "electricity",
  flight: "flight",
} as const satisfies Record<string, ScienceArtworkKind>;

const SERIES_META: Record<string, { label: string; unit: string; color: string; low?: boolean; eduKey?: SolarWindEduKey }> = {
  speed: { label: "Solar wind speed", unit: "km/s", color: "#eab308", eduKey: "speed" },
  density: { label: "Proton density", unit: "cm⁻³", color: "#38bdf8", eduKey: "density" },
  temperature: { label: "Proton temperature", unit: "K", color: "#22c55e", eduKey: "temperature" },
  proton_10: { label: "GOES protons ≥10 MeV", unit: "pfu", color: "#f472b6", eduKey: "proton" },
  bz: { label: "Magnetic field Bz", unit: "nT", color: "#ef4444", low: true, eduKey: "bz" },
  bt: { label: "Magnetic field Bt", unit: "nT", color: "#f8fafc" },
  kp: { label: "Observed Kp", unit: "Kp", color: "#22c55e" },
  dst: { label: "Kyoto Dst", unit: "nT", color: "#34d399", low: true },
  vtec: { label: "Recorded network TEC series", unit: "TECU", color: "#60a5fa" },
};

function formatNumber(value: number | null | undefined, digits = 2) {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value !== 0 && (Math.abs(value) < 0.01 || Math.abs(value) >= 100_000)) return value.toExponential(2);
  return value.toLocaleString("en-GB", { maximumFractionDigits: digits });
}

const DEFAULT_NEWS_SLOTS_CAT = ["08:00", "10:00", "13:00", "14:00", "16:00", "17:00"];
const SPECIAL_NEWS_SLOTS_CAT = ["10:00", "14:00", "16:00"];

function newsSlotsCat(data: HourlyScience) {
  const slots = (data.publish_slots_cat ?? []).map(item => item.trim()).filter(Boolean);
  // Include specialty editions alongside News2 slots.
  const merged = slots.length ? [...slots] : [...DEFAULT_NEWS_SLOTS_CAT];
  for (const special of SPECIAL_NEWS_SLOTS_CAT) {
    if (!merged.includes(special)) {
      merged.push(special);
      merged.sort();
    }
  }
  return merged;
}

function nextEditionCat(periodEnd: string, slots: string[]) {
  const endMs = Date.parse(periodEnd);
  if (!Number.isFinite(endMs) || !slots.length) return null;
  const local = new Date(endMs + 2 * 60 * 60 * 1000); // CAT = UTC+2
  const minutesNow = local.getUTCHours() * 60 + local.getUTCMinutes();
  const parsed = slots.flatMap(slot => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(slot);
    if (!match) return [];
    return [{ label: `${match[1].padStart(2, "0")}:${match[2]}`, minutes: Number(match[1]) * 60 + Number(match[2]) }];
  }).sort((a, b) => a.minutes - b.minutes);
  if (!parsed.length) return null;
  const upcoming = parsed.find(slot => slot.minutes > minutesNow) ?? parsed[0];
  const dayOffset = upcoming.minutes > minutesNow ? 0 : 1;
  const stamp = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + dayOffset, 0, upcoming.minutes));
  const day = stamp.getUTCDate().toString().padStart(2, "0");
  const month = stamp.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  const year = stamp.getUTCFullYear();
  return `${day} ${month} ${year}, ${upcoming.label} CAT`;
}

function sentenceCaseHeadline(text: string) {
  const clean = text.trim().replace(/\s+/g, " ");
  if (!clean) return clean;
  if (clean !== clean.toUpperCase()) return clean.charAt(0).toUpperCase() + clean.slice(1);
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

function parseSeries(points: SeriesPoint[] | undefined) {
  return (points ?? []).flatMap(point => {
    const time = Date.parse(point.t);
    return Number.isFinite(time) && Number.isFinite(point.v) ? [{ time, value: point.v }] : [];
  }).sort((a, b) => a.time - b.time);
}

function toTimelinePoints(samples: { time: number; value: number }[]): TimelinePoint[] {
  return samples.map((sample) => ({
    t: new Date(sample.time).toISOString(),
    v: sample.value,
  }));
}

const ASK_GRAPH_BY_SERIES: Partial<Record<string, SpaceWeatherGraph>> = {
  speed: "wind",
  bz: "bz",
  bt: "bz",
  dst: "dst",
  density: "pressure",
  temperature: "wind",
};

function seriesAnalysis(
  seriesKey: string,
  label: string,
  samples: { time: number; value: number }[],
  eduNote?: { caption: string } | null,
): ChartAnalysisBlock {
  const points = toTimelinePoints(samples);
  if (seriesKey === "speed") return analyzeSolarWindTimeline(points);
  if (seriesKey === "kp") return analyzeKpTimeline(points);
  if (seriesKey === "dst") return analyzeDstTimeline(points);
  if (seriesKey === "vtec") return analyzeTecTimeline(points);
  const peak = samples.reduce((best, sample) => (sample.value >= best.value ? sample : best), samples[0]);
  const trough = samples.reduce((best, sample) => (sample.value <= best.value ? sample : best), samples[0]);
  const latest = samples[samples.length - 1];
  if (seriesKey === "bz" || seriesKey === "bt") {
    return {
      lead: `What ${label} shows in this news window — cross-read solar wind speed, Kp/Dst and Zimbabwe TEC/S4.`,
      insights: crossRelateImfToOtherGraphs({
        mostSouthBz: seriesKey === "bz" ? trough.value : null,
        latestBz: seriesKey === "bz" ? latest.value : null,
        bzMinNtt: seriesKey === "bz" ? trough.value : null,
        bzLatestNtt: seriesKey === "bz" ? latest.value : null,
      }),
      bullets: [
        `${label} is plotted from measured NOAA samples in this bulletin window. Gaps stay empty.`,
        ...(eduNote?.caption ? [eduNote.caption] : []),
        seriesKey === "bz"
          ? `Most southward ${formatNumber(trough.value)} nT · latest ${formatNumber(latest.value)} nT.`
          : `Peak ${formatNumber(peak.value)} nT · latest ${formatNumber(latest.value)} nT.`,
      ],
    };
  }
  const bullets = [
    `${label} is plotted from measured NOAA / Kyoto samples in this bulletin window. Gaps stay empty.`,
  ];
  if (eduNote?.caption) bullets.push(eduNote.caption);
  bullets.push(
    `Peak ${formatNumber(peak.value)} at ${new Date(peak.time).toISOString().slice(0, 16).replace("T", " ")} UTC.`,
    `Latest ${formatNumber(latest.value)} at ${new Date(latest.time).toISOString().slice(0, 16).replace("T", " ")} UTC.`,
  );
  return {
    lead: `What ${label} shows in this news window. Cross-read GOES X-ray, L1 wind/Bz, Kp/Dst and Zimbabwe TEC/S4.`,
    insights: [
      "Chain for news charts: GOES M/X (Solar Activity) → this L1 / index series → Kp/Dst → Zimbabwe VTEC/S4 before a local GNSS sentence.",
    ],
    bullets,
  };
}

function SeriesChart({ seriesKey, points, overlay, edu }: {
  seriesKey: string;
  points: SeriesPoint[] | undefined;
  overlay?: SeriesPoint[] | undefined;
  edu?: SolarWindEducationalAnnotations;
}) {
  const meta = SERIES_META[seriesKey];
  const narrow = useNarrowViewport();
  const panelRef = useRef<HTMLElement | null>(null);
  const [explainOpen, setExplainOpen] = useState(false);
  const samples = useMemo(() => parseSeries(points), [points]);
  const overlaySamples = useMemo(() => parseSeries(overlay), [overlay]);
  const eduNote = meta?.eduKey ? edu?.byKey[meta.eduKey] : undefined;
  const analysis = useMemo(
    () => (meta && samples.length >= 2 ? seriesAnalysis(seriesKey, meta.label, samples, eduNote) : null),
    [eduNote, meta, samples, seriesKey],
  );
  const askGraph = ASK_GRAPH_BY_SERIES[seriesKey];
  const canExplain = Boolean(meta && samples.length >= 2 && analysis);

  useAutoOpenOnView(panelRef, explainOpen, setExplainOpen, { enabled: canExplain });

  if (!meta || samples.length < 2) return null;
  const domain = { min: samples[0].time, max: samples[samples.length - 1].time };
  const extreme = samples.reduce((best, sample) =>
    !best || (meta.low ? sample.value <= best.value : sample.value >= best.value) ? sample : best, samples[0]);
  const callout = eduNote?.callout ?? { x: extreme.time, y: extreme.value, color: meta.color, label: `${meta.low ? "Low" : "Peak"} ${formatNumber(extreme.value)} ${meta.unit}` };
  const badge = eduNote?.callout?.label
    ?? `${meta.low ? "Low" : "Peak"} ${formatNumber(extreme.value)} ${meta.unit}`;
  const overlayMap = new Map(overlaySamples.map(sample => [sample.time, sample.value]));
  const sheathMarkers = edu?.sheathTime != null
    ? [{ x: edu.sheathTime, label: SOLAR_WIND_EDU_TEXT.sheathMarker, color: "#38bdf8", highlighted: true }]
    : undefined;
  const shadeWindow = seriesKey === "proton_10"
    ? (edu?.protonRiseWindow ?? undefined)
    : (edu?.activityWindow ?? undefined);
  return (
    <article ref={panelRef} className={styles.chartPanel}>
      <header>
        <h4 style={{ color: meta.color }}>{meta.label}</h4>
        <span style={{ color: eduNote?.color ?? meta.color }}>{badge}</span>
      </header>
      <LineChart
        labels={samples.map(sample => new Date(sample.time).toISOString().slice(0, 16).replace("T", " "))}
        xValues={samples.map(sample => sample.time)}
        datasets={[
          {
            label: meta.label,
            color: meta.color,
            data: samples.map(sample => sample.value),
            fill: true,
            borderWidth: 2,
            spanGaps: seriesKey === "kp" ? 3 * 3_600_000 : seriesKey === "dst" ? 3_600_000 : 15 * 60_000,
          },
          ...(seriesKey === "bz" && overlayMap.size ? [{
            label: "Field strength Bt",
            color: "#f8fafc",
            data: samples.map(sample => overlayMap.get(sample.time) ?? null),
            dashed: true,
            borderWidth: 1.5,
            spanGaps: 15 * 60_000,
          }] : []),
        ]}
        thresholds={seriesKey === "bz" ? [
          { value: 0, label: "Northward above zero · southward below", color: "#94a3b8" },
          { value: -5, label: "Moderate opening", color: "#f97316" },
          { value: -10, label: "Strong/Severe", color: "#ef4444" },
        ] : seriesKey === "kp" ? [
          { value: 5, label: "G1 storm threshold", color: "#ff8c00", fillAbove: true },
        ] : seriesKey === "dst" ? [
          { value: -50, label: "Moderate disturbance", color: "#ff8c00" },
          { value: -100, label: "Intense disturbance", color: "#ef4444" },
        ] : undefined}
        pointCallout={callout}
        verticalMarkers={seriesKey === "proton_10" ? undefined : sheathMarkers}
        highlightedWindow={shadeWindow}
        height={narrow ? 260 : 380}
        yLabel={meta.unit}
        ySuggestedMin={seriesKey === "dst" ? -20 : seriesKey === "bz" ? -1 : undefined}
        ySuggestedMax={seriesKey === "dst" ? 25 : seriesKey === "bz" ? 1 : undefined}
        yMin={seriesKey === "dst" ? -20 : undefined}
        yMax={seriesKey === "dst" ? 25 : undefined}
        yAxisWidth={narrow ? 52 : 72}
        pointRadius={samples.length < 3 ? 3 : 0}
        preserveSamples
        {...utcTimeAxisProps(domain, { majorHours: 1 })}
      />
      <p className={styles.chartNote}>
        {eduNote ? (
          <strong style={{ color: eduNote.color }}>→ {eduNote.caption}. </strong>
        ) : null}
        Observed values only · solid line. Dashed companion series appear when both fields share timestamps.
      </p>
      <div className={styles.chartExplainBar}>
        <button
          type="button"
          className={styles.chartExplainBtn}
          aria-expanded={explainOpen}
          onClick={() => setExplainOpen((open) => !open)}
        >
          {explainOpen ? "Hide explanation" : "What does this graph mean?"}
        </button>
        {askGraph ? (
          <a
            className={styles.chartExplainBtn}
            href="/space-weather/?ask=1"
            onClick={(event) => {
              const handled = !window.dispatchEvent(new CustomEvent("space-weather:explain-graph", {
                detail: askGraph,
                cancelable: true,
              }));
              if (handled) event.preventDefault();
            }}
          >
            AskSpaceWeather AI
          </a>
        ) : null}
      </div>
      {explainOpen && analysis ? (
        <ChartAnalysisBox
          block={analysis}
          title="What does this graph mean?"
          afterLeadTitle="Scientific interpretation"
        />
      ) : null}
    </article>
  );
}

function Gallery({ images, failed, onFail }: {
  images: SolarGalleryImage[];
  failed: Set<string>;
  onFail: (url: string) => void;
}) {
  if (!images.length) return null;
  return (
    <div className={styles.gallery}>
      {images.map(image => {
        const src = failed.has(image.url) ? image.fallback_url : image.url;
        if (!src || failed.has(src)) return null;
        return (
          <figure className={styles.galleryItem} key={image.key}>
            {image.key === "aia193" ? (
              <AnnotatedSolarDisk
                src={src}
                alt={image.title}
                onError={() => onFail(src)}
              />
            ) : (
              <img
                src={src}
                alt={image.title}
                loading="lazy"
                onError={() => onFail(src)}
              />
            )}
            <figcaption>
              {image.key === "aia171" && (
                <span>Look for bright arcs over the Sun’s edge. These are loops of hot gas shaped by the Sun’s magnetic field. </span>
              )}
              {image.caption_public || image.title}
              {image.image_time ? ` · ${image.image_time}` : ""} · {image.credit || "NASA SDO / GSFC"}
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}

export default function SpaceWeatherNewsArticle({
  data,
  outlookSlot,
  archived = false,
  liveVtec,
  liveBz,
  liveDst,
}: {
  data: HourlyScience;
  outlookSlot?: ReactNode;
  archived?: boolean;
  liveVtec?: number | null;
  /** Live NOAA RTSW IMF Bz — same source as the dashboard IMF Bz card. */
  liveBz?: number | null;
  /** Live Kyoto / NOAA Dst — same source as the dashboard Dst card. */
  liveDst?: number | null;
}) {
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const [feedback, setFeedback] = useState("");
  const article = resolvePublicArticle(data, { archived });
  const highlights = article.highlights;
  const stationTec = data.station_tec;
  const tec = archived ? stationTec?.mean ?? null : liveVtec ?? null;
  const bzValue = archived
    ? highlights.bz_nT ?? null
    : liveBz ?? highlights.bz_nT ?? null;
  const dstValue = archived
    ? highlights.dst_nT ?? null
    : liveDst ?? highlights.dst_nT ?? null;
  const bzDirection = bzValue == null
    ? null
    : bzValue < 0
      ? "southward"
      : bzValue > 0
        ? "northward"
        : "near zero";
  const slotsCat = newsSlotsCat(data);
  const nextEdition = nextEditionCat(data.period_end, slotsCat) ?? article.next_update_cat;
  const headline = sentenceCaseHeadline(
    article.headline.replace(/^ZINGSA Space Weather News:\s*/i, "").trim() || article.headline,
  );
  const displayHeadline = headline.toLowerCase().startsWith("zingsa")
    ? headline
    : `ZINGSA Space Weather News: ${headline.charAt(0).toLowerCase()}${headline.slice(1)}`;
  const gallery = data.solar_gallery?.length
    ? data.solar_gallery
    : data.solar.aia193
      ? [{
          key: "aia193",
          title: data.solar.aia193.title || "AIA 193 Å",
          url: data.solar.aia193.url,
          image_time: data.solar.aia193.image_time,
          credit: "NASA SDO / GSFC",
          caption_public: "Earth-facing view of the Sun in extreme ultraviolet light.",
        } satisfies SolarGalleryImage]
      : [];
  const hero = gallery.find(image => image.key === "aia193") ?? gallery[0];
  const heroSrc = hero && !failed.has(hero.url) ? hero.url : hero?.fallback_url && !failed.has(hero.fallback_url) ? hero.fallback_url : null;
  const solarWindEdu = useMemo(() => buildSolarWindEducationalAnnotations({
    bz: parseSeries(data.series?.bz),
    density: parseSeries(data.series?.density),
    speed: parseSeries(data.series?.speed),
    temperature: parseSeries(data.series?.temperature),
    bt: parseSeries(data.series?.bt),
    proton: parseSeries(data.series?.proton_10),
  }), [data.series]);

  const markFailed = (url: string) => setFailed(previous => new Set(previous).add(url));
  const detailed = data.whatsapp_public_detailed || article.headline;
  const shortText = data.whatsapp_public_short || article.headline;
  const flash = data.whatsapp_flash || article.headline;
  const captions = (data.figure_plan ?? [])
    .map(item => `• ${item.caption_public}${item.observed_at ? ` (${item.observed_at})` : ""}`)
    .join("\n");
  const downloadSnapshot = async (kind: NewsSnapshotKind) => {
    try {
      const png = await renderNewsSnapshotPng(data, kind);
      const link = document.createElement("a");
      link.href = png;
      link.download = `zingsa-news-${kind}-${data.period_end.slice(0, 13).replace("T", "-")}.png`;
      link.click();
      setFeedback(`${kind} snapshot downloaded.`);
    } catch {
      setFeedback("Snapshot graphic could not be exported.");
    }
  };
  const downloadFreeze = async () => {
    const payload = JSON.stringify(archiveFigureFreeze(data), null, 2);
    const ok = await safeClipboardWrite(payload);
    if (ok) {
      setFeedback("Archived figure freeze JSON copied.");
      return;
    }
    const blob = new Blob([payload], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `zingsa-news-figures-${data.period_end.slice(0, 13).replace("T", "-")}.json`;
    link.click();
    setFeedback("Archived figure freeze JSON downloaded.");
  };

  const sectionChartNodes = (sectionId: string) => {
    const keys = (data.figure_plan ?? [])
      .filter(item => item.section_id === sectionId && item.figure_type === "line_chart")
      .flatMap(item => item.series_keys);
    const unique = [...new Set(keys)];
    return unique.flatMap(key => {
      if (parseSeries(data.series?.[key]).length < 2) return [];
      return [
        <SeriesChart
          key={key}
          seriesKey={key}
          points={data.series?.[key]}
          overlay={key === "bz" ? data.series?.bt : undefined}
          edu={solarWindEdu}
        />,
      ];
    });
  };

  return (
    <article className={styles.article} aria-label="ZINGSA Space Weather News public bulletin">
      <section className={styles.leadCard}>
        <header className={styles.brandBlock}>
          <p className={styles.brand}>{article.brand}</p>
          <p className={styles.tagline}>{article.tagline}</p>
          <ul className={styles.metaRow} aria-label="Bulletin timing">
            <li>
              <span className={styles.metaLabel}>Issued</span>
              <span>{article.published_cat}</span>
            </li>
            <li>
              <span className={styles.metaLabel}>Observation window</span>
              <span>{article.window_cat}</span>
            </li>
            <li>
              <span className={styles.metaLabel}>Daily editions</span>
              <span>{slotsCat.join(" · ")} CAT</span>
            </li>
            <li>
              <span className={styles.metaLabel}>Next edition</span>
              <span>{nextEdition}</span>
            </li>
            <li>
              <span className={styles.metaLabel}>Reading time</span>
              <span>About {article.reading_minutes} min</span>
            </li>
          </ul>
        </header>

        <div className={styles.leadTop}>
          <div className={styles.heroCopy}>
            {article.kicker.trim().toLowerCase() !== article.brand.trim().toLowerCase() && (
              <p className={styles.kicker}>{article.kicker}</p>
            )}
            <h2 className={styles.headline} data-news-headline>{displayHeadline}</h2>
            <p className={styles.lede}>{article.welcome}</p>
          </div>
          <div className={styles.statGrid} aria-label="Key observations">
            <article className={styles.stat}>
              <span>Solar wind speed</span>
              <strong className={styles.statValue} style={{ color: solarWindColor(highlights.solar_wind_speed_km_s ?? null) }}>
                {highlights.solar_wind_speed_km_s == null ? "Unavailable" : `${formatNumber(highlights.solar_wind_speed_km_s)} km/s`}
              </strong>
              <small>{highlights.solar_wind_speed_km_h != null
                ? `≈ ${highlights.solar_wind_speed_km_h.toLocaleString("en-GB", { maximumFractionDigits: 0 })} km/h`
                : "Hourly observation"}</small>
            </article>
            <article className={styles.stat}>
              <span>Magnetic field Bz</span>
              <strong className={styles.statValue} style={{ color: imfBzColor(bzValue) }}>
                {bzValue == null ? "Unavailable" : `${formatNumber(bzValue)} nT`}
              </strong>
              <small>
                {bzValue == null
                  ? "Direction unavailable"
                  : `${bzDirection}${!archived && liveBz != null ? " · Live NOAA SWPC RTSW" : ""}`}
              </small>
            </article>
            <article className={styles.stat}>
              <span>Kyoto Dst</span>
              <strong className={styles.statValue} style={{ color: dstColor(dstValue) }}>
                {dstValue == null ? "Unavailable" : `${formatNumber(dstValue)} nT`}
              </strong>
              <small>
                {!archived && liveDst != null
                  ? "Live NOAA / Kyoto Dst · global magnetic disturbance"
                  : "Global magnetic disturbance"}
              </small>
            </article>
            <article className={styles.stat}>
              <span>{archived ? "Reporting-station TEC" : "Zimbabwe ionosphere TEC"}</span>
              <strong className={styles.statValue} style={{ color: vtecColor(tec) }}>
                {tec != null && Number.isFinite(tec) ? formatVtecDisplay(tec) : "No verified reading"}
              </strong>
              <small>
                {!archived
                  ? "Live ZINGSA CORS VTEC · current value, not bulletin-hour average"
                  : stationTec?.stations
                    ? `${stationTec.stations} reporting stations · newest sample ${formatNumber(stationTec.freshness_minutes)} min before bulletin`
                    : data.local?.station_tec_feed_available === false
                      ? "Station data could not be loaded for this bulletin"
                      : stationTec
                        ? "No quality-screened station samples in this bulletin window"
                        : "This bulletin has no station-level TEC record"}
              </small>
            </article>
          </div>
          {(heroSrc || !archived) && (
            <figure className={styles.heroMedia}>
              {(hero?.key ?? "aia193") === "aia193" || !archived ? (
                <AnnotatedSolarDisk
                  src={heroSrc || "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg"}
                  alt={hero?.title || "Earth-facing Sun"}
                  liveLatest={!archived}
                  priority
                  onError={() => heroSrc && markFailed(heroSrc)}
                />
              ) : (
                <img
                  src={heroSrc!}
                  alt={hero?.title || "Earth-facing Sun"}
                  loading="lazy"
                  onError={() => heroSrc && markFailed(heroSrc)}
                />
              )}
              <figcaption>
                {(hero?.key ?? "aia193") === "aia193" || !archived
                  ? `Annotated AIA 193 Å · ${archived ? (hero?.image_time || "frame time on image") : "latest NASA SDO quicklook"} · ${hero?.credit || "NASA SDO / GSFC"}`
                  : `${hero?.caption_public || hero?.title}${hero?.image_time ? ` · ${hero.image_time}` : ""} · ${hero?.credit || "NASA SDO / GSFC"}`}
              </figcaption>
            </figure>
          )}
        </div>
      </section>

      {article.sections.filter(section => section.id !== "welcome").map(section => {
        const chartNodes =
          section.id === "solar_wind" || section.id === "magnetic_shield" || section.id === "geomagnetic" || section.id === "zimbabwe"
            ? sectionChartNodes(section.id)
            : [];
        const hasCharts = chartNodes.length > 0;
        const outlookDay = data.forecast?.[0] ?? null;
        const outlookPoints = section.id === "outlook"
          ? section.paragraphs.filter((paragraph, index) =>
              index === 0 || !/NOAA outlook|forecast peak Kp/i.test(paragraph))
          : [];
        return (
        <section className={styles.section} key={section.id} id={`news-${section.id}`}>
          <h3 className={styles.sectionTitle}>{section.title}</h3>
          {section.id === "outlook" ? (
            <div className={styles.outlookLayout}>
              {outlookPoints[0] && <p className={styles.outlookLead}>{outlookPoints[0]}</p>}
              {outlookDay && (
                <div className={styles.outlookMetrics} aria-label="NOAA forecast highlights">
                  <article className={styles.stat}>
                    <span>Forecast peak Kp</span>
                    <strong className={styles.statValue}>{formatNumber(outlookDay.max_kp)}</strong>
                    <small>NOAA · {outlookDay.date}</small>
                  </article>
                  <article className={styles.stat}>
                    <span>R1–R2 probability</span>
                    <strong className={styles.statValue}>
                      {outlookDay.r1_r2_percent != null ? `${formatNumber(outlookDay.r1_r2_percent, 0)}%` : "—"}
                    </strong>
                    <small>Radio blackout chance</small>
                  </article>
                  <article className={styles.stat}>
                    <span>S1+ probability</span>
                    <strong className={styles.statValue}>
                      {outlookDay.s1_percent != null ? `${formatNumber(outlookDay.s1_percent, 0)}%` : "—"}
                    </strong>
                    <small>Solar radiation storm chance</small>
                  </article>
                </div>
              )}
              <div className={styles.outlookPoints}>
                {outlookPoints.slice(1).map(point => (
                  <article className={styles.outlookPoint} key={point}>
                    <p>{point}</p>
                  </article>
                ))}
              </div>
              {outlookSlot && <div className={styles.outlookEmbed}>{outlookSlot}</div>}
            </div>
          ) : (
            <div className={styles.sectionBody}>
              <div className={styles.sectionCopy}>
                {section.id !== "impacts" && section.paragraphs.map((paragraph, index) =>
                  section.id === "monitoring" && index > 0
                    ? null
                    : <p key={`${section.id}-${index}`}>{paragraph}</p>)}
                {section.id === "monitoring" && (
                  <ul>
                    {section.paragraphs.slice(1).map(item => <li key={item}>{item}</li>)}
                  </ul>
                )}
                {section.id === "zimbabwe" && (
                  <div className={styles.regional} aria-label="Regional reporting-station TEC averages">
                    {data.regional_tec.map(region => (
                      <article className={styles.stat} key={region.region}>
                        <span>{region.region} Zimbabwe</span>
                        <strong className={styles.statValue} style={{ color: vtecColor(region.mean ?? null) }}>
                          {region.mean == null ? "No data" : `${formatNumber(region.mean)} TECU`}
                        </strong>
                        <small>
                          {region.stations} station{region.stations === 1 ? "" : "s"}
                        </small>
                        {!!region.reference_stations && region.previous_day_mean != null && (
                          <small>
                            Same CAT hour yesterday · {region.reference_stations} matched stations<br />
                            {formatNumber(region.matched_current_mean)} now · {formatNumber(region.previous_day_mean)} yesterday (TECU)
                          </small>
                        )}
                      </article>
                    ))}
                  </div>
                )}
                {/* Charts sit directly under the copy — fills the empty column space. */}
                {hasCharts && <div className={styles.charts}>{chartNodes}</div>}
              </div>
            </div>
          )}
          {section.id === "sun" && (
            <>
              <div className={styles.sunVisuals}>
                {(!archived || (heroSrc && (hero?.key ?? "aia193") === "aia193")) && (
                  <SunCoronalHoleExplain>
                  <figure className={styles.featuredSolar}>
                    <AnnotatedSolarDisk
                      src={heroSrc || "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg"}
                      alt={hero?.title || "Annotated Earth-facing Sun AIA 193 Å"}
                      liveLatest={!archived}
                      onError={() => heroSrc && markFailed(heroSrc)}
                    />
                    <figcaption>
                      Annotated AIA 193 Å — blue outlines mark candidate coronal holes
                      {!archived ? "; blue numbers are current NOAA active regions" : ""}.
                      {archived && hero?.image_time ? ` · ${hero.image_time}` : " · latest NASA SDO quicklook"}
                      {" · "}{hero?.credit || "NASA SDO / GSFC"}
                    </figcaption>
                  </figure>
                  </SunCoronalHoleExplain>
                )}
                <div className={styles.sunFlareChart} aria-label="NASA SDO sun with annotated flare source regions">
                  <FlareAnnotatedSolarDisk periodEnd={data.period_end} />
                  <p className={styles.chartNote}>
                    AIA 131 Å flare channel from NASA SDO. White callouts mark NOAA-reported flare class,
                    active region, peak UTC time, and date at the approximate disk location.
                  </p>
                </div>
              </div>
              {!archived && <LiveRadioBlackout />}
              <Gallery
                images={gallery.filter(image => image.key !== "aia193")}
                failed={failed}
                onFail={markFailed}
              />
              <div className={styles.arrival} aria-label="Educational arrival times">
                {article.arrival_times.map(item => (
                  <article className={styles.arrivalCard} key={item.title}>
                    <strong>{item.title}</strong>
                    <em>{item.duration}</em>
                    <p>{item.note}</p>
                  </article>
                ))}
              </div>
            </>
          )}
          {section.id === "zimbabwe" && !archived && (
            <div className={styles.mapEmbed}>
              <ZimbabweIonoTecMaps />
              <p className={styles.chartNote}>
                Warmer colours show higher electron content and cooler colours show lower values. The red line is Zimbabwe’s border. The maps use a grid, while the bulletin mean comes from reporting stations.{" "}
                <a href="/tec-heatmap/">Open the full TEC heatmap</a>.
              </p>
            </div>
          )}
          {section.id === "impacts" && section.cards && (
            <div className={styles.impactGrid}>
              {section.cards.map((card) => (
                <article
                  className={styles.impactCard}
                  key={card.title}
                  style={{ ["--impact-accent" as string]: card.accent || "#4dbbff" }}
                >
                  <div className={styles.impactArtwork}>
                    <ScienceArtwork kind={
                      IMPACT_ARTWORK_BY_TITLE.find(([title]) => title.test(card.title.trim()))?.[1]
                      ?? (card.icon && IMPACT_ARTWORK_BY_ICON[card.icon])
                      ?? "satellite"
                    } />
                  </div>
                  <div className={styles.impactCopy}>
                    {card.kicker && <span className={styles.impactKicker}>{card.kicker}</span>}
                    <h4>{card.title}</h4>
                    <p>{card.body}</p>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
        );
      })}

      <section className={styles.section} aria-label="Did you know">
        <h3 className={styles.sectionTitle}>Did you know?</h3>
        <article className={styles.factCard}>
          <strong>{article.did_you_know.title}</strong>
          <p>{article.did_you_know.body}</p>
        </article>
      </section>

      {data.remote_media?.note && <p className={styles.remoteNote}>{data.remote_media.note}</p>}

      <div className={styles.actions}>
        <button type="button" className="btn" onClick={async () => setFeedback(await safeClipboardWrite(detailed) ? "Public WhatsApp news copied." : "Clipboard unavailable.")}>
          Copy WhatsApp news
        </button>
        <button type="button" className="btn" onClick={async () => setFeedback(await safeClipboardWrite(shortText) ? "Short WhatsApp news copied." : "Clipboard unavailable.")}>
          Copy short WhatsApp
        </button>
        <button type="button" className="btn" onClick={async () => setFeedback(await safeClipboardWrite(flash) ? "News flash copied." : "Clipboard unavailable.")}>
          Copy news flash
        </button>
        <button type="button" className="btn" onClick={async () => setFeedback(await safeClipboardWrite(captions || "No figure captions available.") ? "Figure captions copied." : "Clipboard unavailable.")}>
          Copy figure captions
        </button>
        <button type="button" className="btn" onClick={async () => setFeedback(await safeClipboardWrite(data.video_narration || article.welcome) ? "Video narration copied." : "Clipboard unavailable.")}>
          Copy video narration ({article.reading_minutes} min)
        </button>
        {newsSnapshotSpecs(data).map(spec => (
          <button key={spec.id} type="button" className="btn" onClick={() => void downloadSnapshot(spec.id)}>
            Download {spec.id} PNG
          </button>
        ))}
        <button type="button" className="btn" onClick={() => void downloadFreeze()}>
          Export figure freeze
        </button>
        <a className="btn" href={whatsAppShareUrl(detailed)} target="_blank" rel="noreferrer">Share via WhatsApp</a>
        <a className="btn" href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(NEWS_URL)}`} target="_blank" rel="noreferrer">Share via Facebook</a>
        {feedback && <span role="status">{feedback}</span>}
      </div>

      <footer className={styles.footer}>
        <strong>{article.footer}</strong>
        <p>{article.tagline}</p>
        <p><a href={NEWS_URL}>Access live ZINGSA Space Weather information</a></p>
      </footer>
    </article>
  );
}
