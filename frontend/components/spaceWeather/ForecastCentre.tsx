"use client";

import { useEffect, useRef, useState } from "react";
import {
  getAdvisoryCentre, getAdvisoryCentreHistory, getGicStatus, getLiveVtecByStation, getSolarBrief, getStations, getTecGradients, getZimbabweRoti,
  type SolarBriefOutlookDay,
} from "@/lib/api";
import type { HeliosphericMonitorResponse, SolarActivityFull, SpaceWeatherCurrent } from "@/lib/types";
import { startVisiblePolling } from "@/lib/visiblePolling";
import { noaaGScaleFromKp } from "@/lib/spaceWeatherMetrics";
import { normalizeStationCode, stationLatLookup, zimbabweLatBand, ZIMBABWE_LAT_BANDS } from "@/lib/zimbabweLatBands";
import { isSurveyorGeneral } from "@/lib/liveStationStatus";
import { ZIMBABWE_POLYGON } from "@/lib/zimbabweBoundary";
import { safeClipboardWrite } from "@/lib/safeClipboard";
import styles from "./ForecastCentre.module.css";

const PUBLIC_URL = "https://zingsa-gnss-tec.vercel.app/space-weather/?tab=news";
const NOAA = "https://www.swpc.noaa.gov/products/3-day-forecast";
const NOAA_GEOMAG = "https://services.swpc.noaa.gov/text/3-day-geomag-forecast.txt";
const EDUCATION = "https://www.youtube.com/watch?v=PlfIzs7JLJ0";
const CAT = new Intl.DateTimeFormat("en-ZW", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Harare" });
const UTC_DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const HOUR = 3_600_000;
const cat = (time?: string | null) => time && Number.isFinite(Date.parse(time)) ? CAT.format(new Date(time)) + " CAT" : "Unavailable";
const value = (n: number | null | undefined, unit = "") => n == null || !Number.isFinite(n) ? "Unavailable" : [Number(n.toFixed(2)), unit].filter(part => part !== "").join(" ");
const percent = (n: number | null | undefined) => n == null ? "Unavailable" : n + "%";
const fresh = (time: string | null | undefined, now: number, hours: number) => {
  const age = now - Date.parse(time ?? "");
  return age >= 0 && age <= hours * HOUR;
};

type Snapshot = {
  id: string;
  title: string;
  image: string;
  source: string;
  sourceUrl: string;
  issued: string;
  validity: string;
  facts: string[];
  days: { date: string; top: string; bottom: string; color: string }[];
  impact: string;
};

function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, lineHeight: number) {
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? line + " " + word : word;
    if (line && ctx.measureText(next).width > width) {
      ctx.fillText(line, x, y);
      y += lineHeight;
      line = word;
    } else line = next;
  }
  ctx.fillText(line, x, y);
  return y + lineHeight;
}

