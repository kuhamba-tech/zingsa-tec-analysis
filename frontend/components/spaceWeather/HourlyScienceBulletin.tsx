"use client";

import { useEffect, useState } from "react";
import { getHourlyScience, getHourlyScienceArchive } from "@/lib/api";
import type { HourlyMetric, HourlyScience } from "@/lib/hourlyScience";
import { safeClipboardWrite } from "@/lib/safeClipboard";
import { startVisiblePolling } from "@/lib/visiblePolling";
import AnnotatedSolarDisk from "./AnnotatedSolarDisk";
import SwSectionBanner from "./SwSectionBanner";
import styles from "./HourlyScienceBulletin.module.css";

const NEWS_URL = "https://zingsa-gnss-tec.vercel.app/space-weather/?tab=news";
const clock = new Intl.DateTimeFormat("en-ZW", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Harare" });
const cat = (time: string | null) => {
  const normalized = time?.replace(/^(\d{4} [A-Za-z]{3} \d{1,2}) (\d{2})(\d{2}) UTC$/, "$1 $2:$3 UTC");
  const date = new Date(normalized || "");
  return Number.isFinite(date.getTime()) ? clock.format(date) + " CAT" : "Unavailable";
};
const format = (n: number | null, unit = "") => n == null ? "—" : `${n !== 0 && Math.abs(n) < .01 ? n.toExponential(2) : Number(n.toFixed(2))}${unit ? " " + unit : ""}`;
const samples = (metric: HourlyMetric) => `${metric.quality} · ${metric.count} samples · ${format(metric.span_minutes, "min")} span`;
const range = (metric: HourlyMetric) => metric.min == null ? "—" : `${format(metric.min)} to ${format(metric.max, metric.unit)}`;

function flareSummary(window: HourlyScience["solar"]["hour_flares"]) {
  if (!window) return "Flare catalog unavailable";
  const largest = window.largest;
  return largest
    ? `${Object.entries(window.counts).filter(([, count]) => count > 0).map(([type, count]) => `${count} ${type}`).join(", ")}. Largest ${largest.class} at ${cat(largest.time)}${largest.region ? ` (AR ${largest.region})` : ""}.`
    : "No cataloged peaks in the available feed";
}

export default function HourlyScienceBulletin({
  bulletin,
  status: externalStatus,
  hideArchivePicker = false,
}: {
  bulletin?: HourlyScience | null;
  status?: string;
  hideArchivePicker?: boolean;
} = {}) {
  const controlled = bulletin !== undefined;
  const [liveData, setData] = useState<HourlyScience | null>(null);
  const [archived, setArchived] = useState<HourlyScience | null>(null);
  const [records, setRecords] = useState<Awaited<ReturnType<typeof getHourlyScienceArchive>>["items"]>([]);
  const [reference, selectReference] = useState("");
  const [status, setStatus] = useState("Loading hourly scientific analysis…");
  const [feedback, setFeedback] = useState("");
  const [failedImage, setFailedImage] = useState("");

  useEffect(() => {
    if (controlled) return;
    let active = true;
    const stop = startVisiblePolling(async () => {
      void getHourlyScienceArchive().then(value => { if (active) setRecords(value.items); }).catch(() => {});
      try {
        const next = await getHourlyScience();
        if (active) { setData(next); setStatus(""); }
      } catch {
        if (active) setStatus("The hourly analysis feed could not be refreshed.");
      }
    }, 5 * 60_000);
    return () => { active = false; stop(); };
  }, [controlled]);

  useEffect(() => {
    if (controlled || !reference) return;
    let active = true;
    getHourlyScienceArchive(reference).then(result => {
      if (!active) return;
      setArchived(result.bulletin);
      if (!result.bulletin) setFeedback("That archived bulletin is unavailable.");
    }).catch(() => { if (active) setFeedback("The archived bulletin could not be loaded."); });
    return () => { active = false; };
  }, [controlled, reference]);

  const data = controlled ? bulletin ?? null : reference && archived ? archived : liveData;
  const archivePicker = !hideArchivePicker && !!records.length && <label>Published archive <select value={reference} onChange={event => {
    setArchived(null);
    setFeedback("");
    selectReference(event.target.value);
  }}>
    <option value="">Live analysis</option>
    {records.map(record => <option key={record.id} value={record.id}>{cat(record.issued_utc)} · {record.headline}</option>)}
  </select></label>;

  if (!data) {
    return (
      <section className={`card ${styles.bulletin}`} aria-label="Hourly scientific bulletin">
        <SwSectionBanner title="Hourly scientific bulletin" tone="off" meta={<span>Loading</span>} />
        {archivePicker && <div className={styles.toolbar}>{archivePicker}</div>}
        <p role="status">{feedback || externalStatus || status}</p>
      </section>
    );
  }

  const dateLine = `${cat(data.period_start)} – ${cat(data.period_end)}`;
  const publicText = data.whatsapp_public_detailed
    || [data.headline, dateLine, ...data.summary, NEWS_URL].join("\n");
  const engineerShare = data.whatsapp_engineer
    || [data.headline, dateLine, ...data.summary, NEWS_URL].join("\n");
  const technicalText = [
    data.headline, dateLine, ...data.summary,
    ...data.sections.flatMap(section => [section.title, ...section.observations, section.interpretation, section.coverage]),
    `Earth-facing active regions: ${data.solar.active_regions ?? "unavailable"}. Past-hour flares: ${flareSummary(data.solar.hour_flares)}. Past-day flares: ${flareSummary(data.solar.daily_flares)}.`,
    `Southward Bz: ${format(data.bz.southward_percent, "%")} of samples. Longest observed run: ${format(data.bz.longest_southward_minutes, "min")}.`,
    ...data.regional_tec.map(region => `${region.region} Zimbabwe: ${format(region.mean, "TECU")}, ${region.stations} stations. Same hour yesterday: ${format(region.previous_day_mean, "TECU")}.`),
    ...data.forecast.map(day => `${day.date} UTC: forecast peak Kp ${format(day.max_kp)}, R1–R2 ${format(day.r1_r2_percent, "%")}, S1+ ${format(day.s1_percent, "%")}. Issued ${cat(day.issued_utc ?? null)}.`),
    "Technical measurements",
    ...Object.values(data.metrics).map(metric => `${metric.label}: ${format(metric.latest, metric.unit)}; ${samples(metric)}; observed ${cat(metric.time)}.`),
    "Source links", ...Object.values(data.sources), NEWS_URL,
  ].join("\n\n");
  const solarUrl = data.solar.aia193?.url;
  const showHeroSolar = !!solarUrl && failedImage !== solarUrl;

  const download = async () => {
    try {
      const { jsPDF } = await import("jspdf");
      const pdf = new jsPDF();
      const lines = pdf.splitTextToSize(technicalText.replaceAll("’", "'").replaceAll("–", "-").replaceAll("—", "-").replaceAll("≥", ">="), 180) as string[];
      for (let line = 0; line < lines.length; line += 46) {
        if (line) pdf.addPage();
        pdf.setFontSize(10);
        pdf.text(lines.slice(line, line + 46), 15, 18, { lineHeightFactor: 1.45 });
      }
      pdf.save(`zingsa-hourly-science-${data.period_end.slice(0, 13).replace("T", "-")}.pdf`);
    } catch { setFeedback("PDF export unavailable."); }
  };

  return <section className={`card ${styles.bulletin}`} aria-label="Hourly scientific bulletin">
    <SwSectionBanner
      title="Hourly scientific bulletin · Engineers"
      tone={!controlled && reference ? "warn" : "ok"}
      meta={<span>{!controlled && reference ? "Archived bulletin" : "Technical assessment"}</span>}
    />

    {(archivePicker || (!controlled && reference)) && (
      <div className={styles.toolbar}>
        {archivePicker}
        {!controlled && reference && <p className={styles.dateline} role="status">{archived ? "Showing archived observations and forecast." : feedback || "Loading archived bulletin…"}</p>}
      </div>
    )}

    <p className={styles.dateline}>{dateLine} · Next hourly assessment window ends {cat(data.next_review)}</p>
    {(externalStatus || status) && <p role="status">{externalStatus || status} The retained report is dated above.</p>}

    <div className={styles.hero}>
      <div className={styles.heroCopy}>
        <p className={styles.kicker}>ZINGSA space weather bulletin</p>
        <h4 className={styles.headline}>{data.headline}</h4>
        <ul className={styles.summary}>{data.summary.map((line, index) => <li key={index}>{line}</li>)}</ul>
      </div>
      {showHeroSolar && solarUrl && (
        <figure className={styles.heroMedia}>
          <AnnotatedSolarDisk
            src={solarUrl}
            alt="Solar disk in NASA SDO AIA 193 Å with candidate coronal-hole outlines"
            onError={() => setFailedImage(solarUrl)}
          />
          <figcaption>NASA SDO AIA 193 Å · {data.solar.aia193?.image_time ?? "Quick-look frame time unavailable"}</figcaption>
        </figure>
      )}
    </div>

    <div className={styles.metrics}>
      {["speed", "bz", "dst", "vtec"].map(key => {
        const metric = data.metrics[key];
        return <article key={key}>
          <span>{metric.label}</span>
          <strong>{format(metric.latest, metric.unit)}</strong>
          <small>{metric.trend}</small>
        </article>;
      })}
    </div>

    <details className={styles.details} open>
      <summary>Scientific analysis</summary>
      <div className={styles.detailsBody}>
        {data.sections.map((section, index) => <article key={section.title} className={styles.stage}>
          <h4>{section.title}</h4>
          <p className="sw-supporting-text">{section.coverage}</p>
          {index === 0 && <>
            {!showHeroSolar && solarUrl && failedImage !== solarUrl && <figure className={styles.inlineSolar}>
              <AnnotatedSolarDisk
                src={solarUrl}
                alt="Solar disk in NASA SDO AIA 193 Å with candidate coronal-hole outlines"
                onError={() => setFailedImage(solarUrl)}
              />
              <figcaption>NASA SDO AIA 193 Å · {data.solar.aia193?.image_time ?? "Quick-look frame time unavailable"}</figcaption>
            </figure>}
            <p>Earth-facing active regions {data.solar.active_regions ?? "unavailable"}{data.solar.region_issue ? ` · NOAA region-summary issue ${cat(data.solar.region_issue)}` : ""}.</p>
            {!!data.solar.regions.length && <p>{data.solar.regions.filter(region => !region.limb).map(region => `AR ${region.number} (${region.magnetic_class ?? "magnetic class unavailable"})`).join(" · ")}</p>}
            <p><strong>Cataloged flares · past hour</strong> {flareSummary(data.solar.hour_flares)}</p>
            <p><strong>Cataloged flares · past 24 hours</strong> {flareSummary(data.solar.daily_flares)}</p>
            <p>GOES flux level {data.solar.flux_level ?? "unavailable"} · flux-equivalent radio-blackout scale {data.solar.r_level ?? "unavailable"}. NOAA M/X forecast probabilities {format(data.solar.m_percent, "%")} / {format(data.solar.x_percent, "%")}{data.solar.flare_issue ? ` · issue ${cat(data.solar.flare_issue)}` : ""}.</p>
            <p>{data.solar.earth_directed_cme == null ? "Earth-directed CME assessment unavailable." : data.solar.earth_directed_cme ? "The NOAA discussion identifies an Earth-directed CME." : "The NOAA discussion reports no Earth-directed CME."} {data.solar.coronal_stream ? `The discussion identifies a possible coronal-hole stream${data.solar.stream_polarity ? ` with ${data.solar.stream_polarity} polarity` : ""}.` : "Coronal-hole stream details are unavailable."}</p>
          </>}
          <ul>{section.observations.map(observation => <li key={observation}>{observation}</li>)}</ul>
          <p>{section.interpretation}</p>
          {index === 2 && <p>Southward samples {format(data.bz.southward_percent, "%")} · longest observed run {format(data.bz.longest_southward_minutes, "min")} · at or below −5 nT {format(data.bz.below_5_minutes, "min")} · at or below −10 nT {format(data.bz.below_10_minutes, "min")} · north to south {data.bz.north_to_south} · south to north {data.bz.south_to_north}{data.bz.last_transition ? ` · latest turn ${cat(data.bz.last_transition)}` : ""}. Timing estimates use adjacent available samples and exclude gaps longer than ten minutes.</p>}
          {index === 5 && <>
            <div className={styles.metrics}>{data.regional_tec.map(region => <article key={region.region}>
              <span>{region.region} Zimbabwe</span><strong>{format(region.mean, "TECU")}</strong>
              <small>Range {format(region.min)}–{format(region.max)} · {region.stations} reporting stations</small>
              <small>Same hour yesterday {format(region.previous_day_mean, "TECU")}</small>
            </article>)}</div>
            <p>Peak station ROTI {format(data.local.roti_max ?? null, "TECU/min")} across {data.local.roti_station_count ?? 0} stations · maximum spatial gradient {format(data.local.gradient_max ?? null, "TECU/degree")}. <a href="/tec-heatmap/">View the Zimbabwe TEC map</a>.</p>
            {data.metrics.vtec.latest != null && <p>Theoretical vertical GPS L1 group delay {format(40.3e16 * data.metrics.vtec.latest / 1_575_420_000 ** 2, "m")}, calculated from mean VTEC. This is a signal propagation estimate before corrections.</p>}
          </>}
        </article>)}
        <article className={styles.stage}>
          <h4>Potential impacts and outlook</h4>
          <p>Check current receiver integrity and correction availability before precision surveying or farming. Electricity and emergency-service operators should review local measurements and their existing monitoring procedures.</p>
          <p>Satellite, aviation and HF operators should use their official operational feeds for route, link and equipment decisions. Current evidence does not establish a local outage.</p>
          {!!data.kp_next.length && <p><strong>NOAA next 24 hours</strong> · {data.kp_next.map(point => `${cat(point.time)} Kp ${format(point.value)}`).join(" · ")}. Values mark the starts of predicted three-hour intervals.</p>}
          {data.forecast.length ? <ul>{data.forecast.map(day => <li key={day.date}>{day.date} UTC · peak Kp {format(day.max_kp)} · R1–R2 {format(day.r1_r2_percent, "%")} · S1+ {format(day.s1_percent, "%")} · issued {cat(day.issued_utc ?? null)}</li>)}</ul> : <p>A current, dated NOAA forecast is unavailable.</p>}
        </article>
      </div>
    </details>

    <details className={styles.details}>
      <summary>Technical measurements and data quality</summary>
      <div className={styles.detailsBody}>
        <p>The previous-hour column is the mean of available samples in that hour. Change is the last minus the first sample within the reporting hour. Trend classifications require three samples spanning at least 30 minutes. This screening rule does not replace NOAA alert criteria.</p>
        <div className={styles.scroll}><table>
          <thead><tr>{["Parameter", "Latest observation (CAT)", "Range / mean / median / σ", "Prior hour mean", "6 h / 24 h reference", "Net change", "Trend", "Interpretation and Earth relevance", "Data quality"].map(title => <th key={title} scope="col">{title}</th>)}</tr></thead>
          <tbody>{Object.values(data.metrics).map(metric => <tr key={metric.label}>
            <th scope="row"><a href={metric.source}>{metric.label}</a></th>
            <td>{format(metric.latest, metric.unit)} · {cat(metric.time)}</td>
            <td>{range(metric)} / {format(metric.mean)} / {format(metric.median)} / {format(metric.stddev)}</td>
            <td>{format(metric.previous, metric.unit)}</td>
            <td>{format(metric.six_hour_mean)} / {format(metric.daily_mean, metric.unit)}</td>
            <td>{format(metric.change, metric.unit)}{metric.percent != null ? ` (${format(metric.percent, "%")})` : ""}</td>
            <td>{metric.trend}</td><td>{metric.impact}</td>
            <td>{samples(metric)} · age {format(metric.age_minutes, "min")}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="sw-supporting-text">Rules {data.rules_version} · <a href="/tec-heatmap/">Zimbabwe TEC, station coverage and spatial gradients</a> · <a href="/gic-monitor/">Local GIC observations</a></p>
      </div>
    </details>

    <div className={styles.actions}>
      <button type="button" className="btn" onClick={() => void download()}>Download hourly PDF</button>
      <button type="button" className="btn" onClick={async () => setFeedback(await safeClipboardWrite(publicText) ? "Hourly summary copied." : "Clipboard unavailable.")}>Copy public summary</button>
      <button type="button" className="btn" onClick={async () => setFeedback(await safeClipboardWrite(engineerShare) ? "Engineer WhatsApp text copied." : "Clipboard unavailable.")}>Copy engineer WhatsApp</button>
      <button type="button" className="btn" onClick={async () => setFeedback(await safeClipboardWrite(technicalText) ? "Technical report copied." : "Clipboard unavailable.")}>Copy technical report</button>
      {data.video_narration && <button type="button" className="btn" onClick={async () => setFeedback(await safeClipboardWrite(data.video_narration || "") ? "Video narration copied." : "Clipboard unavailable.")}>Copy video narration</button>}
      <a href={`https://wa.me/?text=${encodeURIComponent(engineerShare)}`} target="_blank" rel="noreferrer">Share engineer WhatsApp</a>
      <a href={`https://wa.me/?text=${encodeURIComponent(publicText)}`} target="_blank" rel="noreferrer">Share public WhatsApp</a>
      <a href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(NEWS_URL)}`} target="_blank" rel="noreferrer">Share via Facebook</a>
      {feedback && <span role="status">{feedback}</span>}
    </div>
  </section>;
}
