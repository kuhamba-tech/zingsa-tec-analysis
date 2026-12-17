import type { SolarActivityFull, SpaceWeatherCurrent } from "@/lib/types";
import type { HourlyScience } from "@/lib/hourlyScience";
import type { SolarBriefOutlookDay } from "@/lib/api";
import styles from "./PublicNews.module.css";

const hour = 3600000;
const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Harare", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
function cat(value?: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? fmt.format(new Date(value)) + " CAT" : "Pending";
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

export default function PublicNews({data, status, now, days, solarFeed, current}: {
  solarFeed: SolarActivityFull | null; current?: SpaceWeatherCurrent | null;
  data: HourlyScience | null; status: string; now: number; days: SolarBriefOutlookDay[];
}) {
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
  const snapshot = fresh(current?.updated_utc, now, .25) && current?.kp != null &&
    current.kp >= 0 && current.kp <= 9 ? current : null;
  const solar = flux == null || flux <= 0 ? "Data unavailable" :
    flux >= 1e-4 ? "X-class level" : flux >= 1e-5 ? "M-class level" : flux >= 1e-6 ? "C-class level" : "Below C-class";
  const global = kp == null ? (snapshot ? "Snapshot Kp " + snapshot.kp : "Data unavailable") : storm ? "G" + storm + " storm" : "Below storm level";
  const forecast = (days.length ? days : data?.forecast || []).filter(d => d.date.slice(0,10) >= new Date(now).toISOString().slice(0,10)
    && Date.parse(d.date.slice(0,10)) < now + 72 * hour
    && fresh(d.geomag_issued_utc || d.issued_utc, now, 36)
    && d.max_kp != null && d.max_kp >= 0 && d.max_kp <= 9).slice(0,3);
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
      (kp == null ? "The global magnetic assessment is pending." : "Magnetic activity remains below storm level.") :
    kp == null ? "The latest global magnetic assessment is pending. Conditions can vary across Zimbabwe." :
    "Global magnetic activity is below storm level. Local conditions can still vary across Zimbabwe.";
  const change = anomaly && scope?.percent != null ?
    "At " + scope.matched + " stations in " + place + ", electron content averaged " +
    Math.abs(scope.percent).toFixed(1) + "% " + (higher ? "above" : "below") +
    " the usual level for this hour. The cause remains unclear." :
    n?.mean != null ? "Across " + n.count + " reporting stations, electron content averaged " +
      n.mean.toFixed(1) + " TECU. " + (n.delta != null ?
      "The comparison uses the same stations at the same hour." : "More observations are needed to establish the usual range.") :
    "Fresh local readings are unavailable. Survey stations normally track how charged particles change the travel time of satellite signals.";
  const impact = storm || fast ?
    "These readings alone cannot confirm GPS problems or power outages. Operators need local equipment measurements." :
    anomaly || watch ? "Farmers using tractor guidance and surveyors should check positioning accuracy. These readings alone cannot confirm GPS disruption." :
    news?.lesson || "Small timing differences matter more for precise land surveys than for everyday directions.";
  const next = watch ? "NOAA forecasts possible storm conditions. Effects in Zimbabwe remain uncertain." :
    forecast.length ? "NOAA forecasts activity below storm level for the dates shown. Local monitoring continues." :
    "The forecast is pending. The next station readings will help track local changes.";
  const peak = regions.filter(([,r]) => r.percent != null).sort((a,b) => Math.abs(b[1].percent!) - Math.abs(a[1].percent!))[0];
  const stories = (data?.news_candidates || []).filter(story => {
    const words = story.body?.join(" ").trim().split(/\s+/).length || 0;
    return story.status === "live" && fresh(story.updated_at, now, .5) &&
      story.sources?.length && story.headline && words >= 50 && words <= 90;
  }).sort((a, b) => b.severity - a.severity)
    .filter((story, index, all) => all.findIndex(item => item.headline === story.headline) === index);
  const anyHistory = news?.weekly.some(day => bands.some(b => typeof day[b] === "number"));
  return <div className={styles.paper}>
    <header>
      <div><strong>ZINGSA SPACE WEATHER NEWS</strong><br/>National Space Weather Intelligence Platform</div>
      <span>Global Events. Local Observations. Real-World Impacts.</span>
    </header>
    <section>
      <div className={styles.label}>Zimbabwe Space Weather Today · {cat(news?.assessed)}</div>
      <div className={styles.stats}>
        <div>Solar X-rays<b>{solar}</b>{cat(live ? goes?.timestamp : flux ? x?.time : null)}</div>
        <div>Global magnetic activity<b>{global}</b>{cat(kp != null ? news?.kp_time : snapshot?.updated_utc)}</div>
        <div>Zimbabwe station mean<b>{n?.mean != null ? n.mean.toFixed(1) + " TECU" : "Data unavailable"}</b>{n ? n.count + " of " + local?.total + " stations" : "Assessment pending"}</div>
        <div>Change from usual<b>{n?.percent != null ? signed(n.percent) + "%" : "Assessment pending"}</b>{n?.matched || 0} matched stations</div>
      </div>
      {status && <p role="status">{status}</p>}
      {data && !news && <p role="status">A current national assessment is unavailable.</p>}
      <p>{peak ? "Largest relative change among measured areas · " + peak[0] + " Zimbabwe " + signed(peak[1].percent!) + "%." : "Regional comparisons are pending."} Local GPS and electricity disruptions cannot be verified from these readings.</p>

    </section>
    <div className={styles.grid}>
      <article>
        <div className={styles.label}>{category} · 1 min read</div>
        <h2>{title}</h2>
        <p>{intro}</p>
        <p><b>Zimbabwe observations</b> {change}</p>
        <p><b>What it means for you</b> {impact}</p>
        <p><b>Outlook</b> {next}</p>
        <small>Latest local observation · {cat(local?.latest)}<br/>Live edition updated · {cat(news?.assessed)}<br/>NOAA SWPC · Powered by the ZINGSA National CORS Network.</small>
        <a href="/space-weather/?tab=analysis">Read the scientific analysis →</a>
      </article>
      <section>
        <div className={styles.label}>Regional ionospheric conditions</div>
        <h3>Above Zimbabwe</h3>
        <p>These bars show the average electron content above reporting stations over the past hour. Longer bars mean more electrons.</p>
        {regions.map(([name, r]) => <div className={styles.row} key={name}>
          <span>{name} ({r.count})</span>
          <meter min={0} max={Math.max(1,...regions.map(([,v]) => v.mean || 0))} value={r.mean || 0} aria-label={name + " electron content"}/>
          <b>{r.mean == null ? "Pending" : r.mean.toFixed(1) + " TECU"}</b>
        </div>)}
        {!regions.length && <p>Station data unavailable.</p>}
        <small>Station counts in brackets. East and west overlap the latitude bands. Unmeasured areas and provinces remain unclassified.</small>
        <a href="/tec-heatmap/">Explore the live TEC map →</a>
      </section>
    </div>
    {stories.length > 0 && <div className={styles.grid}>
      {stories.map(story => <article key={story.id}>
        <div className={styles.label}>{story.category} &middot; 1 min read</div>
        <h3>{story.headline}</h3>
        {story.body.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        <small>Updated {cat(story.updated_at)} &middot; {story.sources.join(", ")}</small>
        <a href="/space-weather/?tab=analysis">Read the scientific analysis &rarr;</a>
      </article>)}
    </div>}
    <section>
      <div className={styles.label}>Space weather forecast · NOAA SWPC</div>
      <h3>Three-day global outlook</h3>
      <div className={styles.stats}>{forecast.map(d => <div key={d.date}>{d.date.slice(0,10)} UTC
        <b>{d.max_kp! >= 5 ? "Storm levels possible" : "Below storm level"}</b>
        Issued {cat(d.geomag_issued_utc || d.issued_utc)}
      </div>)}</div>
      {!forecast.length && <p>Current forecast unavailable.</p>}
      <small>Forecast confidence unavailable. Zimbabwe’s local response remains uncertain.</small>
      <a href="https://www.swpc.noaa.gov/products/3-day-forecast">View NOAA’s forecast →</a>
    </section>
    <section>
      <div className={styles.label}>Zimbabwe Space Weather Review</div>
      <h3>Seven days of regional changes</h3>
      <p>{anyHistory ? "Average difference from the reference in TECU. Blue means above and amber means below. Gaps indicate insufficient history." : "Assessment pending. The chart needs matching observations from earlier days."}</p>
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
      <h3>What it means for your work</h3>
      {sectors.map(([name,body]) => <details key={name}><summary>{name}</summary><p>{body}</p></details>)}
      <details><summary>Scientific discoveries</summary><p>Research updates will appear here after source verification and editorial review.</p></details>
      <a href="/gic-monitor/">View electricity network monitoring →</a>
    </section>
  </div>;
}