async function snapshotPng(snapshot: Snapshot) {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Canvas unavailable");
  ctx.fillStyle = "#071221";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const image = new Image();
  image.src = snapshot.image;
  try {
    await image.decode();
    const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
    ctx.globalAlpha = .22;
    ctx.drawImage(image, (canvas.width - image.naturalWidth * scale) / 2, (canvas.height - image.naturalHeight * scale) / 2, image.naturalWidth * scale, image.naturalHeight * scale);
    ctx.globalAlpha = 1;
  } catch { /* The source readings remain exportable if the backdrop fails. */ }
  ctx.fillStyle = "#8fe9fc";
  ctx.font = "bold 23px sans-serif";
  ctx.fillText("ZINGSA SPACE WEATHER SNAPSHOT", 42, 55);
  ctx.fillStyle = "#fff";
  ctx.font = "bold 39px sans-serif";
  ctx.fillText(snapshot.title, 42, 112, 1190);
  ctx.font = "17px sans-serif";
  ctx.fillText(`Issued ${snapshot.issued} | ${snapshot.validity}`, 42, 147, 1190);
  const gap = 16;
  const width = (1196 - gap * (snapshot.days.length - 1)) / Math.max(1, snapshot.days.length);
  snapshot.days.forEach((day, index) => {
    const left = 42 + index * (width + gap);
    ctx.fillStyle = "#142b45";
    ctx.fillRect(left, 181, width, 143);
    ctx.fillStyle = day.color;
    ctx.fillRect(left, 181, width, 4);
    ctx.font = "bold 19px sans-serif";
    ctx.fillText(UTC_DAY.format(new Date(day.date)) + " UTC", left + 16, 218, width - 32);
    ctx.font = "bold 27px sans-serif";
    ctx.fillText(day.top, left + 16, 258, width - 32);
    ctx.font = "18px sans-serif";
    ctx.fillStyle = "#e2efff";
    drawText(ctx, day.bottom, left + 16, 288, width - 32, 22);
  });
  ctx.fillStyle = "#e2efff";
  ctx.font = "20px sans-serif";
  let y = drawText(ctx, snapshot.facts.join(" | "), 42, 371, 1196, 27);
  y = drawText(ctx, snapshot.impact, 42, y + 28, 1196, 27);
  ctx.fillStyle = "#9bdbef";
  ctx.font = "16px sans-serif";
  drawText(ctx, snapshot.source + " | " + snapshot.sourceUrl, 42, Math.max(y + 22, 611), 1196, 21);
  ctx.fillText(PUBLIC_URL, 42, 677, 1196);
  return canvas.toDataURL("image/png");
}

function SnapshotCard({ snapshot, onExport, onShare }: { snapshot: Snapshot; onExport: (snapshot: Snapshot) => Promise<void>; onShare: (snapshot: Snapshot) => Promise<void> }) {
  const ref = useRef<HTMLElement>(null);
  return <article id={`news-snapshot-${snapshot.id}`} className={styles.snapshot} ref={ref} style={{ backgroundImage: `linear-gradient(120deg, #071426f2, #0a173acf), url("${snapshot.image}")` }}>
    <span className={styles.brand}>ZINGSA · Space Weather Snapshot</span>
    <h3>{snapshot.title}</h3>
    <p className={styles.muted}>Issued {snapshot.issued} · {snapshot.validity}</p>
    {!!snapshot.days.length && <div className={styles.days}>
      {snapshot.days.map(day => <div key={day.date} className={styles.day} style={{ borderTopColor: day.color }}>
        <time dateTime={day.date}>{UTC_DAY.format(new Date(day.date))} UTC</time>
        <strong style={{ color: day.color }}>{day.top}</strong>
        <span>{day.bottom}</span>
      </div>)}
    </div>}
    <ul className={styles.facts}>{snapshot.facts.map(fact => <li key={fact}>{fact}</li>)}</ul>
    <p>{snapshot.impact}</p>
    <footer className={styles.actions}>
      <a href={snapshot.sourceUrl}>{snapshot.source}</a>
      <button type="button" className="btn" onClick={() => void onExport(snapshot)}>Download PNG</button>
      <button type="button" className="btn" onClick={() => void onShare(snapshot)}>Share snapshot</button>
      <button type="button" className="btn" onClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void ref.current?.requestFullscreen?.().catch(() => {});
      }}>Fullscreen</button>
    </footer>
  </article>;
}

function mean(numbers: number[]) {
  return numbers.length ? numbers.reduce((sum, n) => sum + n, 0) / numbers.length : null;
}

