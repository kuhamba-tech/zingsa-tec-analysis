import {useEffect, useState} from "react";
import type {HourlyScience, NewsStory} from "@/lib/hourlyScience";
import {provinces} from "./newsProvinces";
import s from "./NewsFrontPage.module.css";

const paths = {
  calendar:"M3 5h18v16H3z M3 10h18 M7 3v4m10-4v4",
  sun:"M17 12a5 5 0 1 0-10 0 5 5 0 0 0 10 0 M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  magnet:"M5 3h5v11a2 2 0 0 0 4 0V3h5v11a7 7 0 0 1-14 0z M5 8h5m4 0h5",
  signal:"M12 20V10m-3 4a4 4 0 0 1 0-6m6 0a4 4 0 0 1 0 6M6 17a8 8 0 0 1 0-12m12 0a8 8 0 0 1 0 12",
  globe:"M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20",
  pin:"M12 22Q4 13 4 9a8 8 0 0 1 16 0q0 4-8 13 M15 9a3 3 0 1 0-6 0 3 3 0 1 0 6 0",
  bars:"M3 20v-5m5 5V9m5 11V6m5 14V3",
  news:"M3 5h18v15H3z M7 9h10M7 12h10M7 15h5",
  satellite:"M7 10l7 7 4-4-7-7zM12 6l4-4 6 6-4 4M6 12l-4 4 6 6 4-4M6 7Q3 6 3 3m6 3Q6 5 6 2",
};
function Icon({name}: {name:keyof typeof paths}) {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
function Flag() {
  return <svg viewBox="0 0 30 18" width="26" height="18" aria-hidden="true">
    <path fill="#07853e" d="M0 0h30v18H0z"/><path stroke="#ffd202" strokeWidth="13" d="M0 9h30"/>
    <path stroke="#e21d2a" strokeWidth="8" d="M0 9h30"/><path stroke="black" strokeWidth="2.6" d="M0 9h30"/>
    <path fill="white" stroke="#111" strokeWidth=".5" d="M0 0l12 9L0 18"/>
    <path fill="#e32424" d="M5 4l1 3h3L7 9l1 4-3-2-3 2 1-4-2-2h3z"/><circle fill="#ffd202" cx="5" cy="9" r="1.8"/>
  </svg>;
}
const tabs = ["All News","International News","National News","Regional News","Weekly Review"] as const;
const topics = [
  ["International Space Weather","Solar, geomagnetic and ionospheric events","globe"],
  ["Zimbabwe National News","Countrywide observations and analysis","flag"],
  ["Regional News (10 Provinces)","Local observations across Zimbabwe","pin"],
  ["Impacts & Applications","Agriculture, mining, surveying and aviation","satellite"],
] as const;
const date = new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"Africa/Harare"});
const solarImage="/images/news-solar-eruption.jpg";
const antenna="/hardware/ar20_radome.png";
const readKey="zingsa.news.reads";
type TrendPoint = {t:string; v:number};
type Props = {
  stories: NewsStory[]; national: NewsStory[]; regional:(story:NewsStory)=>boolean;
  local?: HourlyScience["public_news"]; stamp:string; solar:string; magnetic:string;
  ionosphere:string; gnss:string; fallback:string; summary:string;
  sunImage?: string | null; trend?: TrendPoint[];
  openStory:(story:NewsStory)=>void;
};
function Sparkline({points}: {points: TrendPoint[]}) {
  const values = points.map(point => point.v).filter(value => Number.isFinite(value));
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const line = values.map((value, index) => {
    const x = (index / (values.length - 1)) * 72;
    const y = 22 - ((value - min) / span) * 18;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return <svg className={s.spark} viewBox="0 0 72 26" role="img" aria-label={`National TEC from ${values[0].toFixed(1)} to ${values[values.length - 1].toFixed(1)} TECU`}>
    <polyline fill="none" stroke="#1aa36a" strokeWidth="2" points={line}/>
  </svg>;
}
function ProvinceMap({local}: Pick<Props,"local">) {
  const [focus,setFocus]=useState("");
  const rows=provinces.map(p=>{
    const area=local?.provinces?.[p.name];
    const pct=area && area.matched>=2 && Number.isFinite(area.percent) ? area.percent! : null;
    const color=pct==null?"#40586e":pct>20?"#ff8b28":pct>5?"#ffd45b":pct< -20?"#378ff8":pct< -5?"#58c4df":"#92dabc";
    return {...p,pct,color,text:pct==null?"—":(pct>0?"+":"")+pct.toFixed(1)+"%"};
  });
  return <section className={s.box}>
    <h3><Icon name="pin"/>Regional Space Weather (Zimbabwe)</h3>
    <div className={s.mapGrid}>
      <div><svg viewBox="-5 -5 415 365" role="img" aria-label="Provincial TEC deviations, listed in the adjacent table">
        {rows.map(p=><path key={p.code} d={p.path} fill={p.color} stroke={focus===p.code?"#7ae5ff":"#9bafc3"} strokeWidth={focus===p.code?4:1} onMouseEnter={()=>setFocus(p.code)} onMouseLeave={()=>setFocus("")}><title>{p.name+" "+p.text}</title></path>)}
        {rows.map(p=><text key={p.code} x={p.x} y={p.y+6} pointerEvents="none" textAnchor="middle" fontSize="18" fontWeight="800" fill={p.pct==null?"#ffffff":"#021329"}>{p.code}</text>)}
      </svg>
      <div className={s.legend}><span>Below</span><span>Near usual</span><span>Above</span></div></div>
      <table><thead><tr><th>Province</th><th>TEC deviation</th></tr></thead>
        <tbody>{rows.sort((a,b)=>(b.pct??-Infinity)-(a.pct??-Infinity)).map(p=><tr key={p.code} onMouseEnter={()=>setFocus(p.code)} onMouseLeave={()=>setFocus("")} data-focus={focus===p.code}>
          <td>{p.name}</td><td style={{color:p.pct==null?"#adc3d7":p.pct>5?"#ffb35a":p.pct< -5?"#70c8ff":"#66efc0"}}>{p.text}</td></tr>)}</tbody>
      </table>
    </div>
    <div className={s.mapFoot}><small>Grey or — means insufficient data.<br/>Near usual is within ±5%.</small><a href="#regional-news">View regional news →</a></div>
    <small>Map adapted from <a href="https://www.geoboundaries.org/api/current/gbOpen/ZWE/ADM1/">ZIMSTAT / OCHA via geoBoundaries</a> · <a href="https://creativecommons.org/licenses/by/3.0/igo/">CC BY 3.0 IGO</a></small>
  </section>;
}

export default function NewsFrontPage({stories,national,regional,local,stamp,solar,magnetic,ionosphere,gnss,fallback,summary,sunImage,trend,openStory}:Props) {
  const liveSun = sunImage || solarImage;
  const [tab,setTab]=useState(0);
  const [slide,setSlide]=useState(0);
  const [popular,setPopular]=useState(false);
  const [reads,setReads]=useState<Record<string,number>>({});
  useEffect(()=>{try {setReads(JSON.parse(localStorage.getItem(readKey)||"{}")||{});} catch {}},[]);
  function read(story:NewsStory) {
    const next={...reads,[story.id]:(reads[story.id]||0)+1};
    setReads(next);
    try {localStorage.setItem(readKey,JSON.stringify(next));} catch {}
    openStory(story);
  }
  function choose(i:number) {
    setTab(i);setSlide(0);setPopular(false);
    if(i===4) document.getElementById("weekly-news")?.scrollIntoView();
  }
  const group=(story:NewsStory)=>story.template==="weekly_review"?4:regional(story)?3:
    story.category==="international" || story.category==="forecast"?1:
    ["today","tec","gnss","infrastructure"].includes(story.category)?2:0;
  const pool=stories.filter(story=>!tab||group(story)===tab);
  const latest=[...pool].sort((a,b)=>Date.parse(b.updated_at)-Date.parse(a.updated_at));
  const current=pool.filter(story=>!story.status || story.status==="live" || story.status==="open");
  const leads=(current.length?current:pool).slice(0,4);
  const lead=leads[slide]||leads[0];
  const list=popular?latest.filter(a=>reads[a.id]).sort((a,b)=>reads[b.id]-reads[a.id]):latest;
  const main=national[0];
  const stats=[["Solar Activity",solar,"sun"],["Geomagnetic Activity",magnetic,"magnet"],["Ionosphere (Zimbabwe)",ionosphere,"signal"],["GNSS Conditions",gnss,"satellite"]] as const;
  const label=(story:NewsStory)=>group(story)?tabs[group(story)].replace(" News",""):"Space weather";
  const photo=(story:NewsStory)=>story.visual?.type==="image"?story.visual.url:group(story)===2?antenna:group(story)===3?"/images/blue-marble-observatory.webp":liveSun;
  return <div className={s.front}>
    <div className={s.ribbon}>
      <div><Icon name="calendar"/><div><strong>Space Weather Today</strong><small>Zimbabwe · {stamp}</small></div></div>
      {stats.map(([name,value,icon])=><div key={name}><Icon name={icon}/><div><small>{name}</small><b>{value}</b></div></div>)}
      <a href="#public-noaa-outlook"><Icon name="calendar"/>3-Day Outlook →</a>
    </div>
    <nav className={s.tabs} aria-label="Public news sections">{tabs.map((name,i)=><button key={name} aria-pressed={tab===i} onClick={()=>choose(i)}>
      {i===2?<Flag/>:i!==0?<Icon name={i===1?"globe":i===3?"pin":"bars"}/>:null}{name}</button>)}</nav>
    <div className={s.layout}>
      <div className={s.left}>
        <div className={s.top}>
          <div className={s.hero} aria-label="Featured news">
            <div key={lead?.id} className={s.backdrop} style={{backgroundImage:`url("${lead?.visual?.type==="image"?lead.visual.url:liveSun}")`}}/>
            {lead?.visual?.type!=="image"&&<span className={s.credit}>{sunImage?"NASA/SDO · Live":<a href="https://science.nasa.gov/photojournal/magnificent-outburst/">NASA/SDO · Archive</a>}</span>}
            <div className={s.copy} aria-live="polite">
              <span>{lead?label(lead):tabs[tab]}</span>
              <h2 data-news-headline>{lead?.headline||(tab?"No published stories in this section":fallback)}</h2>
              <p>{lead?.preview||(!tab?summary:"Explore the latest observations and assessments below.")}</p>
              <div>{lead&&<small>{lead.reading_minutes||1} min read　·　{date.format(new Date(lead.updated_at))}</small>}
                {lead?<button onClick={()=>read(lead)}>Read more →</button>:<a href={tab===3?"#regional-news":"#national-news"}>View reports →</a>}</div>
            </div>
            <div className={s.dots}>{leads.length>1&&leads.map((item,i)=><button key={item.id} aria-label={"Show story "+(i+1)} aria-pressed={lead===item} onClick={()=>setSlide(i)}/>)}</div>
          </div>
          <section className={s.box}>
            <div className={s.switcher}>{["Latest News","Most Read"].map((name,i)=><button key={name} aria-pressed={popular===!!i} onClick={()=>setPopular(!!i)}>{name}</button>)}</div>
            {popular&&<small>On this device</small>}
            {list.slice(0,4).map(item=><button className={s.row} key={item.id} onClick={()=>read(item)}>
              <span className={s.thumb} style={{backgroundImage:`url("${photo(item)}")`}}/>
              <span><b>{item.headline}</b><small><em data-group={group(item)}>{label(item)}</em> {date.format(new Date(item.updated_at))}</small></span>
            </button>)}
            {!list.length&&<p>{popular?"Open a story to start your reading list.":"No published stories available."}</p>}
          </section>
        </div>
        <section className={s.box}>
          <h3><Icon name="news"/>News by Category</h3>
          <div className={s.topics}>{topics.map(([name,description,icon],i)=><button key={name} onClick={()=>{
            if(i===3) document.getElementById("news-impacts")?.scrollIntoView();
            else {choose(i+1);document.getElementById("news-front")?.scrollIntoView();}
          }}>{icon==="flag"?<Flag/>:<Icon name={icon}/>}<b>{name}</b><span>{description}</span><i>→</i></button>)}</div>
        </section>
      </div>
      <aside>
        <section className={s.box}>
          <h3><Flag/>Zimbabwe National Space Weather{trend && <Sparkline points={trend}/>}</h3>
          <div className={s.national}><div role="img" aria-label="GNSS reference antenna"/>
            <div><h4>{main?.headline||"Zimbabwe’s current assessment"}</h4><p>{main?.preview||summary}</p>
              <div><em>National</em>{main && <small>{main.reading_minutes||1} min read</small>}{main?<button onClick={()=>read(main)}>Read more →</button>:<a href="#national-news">National news →</a>}</div>
            </div>
          </div>
        </section>
        <ProvinceMap local={local}/>
      </aside>
    </div>
  </div>;
}
