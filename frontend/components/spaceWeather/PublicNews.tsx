import NewsFrontPage from "./NewsFrontPage";
import { useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { LiveStationVtecSeries, SolarActivityFull, SpaceWeatherCurrent } from "@/lib/types";
import { MetricCardIcon } from "./MetricCardIcons";
import type { MetricKey } from "@/lib/spaceWeatherMetrics";
import type { HourlyScience, NewsStory, NewsTodayItem } from "@/lib/hourlyScience";
import type { SolarBriefOutlookDay } from "@/lib/api";
import DeferredMount from "./DeferredMount";
import styles from "./PublicNews.module.css";

const NewsTecHeatMap = dynamic(() => import("./NewsTecHeatMap"), {
  ssr: false,
  loading: () => (
    <div className={styles.heatMapLoading} role="status">
      Loading live TEC map…
    </div>
  ),
});

const hour = 3600000;
const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Harare", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
function cat(value?: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? fmt.format(new Date(value)) + " CAT" : "Unavailable";
}
function fresh(value: string | null | undefined, now: number, hours: number) {
  const age = now - Date.parse(value || "");
  return age >= 0 && age <= hour * hours;
}
function signed(value: number) {
  return (value > 0 ? "+" : "") + value.toFixed(1);
}

const bands = ["Northern", "Central", "Southern"];
const sectors = [
  ["Agriculture and surveying", "Tractor guidance and boundary surveys depend on precise positioning. Receiver checks can reveal errors that a regional average misses."],
  ["Mining and construction", "Machine guidance relies on local corrections. Site checks help distinguish a signal problem from a change in ground position."],
  ["Aviation and telecommunications", "Radio conditions vary along a route. A solar flare can affect shortwave reception on the daylight side of Earth."],
  ["Electricity and satellites", "Operators use local current measurements and satellite telemetry to assess equipment performance. Global activity alone cannot confirm damage."],
];

const categories: [string, string][] = [
  ["latest", "Latest Space Weather News"], ["today", "Zimbabwe Space Weather Today"],
  ["international", "International Space Weather"], ["tec", "Zimbabwe TEC Intelligence"],
  ["regional", "Regional Ionospheric Conditions"], ["gnss", "GNSS and Technology"],
  ["infrastructure", "Infrastructure Protection"], ["forecast", "Space Weather Forecast"],
  ["education", "Space Weather Education"], ["science", "Scientific Discoveries"],
];
const categoryLabel = Object.fromEntries(categories);
const emptyCategory: Record<string, string> = {
  science: "No verified scientific discoveries have been published yet. Stories appear here only after source verification.",
};
const pageSize = 9;

/** One reading on a five-level scale. Level is null when the measurement is missing, stale or has no reference. */
type Gauge = { key: string; label: string; level: number | null; word: string; value: string; note: string };
type GaugeGroup = { key: "sun" | "magnetosphere" | "ionosphere"; title: string; subtitle: string; gauges: Gauge[] };

const levelColours = ["#3fd68f", "#a6e05a", "#ffbd64", "#ff8a4c", "#ff6b6b"];
const levelNames = ["Quiet", "Elevated", "Active", "Strong", "Extreme"];

/** 1 plus the number of thresholds the value has reached. */
function rank(value: number, cuts: number[]) {
  return 1 + cuts.filter(cut => value >= cut).length;
}

function GroupIcon({kind}: {kind: GaugeGroup["key"]}) {
  const common = {width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6,
    strokeLinecap: "round" as const, "aria-hidden": true};
  if (kind === "sun") return <svg {...common}><circle cx="12" cy="12" r="4.2"/>
    {[0, 45, 90, 135, 180, 225, 270, 315].map(a => <line key={a} x1="12" y1="2.6" x2="12" y2="5.2" transform={`rotate(${a} 12 12)`}/>)}</svg>;
  if (kind === "magnetosphere") return <svg {...common}><circle cx="12" cy="12" r="2.2"/>
    <path d="M12 9.8C12 4 20 4 20 12S12 20 12 14.2"/><path d="M12 9.8C12 4 4 4 4 12s8 8 8 2.2"/></svg>;
  return <svg {...common}><path d="M3 18c3-8 15-8 18 0"/><path d="M6 18c2-5 10-5 12 0"/><path d="M9.5 18c1-2 3-2 4 0"/></svg>;
}

function GaugeBar({gauge}: {gauge: Gauge}) {
  const {level} = gauge;
  return <div className={styles.gauge} role="img"
    aria-label={gauge.label + ": " + gauge.word + (level ? ", level " + level + " of 5" : "")}>
    <span className={styles.gaugeLabel}>{gauge.label}</span>
    <div className={styles.bar + (level == null ? " " + styles.barOff : "")} aria-hidden="true">
      {[5, 4, 3, 2, 1].map(step => {
        const on = level != null && step <= level;
        return <i key={step} className={on ? styles.on + (step === level ? " " + styles.current : "") : undefined}
          style={on ? {background: levelColours[step - 1], color: "#03101c"} : undefined}>
          {step === level ? "Lv." + step : ""}</i>;
      })}
    </div>
    <b className={styles.gaugeWord} style={level ? {color: levelColours[level - 1]} : undefined}>{gauge.word}</b>
    <span className={styles.gaugeValue}>{gauge.value}</span>
    <span className={styles.gaugeNote}>{gauge.note}</span>
  </div>;
}

/** Current-status board: every gauge comes from a live measurement, and a missing one is shown as unavailable. */
function StatusBoard({groups, updated}: {groups: GaugeGroup[]; updated: string}) {
  return <div className={styles.board} aria-label="Current space weather status">
    <div className={styles.boardHead}>
      <span>Current status</span>
      <span className={styles.legend} aria-label="Level scale">
        {levelNames.map((name, index) => <span key={name}>
          <i style={{background: levelColours[index]}}/>Lv.{index + 1} {name}</span>)}
      </span>
      <span>{updated}</span>
    </div>
    <div className={styles.groups}>
      {groups.map(group => <div key={group.key} className={styles.group + " " + styles["group_" + group.key]}>
        <div className={styles.groupHead}><GroupIcon kind={group.key}/>
          <span><b>{group.title}</b><span>{group.subtitle}</span></span></div>
        <div className={styles.gauges}>{group.gauges.map(gauge => <GaugeBar key={gauge.key} gauge={gauge}/>)}</div>
      </div>)}
    </div>
  </div>;
}

function storyCategories(story: NewsStory) {
  return story.categories?.length ? story.categories : [story.category];
}

function isRegional(story: NewsStory) {
  if (story.template === "storm_tec_enhancement") return false;
  return story.category === "regional" || storyCategories(story).includes("regional") ||
    ["local_disturbance_quiet", "regional_enhancement_quiet"].includes(story.template) ||
    (story.template === "negative_disturbance" && /Across (Northern|Central|Southern|Eastern|Western) Zimbabwe/i.test(story.headline));
}

function StoryVisual({story}: {story: NewsStory}) {
  const visual = story.visual;
  if (!visual) return <div className={styles.tile}>{categoryLabel[story.category] || story.category}</div>;
  const heatMap = visual.type === "station_tec" || visual.type === "cors_network";
  return <figure className={styles.visual}>
    {visual.type === "image"
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={visual.url} alt={visual.alt} loading="lazy" decoding="async"/>
      : heatMap
        ? <DeferredMount minHeight={420} fallback={<div className={styles.heatMapLoading} role="status">Loading live TEC map…</div>}>
            <NewsTecHeatMap />
          </DeferredMount>
        : null}
    <figcaption>{heatMap ? "Live Zimbabwe TEC heat map" : visual.caption}{visual.time ? " · " + cat(visual.time) : ""} · {visual.credit}</figcaption>
  </figure>;
}

function StoryCard({story, hideMaps = false}: {story: NewsStory; hideMaps?: boolean}) {
  const mapVisual = story.visual?.type === "station_tec" || story.visual?.type === "cors_network";
  const live = story.status === "live";
  const state = live ? "Live" : story.status === "open" ? (story.version > 1 ? "Updated" : "") :
    story.status === "superseded" ? "Superseded" : story.status === "resolved" || story.status === "closed" ? "Resolved" : "";
  return <article id={"story-" + story.id} className={styles.card + (story.severity >= 3 ? " " + styles.breaking : "")}>
    {!(hideMaps && mapVisual) && <StoryVisual story={story}/>}
    <div className={styles.cardBody}>
      <div className={styles.label}>{categoryLabel[story.category] || story.category} &middot; {Math.max(1, story.reading_minutes || 1)} min read
        {story.severity >= 3 && <span className={styles.badge + " " + styles.badgeAlert}>Breaking</span>}
        {state && <span className={styles.badge}>{state}</span>}</div>
      <h3>{story.headline}</h3>
      <p>{story.preview || story.body[0]}</p>
      <details><summary>Read the full story</summary>
        {story.sections?.length ?
          story.sections.map(section => <div key={section.key} className={styles.section}>
            <h4>{section.title}</h4><p>{section.text}</p>
          </div>) :
          story.body.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        {!!story.updates?.length && <ul className={styles.updates}>
          {story.updates.map(u => <li key={u.at + u.note}>{cat(u.at)}: {u.note}</li>)}
        </ul>}
      </details>
      <div className={styles.meta}>
        <span>{live ? "Assessed " + cat(story.updated_at) : "Published " + cat(story.published_at)}</span>
        {!live && story.updated_at !== story.published_at && <span>Updated {cat(story.updated_at)}</span>}
        <span>Source: {story.sources.join(", ")}</span>
      </div>
      <div className={styles.actions}>
        <a href={story.analysis_url || "/space-weather/?tab=analysis"}>Read the scientific analysis &rarr;</a>
        {story.links?.map(link => <a key={link.url} href={link.url}>{link.label} &rarr;</a>)}
      </div>
    </div>
  </article>;
}

const readingIcons: Record<string, MetricKey> = {
  solar:"solar_activity", geomagnetic:"geomagnetic_storm", ionosphere:"zimbabwe_iono",
  tec_deviation:"zimbabwe_iono", regional:"stations", gnss:"gnss_risk",
  infrastructure:"imf_bz", outlook:"solar_wind", daytime:"solar_activity",
  nighttime:"zimbabwe_iono", radio:"solar_flare", mining:"geomagnetic_storm",
  agriculture:"gnss_risk", surveying:"stations",
};

function TodayReading({item}: {item:NewsTodayItem}) {
  const {key, label, status, detail, tone} = item;
  const value = status.match(/(?:^|level )([ABCMX]\d+(?:\.\d+)?)(?: |$)/)?.[1]
    || status.match(/Kp [0-9.]+(?=\)|$)/)?.[0]
    || status.match(/[+-]\d+(?:\.\d+)?%/)?.[0]
    || status;
  const tint = tone === "off" ? "#b0c4d7" : tone === "alert" ? "#ff6969" :
    tone === "watch" ? "#ffbd24" : key === "solar" || key === "radio" ? "#ffcf33" :
    key === "regional" || key === "tec_deviation" ? "#42caff" : "#00ff99";
  const note = value !== status ? status : null;
  return <ReadingCard icon={readingIcons[key] || "stations"} label={label} value={value}
    tint={tint} note={note} detail={detail}/>;
}

function ReadingCard({icon,label,value,tint,note,detail}: {
  icon:MetricKey; label:string; value:string; tint:string; note?:ReactNode; detail?:ReactNode;
}) {
  const heading = <>
    <span className="sw-metric-icon" aria-hidden="true"><MetricCardIcon metricKey={icon}/></span>
    <span className="sw-metric-label">{label}</span>
    <span className={"sw-metric-value" + (value.length > 32 ? " " + styles.proseValue : "")} style={{color:tint}}>{value}</span>
    {note && <span className={styles.readingNote}>{note}</span>}
  </>;
  return detail ? <details className={styles.reading}>
    <summary className="sw-metric-card">{heading}<span className={styles.expand}>Details</span></summary>
    <div className={styles.explanation}>{detail}</div>
  </details> : <div className={"sw-metric-card "+styles.staticReading}>{heading}</div>;
}

export default function PublicNews({data, status, now, days, renderForecast, solarFeed, current, archive, stations = [], loading = false}: {
  renderForecast?: (days: SolarBriefOutlookDay[]) => ReactNode;
  solarFeed: SolarActivityFull | null; current?: SpaceWeatherCurrent | null; archive?: NewsStory[];
  data: HourlyScience | null; status: string; now: number; days: SolarBriefOutlookDay[];
  stations?: LiveStationVtecSeries[]; loading?: boolean;
}) {
  const [selected, setSelected] = useState("latest");
  const [shown, setShown] = useState(pageSize);
  const news = fresh(data?.public_news?.assessed, now, .5) ? data?.public_news : undefined;
  const local = fresh(news?.latest, now, .5) ? news : undefined;
  const n = local?.national;
  const kp = fresh(news?.kp_time, now, 6) ? news?.kp : null;
  const storm = kp != null ? news?.event.storm : 0;
  const event = local?.event;
  const x = data?.metrics.xray;
  const goes = solarFeed?.feed_status?.goes_xray;
  const live = goes?.fresh && fresh(goes.timestamp, now, .5) && solarFeed?.flux != null;
  const flux = live ? solarFeed.flux : fresh(x?.time, now, .5) ? x?.latest : null;
  const snapshot = fresh(current?.updated_utc, now, 3) && current?.kp != null &&
    current.kp >= 0 && current.kp <= 9 ? current : null;
  const latestStations = new Map<string, { value: number; time: string }>();
  for (const row of stations) {
    const code = row.station.toLowerCase().replace(/_+$/, "");
    for (const point of row.points) {
      if (!code || !fresh(point.time, now, .25) || !Number.isFinite(point.vtec_tecu) || point.vtec_tecu <= 0) continue;
      const previous = latestStations.get(code);
      if (!previous || Date.parse(point.time) > Date.parse(previous.time)) {
        latestStations.set(code, { value: point.vtec_tecu, time: point.time });
      }
    }
  }
  const stationValues = [...latestStations.values()];
  const stationMean = stationValues.length
    ? stationValues.reduce((sum, row) => sum + row.value, 0) / stationValues.length : null;
  const latestStationTime = stationValues.reduce<string | null>((latest, row) =>
    !latest || Date.parse(row.time) > Date.parse(latest) ? row.time : latest, null);
  const solar = flux == null || flux <= 0 ? "Data unavailable" :
    flux >= 1e-4 ? "X-class level" : flux >= 1e-5 ? "M-class level" : flux >= 1e-6 ? "C-class level" : "Below C-class";
  const global = kp == null ? (snapshot ? "Snapshot Kp " + snapshot.kp : "Data unavailable") : storm ? "G" + storm + " storm" : "Below storm level";
  const currentForecast = (items: SolarBriefOutlookDay[]) => items.filter(d => d.date.slice(0,10) >= new Date(now).toISOString().slice(0,10)
    && Date.parse(d.date.slice(0,10)) < now + 72 * hour
    && fresh(d.geomag_issued_utc || d.issued_utc, now, 36)
    && d.max_kp != null && d.max_kp >= 0 && d.max_kp <= 9).slice(0,3);
  const dailyForecast = currentForecast(days);
  const forecast = dailyForecast.length ? dailyForecast : currentForecast(data?.forecast || []);
  const regions = Object.entries(local?.regions || {});
  const area = event?.area;
  const scope = area === "Zimbabwe" ? n : area ? local?.regions[area] : undefined;
  const place = area && area !== "Zimbabwe" ? area.toLowerCase() + " Zimbabwe" : "Zimbabwe";
  const anomaly = !!event?.direction && scope?.direction === event.direction &&
    scope.matched >= (area === "Zimbabwe" ? 5 : 2) && scope.percent != null &&
    Number.isFinite(scope.percent) && Math.sign(scope.percent) === event.direction;
  const higher = event?.direction === 1;
  const night = local?.latest && (new Date(Date.parse(local.latest) + 2 * hour).getUTCHours() >= 20 ||
    new Date(Date.parse(local.latest) + 2 * hour).getUTCHours() < 5);
  const speed = data?.metrics.speed;
  const fast = speed?.latest != null && speed.latest >= 500 && fresh(speed.time, now, .5);
  const recovery = kp != null && news?.event.kind === "recovery";
  const watch = forecast.some(d => d.max_kp! >= 5);
  const category = storm ? "Breaking space weather news" : anomaly ?
    (night ? "Nighttime ionospheric news" : "Zimbabwe TEC news") :
    recovery ? "International space weather" : fast ? "National infrastructure" :
    watch ? "Space weather outlook" : n ? "Satellite navigation news" : "Space weather education";
  const title = storm ? "Global magnetic storm puts satellite navigation in focus" :
    anomaly ? "Stations in " + place + " record " + (higher ? "higher" : "lower") +
      " electron levels" + (night ? " overnight" : "") + (kp != null && kp < 4 ? " despite quiet global conditions" : "") :
    recovery ? "Global magnetic activity drops below storm level" :
    fast ? "Fast solar wind reaches Earth. What does it mean for Zimbabwe?" :
    watch ? "NOAA forecasts possible magnetic storm conditions" :
    n ? "Zimbabwe tracks the path of GPS signals through the upper atmosphere" :
    "How Zimbabwe’s survey stations help us understand GPS";
  const intro = storm ? "Global monitors recorded a G" + storm + " magnetic storm. Its effects can vary by location." :
    fast ? "Solar wind reached " + Math.round(speed.latest!) + " km/s. " +
      (kp == null ? "A current global magnetic assessment is unavailable." : "Magnetic activity remains below storm level.") :
    kp == null ? snapshot ? "The latest global magnetic snapshot reports Kp " + snapshot.kp + ". Conditions can vary across Zimbabwe." :
      "Global magnetic readings are currently unavailable. Conditions can vary across Zimbabwe." :
    "Global magnetic activity is below storm level. Local conditions can still vary across Zimbabwe.";
  const why = storm ?
    "A magnetic storm begins when the solar wind carries a magnetic field that points opposite to Earth's. Energy then flows into the upper atmosphere and can change how many electrons it holds." :
    fast ? "Fast solar wind usually comes from open regions in the Sun's magnetic field or from eruptions. It compresses and stirs Earth's magnetic field, and can raise geomagnetic activity if its own field points southward." :
    anomaly ? "Electron content follows sunlight, the season, atmospheric winds and electric fields as well as space weather. A departure from the usual level can have any of these causes, and the cause remains unclear." :
    "Navigation signals are slowed by free electrons in the ionosphere. Measuring that delay at each station shows how the ionosphere changes, and why space weather matters to positioning.";
  const change = anomaly && scope?.percent != null ?
    "At " + scope.matched + " stations in " + place + ", electron content averaged " +
    Math.abs(scope.percent).toFixed(1) + "% " + (higher ? "above" : "below") +
    " the usual level for this hour. The cause remains unclear." :
    n?.mean != null ? "Across " + n.count + " reporting stations, electron content averaged " +
      n.mean.toFixed(1) + " TECU. " + (n.delta != null ?
      "The comparison uses the same stations at the same hour." : "More observations are needed to establish the usual range.") :
    stationMean != null ? "The latest readings from " + stationValues.length + " Zimbabwe stations average " +
      stationMean.toFixed(1) + " TECU. A comparison with the usual level is not yet available." :
    "Fresh local readings are unavailable. Survey stations normally track how charged particles change the travel time of satellite signals.";
  const impact = storm || fast ?
    "These readings alone cannot confirm GPS problems or power outages. Operators need local equipment measurements." :
    anomaly || watch ? "Farmers using tractor guidance and surveyors should check positioning accuracy. These readings alone cannot confirm GPS disruption." :
    news?.lesson || "Small timing differences matter more for precise land surveys than for everyday directions.";
  const next = watch ? "NOAA forecasts possible storm conditions. Effects in Zimbabwe remain uncertain." :
    forecast.length ? "NOAA forecasts activity below storm level for the dates shown. Local monitoring continues." :
    "The current forecast is unavailable. The next station readings will help track local changes.";
  const peak = regions.filter(([,r]) => r.percent != null).sort((a,b) => Math.abs(b[1].percent!) - Math.abs(a[1].percent!))[0];
  const complete = (story: NewsStory) => !!story.headline && !!story.body?.length && !!story.sources?.length;
  // Live stories are what the current measurements support. A published story for the same open event is the
  // same story, so only one is shown. Older, resolved or scheduled stories come from the archive.
  const liveStories = (data?.news_candidates || []).filter(story =>
    story.status === "live" && fresh(story.updated_at, now, .5) && complete(story));
  const liveTemplates = new Set(liveStories.map(story => story.template));
  const published = (archive || []).filter(story => complete(story) &&
    !(story.status === "open" && liveTemplates.has(story.template)));
  const priority = (story: NewsStory) => now - Date.parse(story.updated_at) < 24 * hour ? story.severity : 0;
  const stories = [...liveStories, ...published]
    .filter((story, index, all) => all.findIndex(item => item.id === story.id || item.headline === story.headline) === index)
    .sort((a, b) => priority(b) - priority(a) || Date.parse(b.updated_at) - Date.parse(a.updated_at));
  const inCategory = (key: string) => key === "latest" ? stories :
    stories.filter(story => key === "regional" ? isRegional(story) : storyCategories(story).includes(key));
  // Reserve space for both desks before paginating the rest of the edition.
  const currentStories = stories.filter(story => fresh(story.updated_at, now, 24) &&
    story.status !== "resolved" && story.status !== "superseded");
  const national = currentStories.filter(story => !isRegional(story) &&
    ["today", "tec", "gnss", "infrastructure"].includes(story.category)).slice(0, 3);
  const regional = currentStories.filter(isRegional).slice(0, 3);
  const featured = new Set([...national, ...regional]);
  const visible = inCategory(selected).filter(story => !featured.has(story));
  const matchesAbove = inCategory(selected).filter(story => featured.has(story));
  const today = fresh(data?.news_today?.updated, now, .5) ? data?.news_today : undefined;
  const outlook = fresh(data?.news_outlook?.updated, now, .5) ? data?.news_outlook : undefined;
  const outlookDay = (date: string) => outlook?.verified_international.days.find(d => d.date === date.slice(0, 10));
  const anyHistory = news?.weekly.some(day => bands.some(b => typeof day[b] === "number"));
  const graphics = renderForecast?.(forecast.map(day => {
    const probabilities = outlookDay(day.date)?.probabilities;
    const valid = (value?: number | null) => value != null && value >= 0 && value <= 100 ? value : null;
    const solarFresh = fresh(day.issued_utc, now, 36);
    return {
      ...day,
      g1_percent: valid(day.g1_percent ?? probabilities?.g1_percent),
      g2_percent: valid(day.g2_percent ?? probabilities?.g2_percent),
      g3_g5_percent: valid(day.g3_g5_percent ?? probabilities?.g3_g5_percent),
      r1_r2_percent: solarFresh ? valid(day.r1_r2_percent) : null,
      r3_percent: solarFresh ? valid(day.r3_percent) : null,
      s1_percent: solarFresh ? valid(day.s1_percent) : null,
    };
  }));
  const regionalFallback = !stories.length && anomaly && area !== "Zimbabwe" && !storm;
  const fallbackStory = !stories.length && (
    <article>
        <div className={styles.label}>{category} · 1 min read</div>
        <h2>{title}</h2>
        <p><b>What happened</b> {intro}</p>
        <p><b>Why it happened</b> {why}</p>
        <p><b>What is happening now</b> {change}</p>
        <p><b>How it affects Zimbabwe</b> {impact}</p>
        <p><b>What happens next</b> {next}</p>
        <small>Latest local observation · {local?.latest || latestStationTime ? cat(local?.latest || latestStationTime) : "Unavailable"}<br/>Live edition updated · {news ? cat(news.assessed) : loading ? "Loading…" : "Unavailable"}<br/>NOAA SWPC · Powered by the ZINGSA National CORS Network.</small>
        <a href="/space-weather/?tab=analysis">Read the scientific analysis →</a>
      </article>
  );
  function openStory(story: NewsStory) {
    setSelected("latest");
    setShown(Math.max(pageSize, stories.indexOf(story)+1));
    requestAnimationFrame(() => {
      const card = document.getElementById("story-" + story.id);
      const details = card?.querySelector("details");
      if (details) details.open = true;
      card?.scrollIntoView({block:"start"});
      details?.querySelector("summary")?.focus({preventScroll:true});
    });
  }
  const itemStatus = (key:string) => {
    const status = today?.items.find(item => item.key === key)?.status;
    return status && !/unavailable|pending/i.test(status) ? status : undefined;
  };
  const quality = itemStatus("surveying");
  const sunImage = data?.solar_gallery?.find(image => image.key === "aia304")?.url
    || data?.solar?.aia193?.url || data?.solar_gallery?.find(image => image.key === "aia193")?.url || null;
  const frontNational = national.length ? national : stories.filter(story => !isRegional(story) &&
    ["today", "tec", "gnss", "infrastructure"].includes(story.category)).slice(0, 1);
  const readings: NewsTodayItem[] = today?.items?.length ? today.items : [
    {key:"solar",label:"Solar X-rays",status:solar,detail:cat(live ? goes?.timestamp : flux ? x?.time : null),tone:flux ? "ok" : "off"},
    {key:"geomagnetic",label:"Global magnetic activity",status:loading && !news ? "Loading…" : global,
      detail:loading && !news ? "Waiting for the current assessment" : cat(kp != null ? news?.kp_time : snapshot?.updated_utc),
      tone:kp == null ? "off" : storm ? "alert" : "ok"},
    {key:"ionosphere",label:"Zimbabwe station mean",status:n?.mean != null ? n.mean.toFixed(1)+" TECU" : stationMean != null ? stationMean.toFixed(1)+" TECU" : "Data unavailable",
      detail:n?.mean != null ? n.count+" of "+local?.total+" stations" : stationMean != null ? stationValues.length+" stations \u00b7 latest snapshot" : loading ? "Loading station data…" : "No fresh station readings",
      tone:n?.mean != null || stationMean != null ? "ok" : "off"},
    {key:"tec_deviation",label:"Change from usual",status:n?.percent != null ? signed(n.percent)+"%" : loading && !news ? "Loading…" : "Insufficient reference data",
      detail:news ? (n?.matched || 0)+" matched stations" : "Historical comparison unavailable",tone:n?.percent != null ? "ok" : "off"},
  ];
  return <div className={styles.edition} id="news-front">
  <NewsFrontPage stories={stories} national={frontNational} regional={isRegional} local={local}
    stamp={cat(today?.assessed || news?.assessed || latestStationTime)}
    solar={itemStatus("solar") || solar}
    magnetic={itemStatus("geomagnetic") || (kp != null ? global + " (Kp " + kp + ")" : snapshot ? "Kp " + snapshot.kp + (snapshot.kp! >= 5 ? " (storm level)" : " (below storm level)") : global)}
    ionosphere={n?.percent != null ? signed(n.percent) + "% TEC" : stationMean != null ? stationMean.toFixed(1) + " TECU" : itemStatus("ionosphere") || "Pending"}
    gnss={quality?.startsWith("RTK fixes available") ? quality.split(" with ")[0]
      : /within its typical range|no measurable ionospheric/i.test(itemStatus("gnss") || "") ? "Within typical range"
      : /unverified|pending/i.test(quality || itemStatus("gnss") || "") ? "Unverified"
      : itemStatus("gnss") || "Unverified"}
    sunImage={sunImage} trend={data?.series?.vtec}
    fallback={title} summary={today?.answers.zimbabwe || change} openStory={openStory}/>
  <div className={styles.paper}>
    <section className={styles.nationalDesk} aria-labelledby="national-news">
      <h2 id="national-news">National news</h2>
      {national.map(story => <div key={story.id} id={"featured-" + story.id}>
        <StoryCard story={story}/>
      </div>)}
      {!national.length && (fallbackStory && !regionalFallback ? fallbackStory :
        <p>{today?.answers.zimbabwe || (n?.mean != null
          ? `Zimbabwe’s ${n.count} reporting stations recorded an average of ${n.mean.toFixed(1)} TECU.`
          : loading ? "Loading the national assessment\u2026" : "No current national bulletin is available.")}</p>)}
    </section>
    <section className={styles.regionalDesk} aria-labelledby="regional-news">
      <h2 id="regional-news">Regional news</h2>
      {regionalFallback && fallbackStory}
      {!!regional.length && <div className={styles.regionalFeed}>
        {regional.map(story => <div key={story.id} id={"featured-" + story.id}>
          <StoryCard story={story}/>
        </div>)}
      </div>}
      {!regional.length && !regionalFallback && <p>{loading ? "Checking regional reports\u2026" :
        regions.length ? "No new regional stories in the past 24 hours." : "Regional observations are unavailable."}</p>}
      <details className={styles.regionalData}>
        <summary>Compare regional electron content</summary>
        <p>These bars show the average electron content above reporting stations over the past hour. Longer bars mean more electrons.</p>
        {regions.map(([name, r]) => <div className={styles.row} key={name}>
          <span>{name} ({r.count})</span>
          <meter min={0} max={Math.max(1,...regions.map(([,v]) => v.mean || 0))} value={r.mean || 0} aria-label={name + " electron content"}/>
          <b>{r.mean == null ? "Unavailable" : r.mean.toFixed(1) + " TECU"}</b>
        </div>)}
        {!regions.length && <p>Station data unavailable.</p>}
        <small>Station counts in brackets. East and west overlap the latitude bands. Unmeasured areas and provinces remain unclassified.</small>
        <a href="/tec-heatmap/">Explore the live TEC map →</a>
      </details>
    </section>
  </div>
  <section className={styles.today} aria-label="Zimbabwe Space Weather Today">
      <div className="sw-metric-hint">Zimbabwe Space Weather Today &middot; {today || news ? cat(today?.assessed || today?.updated || news?.assessed) : loading ? "Loading assessment…" : "Assessment unavailable"}</div>
      <div className="dashboard-metric-grid sw-metric-grid">
        {readings.map(item => <TodayReading key={item.key} item={item}/>)}
      </div>
      {today && <details className={styles.context}>
        <summary>What these readings mean for Zimbabwe</summary>
        <div className={styles.answers}>
          <div><b>What is happening internationally?</b><span>{today.answers.international}</span></div>
          <div><b>How is Zimbabwe responding?</b><span>{today.answers.zimbabwe}</span></div>
          <div><b>What does it mean for you?</b><span>{today.answers.meaning}</span></div>
        </div>
      </details>}
      {data && !today && <p role="status">Today&rsquo;s detailed summary is unavailable; showing available readings instead.</p>}
      {status && <p role="status">{status}</p>}
      {data && !news && <p role="status">A current national assessment is unavailable.</p>}
      <p>{peak ? "Largest relative change among measured areas · " + peak[0] + " Zimbabwe " + signed(peak[1].percent!) + "%." : loading && !news ? "Loading regional comparisons." : "Regional comparisons lack sufficient reference data."} Local GPS and electricity disruptions cannot be verified from these readings.</p>

      {graphics && <a className={styles.forecastJump} href="#public-noaa-outlook">
        <span>Next three days</span> Aurora, radio and radiation outlook &darr;
      </a>}
    </section>
  <div className={styles.paper}>
    <section aria-label="Space weather news">
      <h2>More news and archives</h2>
      <div className={styles.chips} role="group" aria-label="News categories">
        {categories.map(([key, label]) => <button key={key} type="button" aria-pressed={selected === key}
          className={selected === key ? styles.chipActive : undefined}
          onClick={() => { setSelected(key); setShown(pageSize); }}>
          {label}<span>{inCategory(key).length}</span>
        </button>)}
      </div>
      {selected !== "latest" && matchesAbove.map(story =>
        <a key={story.id} href={"#featured-" + story.id}>{story.headline} &uarr;</a>)}
      {selected === "latest" && !visible.length && stories.length > 0 &&
        <p className={styles.note}>All current stories are in the national and regional sections above.</p>}
      <div className={styles.feed}>
        {visible.slice(0, shown).map(story => <StoryCard key={story.id} story={story} hideMaps/>)}
        {!visible.length && !matchesAbove.length && <div className={styles.empty}>
          {emptyCategory[selected] || (stories.length ? "No stories have been published in this category yet." :
            data ? "No stories are supported by current measurements. Assessment Pending." : "Loading space weather news…")}
        </div>}
      </div>
      {visible.length > shown && <div className={styles.actions}>
        <button type="button" onClick={() => setShown(shown + pageSize)}>Show more stories</button>
      </div>}
    </section>
  </div>
  {graphics && <div id="public-noaa-outlook" className={styles.forecastFeature}>
    {graphics}
    <p>These global forecasts cover mid-latitude auroras, sunlit radio paths and polar flights. See Zimbabwe's measured conditions below.</p>
  </div>}
  <section className={styles.today} aria-label="Three-day outlook" id={graphics ? undefined : "public-noaa-outlook"}>
    <div className="sw-metric-hint">Space weather forecast &middot; Three-day outlook &middot; {cat(outlook?.updated)}</div>
    <h3 className={styles.outlookHeading}>Verified international forecast</h3>
    <div className="dashboard-metric-grid sw-metric-grid">
      {forecast.map(day => {
        const info = outlookDay(day.date);
        const probability = info?.probabilities.g1_percent ?? day.g1_percent;
        const possibleStorm = day.max_kp! >= 5;
        return <ReadingCard key={day.date} icon="geomagnetic_storm"
          label={day.date.slice(0,10) + " UTC"}
          value={possibleStorm ? "Storm levels possible" : "Below storm level"}
          tint={possibleStorm ? "#ffbd24" : "#00ff99"}
          note={<>Peak Kp {day.max_kp}{probability != null && probability >= 0 && probability <= 100 &&
            " \u00b7 G1 probability " + probability + "%"}</>}
          detail={<>NOAA SWPC &middot; Issued {cat(day.geomag_issued_utc || day.issued_utc)}<br/>
            {info?.confidence || "Confidence unavailable"}</>}/>;
      })}
      {!forecast.length && <ReadingCard icon="geomagnetic_storm" label="NOAA SWPC"
        value="Current forecast unavailable." tint="#b0c4d7"/>}
    </div>
    <h3 className={styles.outlookHeading}>What the outlook means for Zimbabwe</h3>
    <div className="dashboard-metric-grid sw-metric-grid">
      <ReadingCard icon="zimbabwe_iono" label="Current Zimbabwe observation"
        value={outlook?.current_zimbabwe.status || "Assessment Pending"}
        tint={outlook?.current_zimbabwe.deviation != null ? "#42caff" : "#b0c4d7"}
        note={outlook?.current_zimbabwe.deviation != null ?
          signed(outlook.current_zimbabwe.deviation) + "% from typical across " + outlook.current_zimbabwe.matched + " of " +
          outlook.current_zimbabwe.total + " stations." : "A current national comparison is not available."}
        detail={<>Assessed {cat(outlook?.current_zimbabwe.assessed)}<br/>This is a measurement, not a forecast.</>}/>
      <ReadingCard icon="solar_wind" label="Conditional local outlook"
        value={outlook?.conditional_local.statements.length ? "Conditional" : "Assessment Pending"}
        tint={outlook?.conditional_local.statements.length ? "#ffcf33" : "#b0c4d7"}
        note={outlook?.conditional_local.statements.join(" ")}
        detail={outlook?.conditional_local.basis || "Reasoning from the international forecast; not a measurement"}/>
      <ReadingCard icon="stations" label="Zimbabwe-specific forecast"
        value={outlook?.zimbabwe_forecast.status || "Assessment Pending"}
        tint={outlook?.zimbabwe_forecast.available ? "#42caff" : "#b0c4d7"}
        detail={outlook?.zimbabwe_forecast.note ||
          "ZINGSA does not publish a national TEC forecast because no validated Zimbabwe-specific model is available."}/>
    </div>
    <div className={styles.outlookFooter}>
      <span>Forecast confidence is shown only where published. Zimbabwe's local response remains uncertain.</span>
      <a href="https://www.swpc.noaa.gov/products/3-day-forecast">View NOAA's forecast &rarr;</a>
    </div>
  </section>
  <div className={styles.paper}>
    <section>
      <div className={styles.label}>Zimbabwe Space Weather Review</div>
      <h3 id="weekly-news">Seven days of regional changes</h3>
      <p>{anyHistory ? "Average difference from the reference in TECU. Blue means above and amber means below. Gaps indicate insufficient history." : "The chart needs matching observations from earlier days."}</p>
      {anyHistory && <div className={styles.week}><span>CAT</span>{news?.weekly.map(d => <span key={d.date}>{d.date.slice(8)}</span>)}
        {bands.map(b => <div key={b}><span>{b}</span>{news?.weekly.map(d => {
          const v = d[b];
          return <span key={d.date} title={d[b+"_hours"]+" comparisons"} style={{color: Number(v)<0 ? "#ffbd64" : "#53d7ff"}}>{typeof v === "number" ? signed(v) : "–"}</span>;
        })}</div>)}
      </div>}
      {anyHistory && bands.map(name => {
        const values = news?.weekly.map(day => day[name]).filter((v): v is number => typeof v === "number") || [];
        return values.length >= 3 ? <p key={name}>{name} stations averaged {signed(values.reduce((a,b) => a+b,0) / values.length)} TECU relative to the reference over {values.length} reporting days.</p> : null;
      })}
      <details><summary>Scientific report and data quality</summary>
        <p>Station means carry equal weight. They do not measure the percentage of Zimbabwe covered. No provincial values are interpolated.</p>
        {n?.median != null && <p>Median {n.median.toFixed(1)} TECU · range {n.low?.toFixed(1)} to {n.high?.toFixed(1)} TECU. {n.hour_change != null && "Matched hourly change " + signed(n.hour_change) + " TECU."}</p>}
        <p>Each station needs at least ten comparable days in the previous {news?.window || 27} days. The provisional screen compares readings with a rolling median and uses median absolute deviation to check unusual changes. It cannot identify their cause.</p>
        {news?.recent_storm && <p>Recent global storm reading in the archive at {cat(news.recent_storm)}. A later local change may be unrelated.</p>}
        {news && <p>Rapid signal variation measurements from {data?.local.roti_station_count ?? 0} stations. Peak ROTI {data?.local.roti_max?.toFixed(2) ?? "unavailable"} TECU/min. Spatial gradient {data?.local.gradient_max?.toFixed(2) ?? "unavailable"} TECU/degree.</p>}
      </details>
    </section>
    <section><div className={styles.label}>GNSS and technology · Infrastructure protection</div>
      <h3 id="news-impacts">What it means for your work</h3>
      {sectors.map(([name,body]) => <details key={name}><summary>{name}</summary><p>{body}</p></details>)}
      <details><summary>Scientific discoveries</summary><p>Research updates will appear here after source verification and editorial review.</p></details>
      <a href="/gic-monitor/">View electricity network monitoring →</a>
    </section>
  </div>
  </div>;
}