export default function ForecastCentre({ solar, current, monitor, outlook, now }: {
  solar: SolarActivityFull | null;
  current: SpaceWeatherCurrent | null;
  monitor: HeliosphericMonitorResponse | null;
  outlook: SolarBriefOutlookDay[];
  now: number;
}) {
  const [brief, setBrief] = useState<Awaited<ReturnType<typeof getSolarBrief>> | null>(null);
  const [advisory, setAdvisory] = useState<Awaited<ReturnType<typeof getAdvisoryCentre>> | null>(null);
  const [gic, setGic] = useState<Awaited<ReturnType<typeof getGicStatus>> | null>(null);
  const [roti, setRoti] = useState<Awaited<ReturnType<typeof getZimbabweRoti>> | null>(null);
  const [stationRows, setStationRows] = useState<Awaited<ReturnType<typeof getLiveVtecByStation>>>([]);
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof getStations>>>([]);
  const [gradients, setGradients] = useState<Awaited<ReturnType<typeof getTecGradients>> | null>(null);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof getAdvisoryCentreHistory>>["items"] | null>(null);
  const [area, setArea] = useState("national");
  const [video, setVideo] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [imageFailed, setImageFailed] = useState<string | null>(null);
  const [product, setProduct] = useState("aia304");
  const presentation = useRef<HTMLDivElement>(null);
  const [bulletinMode, setBulletinMode] = useState(false);

  useEffect(() => {
    let active = true;
    const stop = startVisiblePolling(async () => {
      await Promise.allSettled([
        getSolarBrief().then(data => { if (active) setBrief(data); }),
        getAdvisoryCentre().then(data => { if (active) setAdvisory(data); }),
        getGicStatus().then(data => { if (active) setGic(data); }),
        getZimbabweRoti().then(data => { if (active) setRoti(data); }),
        getLiveVtecByStation(6, 15).then(data => { if (active) setStationRows(data); }),
        getStations().then(data => { if (active) setCatalog(data); }),
        getTecGradients().then(data => { if (active) setGradients(data); }),
        getAdvisoryCentreHistory(12, undefined, "published").then(data => { if (active) setHistory(data.items); }),
      ]);
    }, 5 * 60_000);
    return () => { active = false; stop(); };
  }, []);

  const issue = outlook.find(day => day.issued_utc)?.issued_utc;
  const today = now ? new Date(now).toISOString().slice(0, 10) : "";
  const days = outlook.filter(day => day.date >= today && (!day.issued_utc || fresh(day.issued_utc, now, 72)));
  const validity = days.length ? `${days[0].date} through ${days.at(-1)?.date} UTC` : "No current forecast";
  const lats = stationLatLookup(catalog);
  const inArea = (station: string) => {
    const code = normalizeStationCode(station);
    const lat = lats.get(code);
    return !isSurveyorGeneral(code) && lat != null && (area === "national" || zimbabweLatBand(lat) === area);
  };
  const areaStations = stationRows.filter(row => inArea(row.station));
  const recentStations = areaStations.flatMap(row => {
    const point = row.points.findLast(point => fresh(point.time, now, 2) && point.vtec_tecu > 0 && point.vtec_tecu <= 100);
    return point ? [{ station: row.station, ...point }] : [];
  });
  const recentRoti = roti?.stations.filter(row => inArea(row.code) && fresh(row.observed_at, now, 2)) ?? [];
  const catalogByCode = new Map(catalog.map(station => [normalizeStationCode(station.code), station]));
  const mappedStations = recentStations.flatMap(point => {
    const station = catalogByCode.get(normalizeStationCode(point.station));
    return station && Number.isFinite(station.lat) && Number.isFinite(station.lon) ? [{ ...point, lat: station.lat, lon: station.lon }] : [];
  });
  const mapX = (lon: number) => (lon - 24.6) * 46;
  const mapY = (lat: number) => (-15.2 - lat) * 46;
  const gradient = gradients?.available && fresh(gradients.window_end, now, 2) ? gradients.spatial_max_tecu_per_deg : null;
  const recentGic = gic?.stations.filter(row => row.latest_gic_a != null && fresh(row.last_sample, now, 1)) ?? [];
  const areaLabel = ZIMBABWE_LAT_BANDS.find(band => band.id === area)?.label ?? "Zimbabwe";
  const localVtec = mean(recentStations.map(point => point.vtec_tecu));
  const localRoti = mean(recentRoti.map(point => point.roti));
  const recentTime = recentStations.map(point => point.time).sort().at(-1);
  const observedIntervals = [2, 1, 0].map(offset => {
    const end = Math.floor(now / HOUR) * HOUR - offset * HOUR + HOUR;
    const start = end - HOUR;
    const stationMeans = areaStations.flatMap(row => {
      const samples = row.points.filter(point => {
        const time = Date.parse(point.time);
        return time >= start && time < end && time <= now && point.vtec_tecu > 0 && point.vtec_tecu <= 100;
      });
      return samples.length ? [mean(samples.map(point => point.vtec_tecu))!] : [];
    });
    return { start, end: Math.min(end, now), vtec: mean(stationMeans), count: stationMeans.length };
  });
  const currentIsFresh = fresh(current?.updated_utc, now, 2);
  const localState = area === "national" && fresh(advisory?.issued_utc, now, 2) && advisory?.tracks.zimbabwe_gnss.confirmed_local_impact
    ? "Elevated indicators · ZINGSA national screening" : "Insufficient data for a local working recommendation";
  const wind = monitor?.solar_wind;
  const latestWind = wind?.speed.findLast((speed, index) => speed != null && fresh(wind.times[index], now, 2));
  const imf = monitor?.imf;
  const latestBz = imf?.bz.findLast((bz, index) => bz != null && fresh(imf.times[index], now, 2));
  const xray = monitor?.xray;
  const latestXray = xray?.flux.findLast((flux, index) => flux != null && fresh(xray.times[index], now, 2));
  const protons = monitor?.protons;
  const channel = Object.keys(protons?.series ?? {}).find(key => /^>=10\s*MeV$/i.test(key));
  const protonSeries = channel ? protons?.series[channel] : undefined;
  const protonIndex = protonSeries?.findLastIndex((flux, index) => flux != null && fresh(protons?.times[index], now, 2)) ?? -1;
  const protonFlux = protonSeries?.[protonIndex] ?? null;
  const protonScale = protonFlux == null ? "Unavailable" : protonFlux < 10 ? "Below S1" : "S" + Math.min(5, Math.floor(Math.log10(protonFlux)));
  const noaaMeta = { source: "NOAA SWPC", sourceUrl: NOAA, issued: cat(issue), validity };
  const displayDays: SolarBriefOutlookDay[] = days.length ? days : today ? Array.from({ length: 3 }, (_, index) => ({
    date: new Date(Date.parse(today) + index * 24 * HOUR).toISOString().slice(0, 10),
    max_kp: null, r1_r2_percent: null, r3_percent: null, s1_percent: null,
  })) : [];
  const geoDays = displayDays.map(day => {
    const scale = noaaGScaleFromKp(day.max_kp);
    const odds = fresh(day.geomag_issued_utc, now, 72) && day.g1_percent != null
      ? ` · G1 ${percent(day.g1_percent)} / G2 ${percent(day.g2_percent)} / G3–G5 ${percent(day.g3_g5_percent)}` : "";
    return { date: day.date, top: day.max_kp == null ? "Unavailable" : scale.code + " · " + scale.title, bottom: `Peak Kp ${value(day.max_kp)}${odds}`, color: scale.color };
  });
  const neutral = "#9fb4ce";
  const snapshots: Snapshot[] = [
    { ...noaaMeta, id: "geomagnetic", title: "Geomagnetic storm outlook", image: "/images/outlook-aurora.jpg", days: geoDays,
      facts: [`Latest solar wind ${value(latestWind, "km/s")}`, brief?.earth_directed_cme == null ? "CME direction unavailable" : brief.earth_directed_cme ? "NOAA reports an Earth-directed CME" : "NOAA reports no Earth-directed CME in its discussion", `Storm odds issue ${cat(days.find(day => day.geomag_issued_utc)?.geomag_issued_utc)}`],
      impact: "Geomagnetic activity can increase ionospheric variability. Use Zimbabwe observations to assess local GNSS or power-grid effects." },
    { ...noaaMeta, id: "radio", title: "Solar flare and radio blackout outlook", image: "/images/outlook-earth-night.jpg",
      days: displayDays.map(day => ({ date: day.date, top: `R1–R2 ${percent(day.r1_r2_percent)}`, bottom: `R3+ ${percent(day.r3_percent)}`, color: day.r1_r2_percent == null ? neutral : "#ffdb83" })),
      facts: [`Cataloged active regions ${value(brief?.earth_facing_region_count)}`, `Latest cataloged flare ${brief?.latest_flare_class ?? solar?.flare_class ?? "Unavailable"}`, `Recent GOES flux ${latestXray == null ? "Unavailable" : latestXray.toExponential(2) + " W/m²"}`, `F10.7 ${value(currentIsFresh ? current?.f107 : null, "sfu")}`, `First forecast day M / X odds ${percent(brief?.m_percent)} / ${percent(brief?.x_percent)}${brief?.issued ? ` (NOAA issue ${brief.issued})` : ""}`],
      impact: "Radio blackouts can affect HF communications on the sunlit side of Earth. Check official alerts and verify communications before relying on an HF link." },
    { ...noaaMeta, id: "radiation", title: "Solar radiation and aviation outlook", image: "/images/solar-proton-event.jpg",
      days: displayDays.map(day => ({ date: day.date, top: `S1+ ${percent(day.s1_percent)}`, bottom: "Radiation storm probability", color: day.s1_percent == null ? neutral : "#ccbdff" })),
      facts: [`Observed ≥10 MeV proton flux ${value(protonFlux, "pfu")}`, `Observed scale ${protonScale}`, `Observation ${cat(protons?.times[protonIndex])}`],
      impact: "Elevated particles can affect satellites and high-latitude aviation. Consult operational aviation products for route-specific assessment." },
    { id: "gnss", title: "Zimbabwe ionospheric and GNSS outlook", image: "/images/space-weather-sun-earth.webp", source: "ZINGSA CORS TEC map", sourceUrl: "https://zingsa-gnss-tec.vercel.app/tec-heatmap/", issued: cat(recentTime), validity: "Recent observations · no validated working-window forecast",
      days: displayDays.map(day => ({ date: day.date, top: "Insufficient data", bottom: "Local GNSS forecast unavailable", color: neutral })),
      facts: [areaLabel, `Mean recent VTEC ${value(localVtec, "TECU")} from ${recentStations.length} stations`, `Mean recent ROTI ${value(localRoti, "TECU/min")}`, `Recent national peak spatial gradient ${value(gradient, "TECU/degree")}`, "Regional departures and receiver performance unavailable in this snapshot"],
      impact: "Compare local receiver integrity, station availability and TEC variability before making decisions about survey or precision agriculture operations." },
    { ...noaaMeta, id: "grid", title: "Power grid and GIC outlook", image: "/images/space-weather-sun-earth.webp",
      source: "NOAA SWPC and ZINGSA GIC Monitor", sourceUrl: "https://zingsa-gnss-tec.vercel.app/gic-monitor/", days: geoDays.map(day => ({ ...day, bottom: day.bottom + " · Global outlook" })),
      facts: [`Observed Kp ${value(currentIsFresh ? current?.kp : null)}`, `Dst ${value(currentIsFresh ? current?.dst : null, "nT")}`, `Solar wind ${value(latestWind, "km/s")}`, `Bz ${value(latestBz, "nT")}`, recentGic.length ? recentGic.slice(0, 3).map(row => `${row.name} ${value(row.latest_gic_a, "A")} at ${cat(row.last_sample)}`).join(" · ") : "No recent measured local GIC available", "Local magnetic variability and SYM-H unavailable in this snapshot"],
      impact: "Review local current and magnetic measurements alongside the geomagnetic outlook. Kp and Dst describe geomagnetic conditions and cannot quantify a transformer’s current." },
  ];

  const publicAdvisory = advisory?.statement.plain_text ?? "ZINGSA Space Weather News & Forecast Centre";
  const sectorAdvice = [
    ...(advisory?.stakeholders ?? []),
    { id: "agriculture", title: "Precision agriculture", advice: "Check correction age and positioning integrity before precision passes. No validated regional working window is available." },
    { id: "public", title: "General public", advice: "Follow current ZINGSA advisories for observed Zimbabwe conditions. Global storm forecasts describe potential effects." },
    { id: "hf", title: "HF communications", advice: `Latest day R1–R2 probability ${percent(days[0]?.r1_r2_percent)}. Verify daytime HF links and use an approved alternate when necessary.` },
  ];
  const shareText = `ZINGSA daily briefing\n${publicAdvisory}\nNOAA forecast validity: ${validity}\nSources: ZINGSA and NOAA SWPC\n${PUBLIC_URL}`;
  const selectedImage = brief?.monitor_images.find(image => image.key === product) ?? brief?.monitor_images[0];
  const hero = selectedImage && imageFailed !== selectedImage.url ? selectedImage : null;
  const regionNumbers = brief?.monitor_regions?.filter(region => !region.limb).map(region => region.number) ?? [];
  const download = async (snapshot: Snapshot) => {
    try {
      const link = document.createElement("a");
      link.href = await snapshotPng(snapshot);
      link.download = `zingsa-${snapshot.id}-${today}.png`;
      link.click();
    } catch { setFeedback("Forecast graphic could not be exported."); }
  };
  const exportPdf = async () => {
    try {
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF({ orientation: "landscape", unit: "px", format: [1280, 720], hotfixes: ["px_scaling"] });
      for (const [index, snapshot] of snapshots.entries()) {
        if (index) doc.addPage([1280, 720], "landscape");
        doc.addImage(await snapshotPng(snapshot), "PNG", 0, 0, 1280, 720);
      }
      doc.save(`zingsa-daily-bulletin-${today}.pdf`);
    } catch { setFeedback("The daily bulletin could not be exported."); }
  };
  const shareSnapshot = async (snapshot: Snapshot) => {
    const url = PUBLIC_URL + "#news-snapshot-" + snapshot.id;
    const text = `${snapshot.title} · Issued ${snapshot.issued} · ${snapshot.validity} · ${snapshot.source}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: snapshot.title, text, url });
      } else {
        setFeedback(await safeClipboardWrite(text + "\n" + url) ? "Snapshot link copied." : "Clipboard unavailable.");
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setFeedback("Snapshot could not be shared.");
    }
  };

  return <div ref={presentation} className={`${styles.centre} ${bulletinMode ? styles.presentation : ""}`}>
    <header className={styles.hero} id="news-overview">
      <div>
        <span className={styles.brand}>ZINGSA · Zimbabwe & Southern Africa</span>
        <h2>Space Weather News & Forecast Centre</h2>
        <p>{advisory?.statement.status_line ?? "Current space weather, the national outlook and guidance for affected sectors."}</p>
        <nav aria-label="Forecast Centre sections" className={styles.actions}>
          <a href="#news-snapshots">Storm forecast</a><a href="#news-gnss">GNSS outlook</a><a href="#news-sectors">Sector advisories</a><a href="#news-solar">Solar activity</a><a href="#news-history">Archive</a>
        </nav>
        <div className={styles.actions}>
          <button className="btn" type="button" aria-pressed={bulletinMode} onClick={() => setBulletinMode(on => !on)}>TV bulletin mode</button>
          <button className="btn" type="button" onClick={() => void exportPdf()}>Download bulletin PDF</button>
          <button className="btn" type="button" onClick={async () => setFeedback(await safeClipboardWrite(shareText) ? "Advisory copied." : "Clipboard unavailable.")}>Copy WhatsApp advisory</button>
          <a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer">WhatsApp</a>
          <a href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(PUBLIC_URL)}`} target="_blank" rel="noreferrer">Facebook</a>
        </div>
        {feedback && <p role="status">{feedback}</p>}
      </div>
      <figure>
        {hero ? <img src={hero.url} alt={hero.title} onError={() => setImageFailed(hero.url)} /> : <div className={styles.noImage}>Solar imagery temporarily unavailable</div>}
        <figcaption>{hero ? `${hero.title} · NASA SDO · ${hero.image_time ?? "Quick-look timestamp on image when supplied"}` : "NASA Solar Dynamics Observatory"}</figcaption>
        {!!brief?.monitor_images.length && <label>Solar image <select value={selectedImage?.key ?? ""} onChange={event => setProduct(event.target.value)}>
          {brief.monitor_images.map(image => <option key={image.key} value={image.key}>{image.title}</option>)}
        </select></label>}
      </figure>
    </header>

    <section className="card" aria-label="National Space Weather Headlines">
      <h3>National space weather headlines</h3>
      <p>{advisory?.statement.body ?? "The current national assessment is awaiting source observations."}</p>
      <div className={styles.indicators}>
        <div><strong>Geomagnetic storm</strong><span>{currentIsFresh ? noaaGScaleFromKp(current?.kp).display : "Recent data unavailable"}</span></div>
        <div><strong>Dayside radio blackout</strong><span>R1–R2 {percent(days[0]?.r1_r2_percent)} · NOAA forecast</span></div>
        <div><strong>Solar radiation</strong><span>{protonScale} · Recent GOES observation</span></div>
        <div><strong>Zimbabwe GNSS</strong><span>{localState}</span></div>
      </div>
      <p className={styles.muted}>Assessment {cat(advisory?.issued_utc)} · Next review {cat(advisory?.next_review_utc)} · Confidence {advisory?.confidence.label ?? "unavailable"}</p>
    </section>

    <section id="news-snapshots" className={styles.snapshotSection} aria-label="Space Weather Snapshot Forecasts">
      <h3>Space Weather Snapshot forecasts</h3>
      <p className={styles.muted}><a href={NOAA_GEOMAG}>NOAA geomagnetic probability bulletin</a> · <a href={NOAA}>NOAA three-day forecast bulletin</a></p>
      <div className={styles.snapshots}>{snapshots.map(snapshot => <SnapshotCard key={snapshot.id} snapshot={snapshot} onExport={download} onShare={shareSnapshot} />)}</div>
    </section>

    <section className="card" id="news-gnss" aria-label="GNSS Working Window Advisor">
      <h3>Zimbabwe GNSS working window advisor</h3>
      <label>Location <select value={area} onChange={event => setArea(event.target.value)}>
        <option value="national">All Zimbabwe</option>
        {ZIMBABWE_LAT_BANDS.map(band => <option key={band.id} value={band.id}>{band.label}</option>)}
      </select></label>
      <p><strong>{localState}</strong> · Latest VTEC sample {cat(recentTime)}</p>
      <p>Recent observations · {value(localVtec, "TECU")} across {recentStations.length} stations · ROTI {value(localRoti, "TECU/min")} across {recentRoti.length} stations.</p>
      {!!mappedStations.length && <figure className={styles.stationMap}>
        <svg viewBox="0 0 420 350" role="img" aria-label={`Recent measured VTEC at reporting stations in ${areaLabel}`}>
          <polygon points={ZIMBABWE_POLYGON.map(([lon, lat]) => `${mapX(lon)},${mapY(lat)}`).join(" ")} fill="#142940" stroke="#7ca3bc" strokeWidth="2" />
          {mappedStations.map(point => <g key={point.station}>
            <title>{point.station.toUpperCase()} · {value(point.vtec_tecu, "TECU")} · {cat(point.time)}</title>
            <circle cx={mapX(point.lon)} cy={mapY(point.lat)} r="5" fill="#73e0f7" stroke="#091627" strokeWidth="2" />
          </g>)}
        </svg>
        <figcaption>Reporting CORS stations · point measurements · approximate national outline.</figcaption>
      </figure>}
      {now > 0 && <div className={styles.tableWrap}><table>
        <thead><tr><th scope="col">Observed period (CAT)</th><th scope="col">Mean VTEC</th><th scope="col">Stations</th><th scope="col">Local working risk</th></tr></thead>
        <tbody>{observedIntervals.map(row => <tr key={row.start}><th scope="row">{cat(new Date(row.start).toISOString())} – {cat(new Date(row.end).toISOString())}</th><td>{value(row.vtec, "TECU")}</td><td>{row.count}</td><td>Insufficient data</td></tr>)}</tbody>
      </table></div>}
      <p>Forecast working windows, predicted local VTEC and confidence are unavailable. Check receiver quality and independent control before using GNSS for precision work.</p>
      <div className={styles.actions}><a href="/tec-heatmap/">Zimbabwe TEC map</a><a href="/space-weather/gnss-intelligence/">Navigation Weather</a></div>
    </section>

    <section className="card" id="news-sectors" aria-label="National Infrastructure Impact Assessment">
      <h3>National infrastructure and sector advisories</h3>
      <p>{advisory?.separation.note ?? "Awaiting the national assessment. Consult the sector monitoring services for current conditions."}</p>
      <p className={styles.muted}>Next national review {cat(advisory?.next_review_utc)}</p>
      <div className={styles.indicators}>
        {sectorAdvice.map(sector => <article key={sector.id}><strong>{sector.title}</strong><p>{sector.advice}</p></article>)}
      </div>
      <div className={styles.actions}><a href="/gic-monitor/">Grid and GIC monitoring</a><a href="/space-weather/advisory-centre/">Advisory Centre</a></div>
    </section>

    <section className="card" id="news-solar" aria-label="Latest Solar Events">
      <h3>Latest solar events</h3>
      {!!regionNumbers.length && <p>NOAA Earth-facing regions · {regionNumbers.map(region => `AR ${region}`).join(" · ")}. Issue {brief?.monitor_issued ?? "unavailable"}.</p>}
      {brief?.sun_events?.length ? <ul>{brief.sun_events.slice(0, 6).map(event =>
        <li key={`${event.date}/${event.maximum}/${event.region}/${event.flare_class}`}>{event.date} · {event.maximum} UTC · {event.flare_class}{event.region ? ` · NOAA region ${event.region}` : ""}</li>
      )}</ul> : <p>No cataloged events are available from the solar feed.</p>}
      <a href="https://kauai.ccmc.gsfc.nasa.gov/DONKI/">NASA DONKI solar event catalog</a>
    </section>

    <section className="card" aria-label="Space Weather Explained">
      <h3>Space Weather Explained</h3>
      <p>Dr. Tamitha Skov’s educational presentation on reading space-weather conditions.</p>
      <div className={styles.actions}><a href={EDUCATION}>Watch on YouTube</a><a href="https://www.youtube.com/@TamithaSkov">Dr. Tamitha Skov’s channel</a>
        <button type="button" className="btn" aria-expanded={video} onClick={() => setVideo(open => !open)}>{video ? "Hide video" : "Load video"}</button>
      </div>
      {video && <iframe className={styles.video} title="Space weather education by Dr. Tamitha Skov" src="https://www.youtube-nocookie.com/embed/PlfIzs7JLJ0" allowFullScreen />}
    </section>

    <section className="card" id="news-history" aria-label="Historical News and Advisories">
      <h3>Historical news and advisories</h3>
      <p>Published ZINGSA advisory records are shown with their original issuance times.</p>
      {history?.some(item => item.state.toLowerCase() === "published") ? <ul>{history.filter(item => item.state.toLowerCase() === "published").map(item =>
        <li key={item.advisory_id}><details><summary>{cat(item.issued_utc)} · {item.statement?.title ?? item.level}</summary><p>{item.statement?.body ?? item.advisory_id}</p>
          {item.forecast_snapshot?.days.map(day => <p key={day.date}>{day.date} UTC · peak Kp {value(day.max_kp)} · R1–R2 {percent(day.r1_r2_percent)} · S1+ {percent(day.s1_percent)}</p>)}
        </details></li>
      )}</ul> : <p>No published advisory records are available from the archive feed.</p>}
      <a href="/space-weather/advisory-centre/">Browse the ZINGSA Advisory Centre</a>
    </section>
  </div>;
}
