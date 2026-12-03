"use client";

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { HourlyScience, SeriesPoint, SolarGalleryImage } from "@/lib/hourlyScience";
import { utcTimeAxisProps } from "@/lib/chartTimeAxis";
import { loadLineChart } from "@/lib/loadLineChart";
import { PUBLIC_SITE_ORIGIN, whatsAppShareUrl } from "@/lib/advisoryShare";
import { archiveFigureFreeze, newsSnapshotSpecs, renderNewsSnapshotPng, type NewsSnapshotKind } from "@/lib/newsSnapshot";
import { resolvePublicArticle } from "@/lib/publicNewsArticle";
import { safeClipboardWrite } from "@/lib/safeClipboard";
import { dstColor, imfBzColor, solarWindColor, vtecColor } from "@/lib/spaceWeatherMetrics";
import ScienceArtwork, { type ScienceArtworkKind } from "../dashboard/ScienceArtwork";
import AnnotatedSolarDisk from "./AnnotatedSolarDisk";
import RegionalTecBandMap from "./RegionalTecBandMap";
import ZimbabweIonoTecMaps from "./ZimbabweIonoTecMaps";
import styles from "./SpaceWeatherNewsArticle.module.css";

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

const IMPACT_ARTWORK = [
  "satellite", "farm", "grid", "radio", "mobile",
] as const satisfies readonly ScienceArtworkKind[];

const IMPACT_ARTWORK_BY_ICON = {
  survey: "satellite",
  agriculture: "farm",
  power: "grid",
  aviation: "radio",
  mobile: "mobile",
} as const satisfies Record<string, ScienceArtworkKind>;

const SERIES_META: Record<string, { label: string; unit: string; color: string; low?: boolean }> = {
  speed: { label: "Solar wind speed", unit: "km/s", color: "#eab308" },
  density: { label: "Proton density", unit: "cm⁻³", color: "#38bdf8" },
  bz: { label: "Magnetic field Bz", unit: "nT", color: "#ef4444", low: true },
  bt: { label: "Magnetic field Bt", unit: "nT", color: "#f8fafc" },
  kp: { label: "Observed Kp", unit: "Kp", color: "#22c55e" },
  dst: { label: "Kyoto Dst", unit: "nT", color: "#34d399", low: true },
  vtec: { label: "Zimbabwe mean VTEC", unit: "TECU", color: "#60a5fa" },
};

function formatNumber(value: number | null | undefined, digits = 2) {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value !== 0 && (Math.abs(value) < 0.01 || Math.abs(value) >= 100_000)) return value.toExponential(2);
  return value.toLocaleString("en-GB", { maximumFractionDigits: digits });
}

function parseSeries(points: SeriesPoint[] | undefined) {
  return (points ?? []).flatMap(point => {
    const time = Date.parse(point.t);
    return Number.isFinite(time) && Number.isFinite(point.v) ? [{ time, value: point.v }] : [];
  }).sort((a, b) => a.time - b.time);
}

function SeriesChart({ seriesKey, points, overlay }: {
  seriesKey: string;
  points: SeriesPoint[] | undefined;
  overlay?: SeriesPoint[] | undefined;
}) {
  const meta = SERIES_META[seriesKey];
  const narrow = useNarrowViewport();
  const samples = useMemo(() => parseSeries(points), [points]);
  const overlaySamples = useMemo(() => parseSeries(overlay), [overlay]);
  if (!meta || samples.length < 2) return null;
  const domain = { min: samples[0].time, max: samples[samples.length - 1].time };
  const extreme = samples.reduce((best, sample) =>
    !best || (meta.low ? sample.value <= best.value : sample.value >= best.value) ? sample : best, samples[0]);
  const label = `${meta.low ? "Low" : "Peak"} ${formatNumber(extreme.value)} ${meta.unit}`;
  const overlayMap = new Map(overlaySamples.map(sample => [sample.time, sample.value]));
  return (
    <article className={styles.chartPanel}>
      <header>
        <h4 style={{ color: meta.color }}>{meta.label}</h4>
        <span style={{ color: meta.color }}>{label}</span>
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
        pointCallout={{ x: extreme.time, y: extreme.value, color: meta.color, label }}
        height={narrow ? 200 : 260}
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
      <p className={styles.chartNote}>Observed values only · solid line. Dashed companion series appear when both fields share timestamps.</p>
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
}: {
  data: HourlyScience;
  outlookSlot?: ReactNode;
  archived?: boolean;
}) {
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const [feedback, setFeedback] = useState("");
  const article = resolvePublicArticle(data, { archived });
  const highlights = article.highlights;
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

  const sectionCharts = (sectionId: string) => {
    const keys = (data.figure_plan ?? [])
      .filter(item => item.section_id === sectionId && item.figure_type === "line_chart")
      .flatMap(item => item.series_keys);
    const unique = [...new Set(keys)];
    if (!unique.length) return null;
    return (
      <div className={styles.charts}>
        {unique.map(key => (
          <SeriesChart
            key={key}
            seriesKey={key}
            points={data.series?.[key]}
            overlay={key === "bz" ? data.series?.bt : undefined}
          />
        ))}
      </div>
    );
  };

  return (
    <article className={styles.article} aria-label="ZINGSA Space Weather News public bulletin">
      <section className={styles.leadCard}>
        <header className={styles.brandBlock}>
          <p className={styles.brand}>{article.brand}</p>
          <p className={styles.tagline}>{article.tagline}</p>
          <ul className={styles.metaRow} aria-label="Bulletin timing">
            <li>{article.published_cat}</li>
            <li>Observation window {article.window_cat}</li>
            <li>Next update {article.next_update_cat}</li>
            <li>About {article.reading_minutes} min read</li>
          </ul>
        </header>

        <div className={styles.leadTop}>
          <div className={styles.heroCopy}>
            <p className={styles.kicker}>{article.kicker}</p>
            <h2 className={styles.headline}>{article.headline}</h2>
            <p className={styles.lede}>{article.welcome}</p>
          </div>
          {heroSrc && (
            <figure className={styles.heroMedia}>
              {(hero?.key ?? "aia193") === "aia193" ? (
                <AnnotatedSolarDisk
                  src={heroSrc}
                  alt={hero?.title || "Earth-facing Sun"}
                  onError={() => markFailed(heroSrc)}
                />
              ) : (
                <img
                  src={heroSrc}
                  alt={hero?.title || "Earth-facing Sun"}
                  loading="lazy"
                  onError={() => markFailed(heroSrc)}
                />
              )}
              <figcaption>
                {hero?.caption_public || hero?.title}
                {hero?.image_time ? ` · ${hero.image_time}` : ""} · {hero?.credit || "NASA SDO / GSFC"}
              </figcaption>
            </figure>
          )}
          <div className={styles.statGrid} aria-label="Key observations">
            <article className={styles.stat}>
              <span>Solar wind speed</span>
              <strong className={styles.statValue} style={{ color: solarWindColor(highlights.solar_wind_speed_km_s ?? null) }}>
                {formatNumber(highlights.solar_wind_speed_km_s)} km/s
              </strong>
              <small>{highlights.solar_wind_speed_km_h != null ? `≈ ${formatNumber(highlights.solar_wind_speed_km_h, 0)} km/h` : "Hourly observation"}</small>
            </article>
            <article className={styles.stat}>
              <span>Magnetic field Bz</span>
              <strong className={styles.statValue} style={{ color: imfBzColor(highlights.bz_nT ?? null) }}>
                {formatNumber(highlights.bz_nT)} nT
              </strong>
              <small>{highlights.bz_direction ?? "Direction unavailable"}</small>
            </article>
            <article className={styles.stat}>
              <span>Kyoto Dst</span>
              <strong className={styles.statValue} style={{ color: dstColor(highlights.dst_nT ?? null) }}>
                {formatNumber(highlights.dst_nT)} nT
              </strong>
              <small>Global magnetic disturbance</small>
            </article>
            <article className={styles.stat}>
              <span>Zimbabwe VTEC</span>
              <strong className={styles.statValue} style={{ color: vtecColor(highlights.vtec_tecu ?? null) }}>
                {formatNumber(highlights.vtec_tecu)} TECU
              </strong>
              <small>
                {highlights.gps_l1_delay_m != null
                  ? `≈ ${formatNumber(highlights.gps_l1_delay_m)} m vertical L1 delay`
                  : "Ionospheric electron content"}
              </small>
            </article>
          </div>
        </div>
      </section>

      {article.sections.filter(section => section.id !== "welcome").map(section => (
        <section className={styles.section} key={section.id} id={`news-${section.id}`}>
          <h3 className={styles.sectionTitle}>{section.title}</h3>
          {section.id !== "impacts" && section.paragraphs.map((paragraph, index) =>
            section.id === "monitoring" && index > 0
              ? null
              : <p key={`${section.id}-${index}`}>{paragraph}</p>)}
          {section.id === "monitoring" && (
            <ul>
              {section.paragraphs.slice(1).map(item => <li key={item}>{item}</li>)}
            </ul>
          )}
          {section.id === "sun" && (
            <>
              <Gallery
                images={gallery}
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
          {(section.id === "solar_wind" || section.id === "magnetic_shield" || section.id === "geomagnetic") && sectionCharts(section.id)}
          {section.id === "zimbabwe" && (
            <>
              <div className={styles.regionalBlock}>
                <RegionalTecBandMap />
                <div className={styles.regional} aria-label="Regional TEC averages">
                  {data.regional_tec.map(region => (
                    <article className={styles.stat} key={region.region}>
                      <span>{region.region} Zimbabwe</span>
                      <strong className={styles.statValue} style={{ color: vtecColor(region.mean ?? null) }}>
                        {formatNumber(region.mean)} TECU
                      </strong>
                      <small>
                        {region.stations} station{region.stations === 1 ? "" : "s"}
                        {region.previous_day_mean != null
                          ? ` · yesterday ${formatNumber(region.previous_day_mean)} TECU`
                          : ""}
                      </small>
                    </article>
                  ))}
                </div>
              </div>
              {sectionCharts("zimbabwe")}
              <div className={styles.mapEmbed}>
                <ZimbabweIonoTecMaps />
                <p className={styles.chartNote}>
                  Read the map using its colour bar. Warmer colours show more electrons above an area and cooler colours show fewer. The red line is Zimbabwe’s border. Check the measurement status before interpreting the colours as current conditions.{" "}
                  <a href="/tec-heatmap/">Open the full TEC heatmap</a>.
                </p>
              </div>
            </>
          )}
          {section.id === "impacts" && section.cards && (
            <div className={styles.impactGrid}>
              {section.cards.map((card, index) => (
                <article
                  className={styles.impactCard}
                  key={card.title}
                  style={{ ["--impact-accent" as string]: card.accent || "#4dbbff" }}
                >
                  <div className={styles.impactArtwork}>
                    <ScienceArtwork kind={(card.icon && IMPACT_ARTWORK_BY_ICON[card.icon]) ?? IMPACT_ARTWORK[index] ?? "satellite"} />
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
          {section.id === "outlook" && outlookSlot}
        </section>
      ))}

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
