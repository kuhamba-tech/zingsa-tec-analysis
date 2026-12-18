const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const code = ts.transpileModule(fs.readFileSync("components/spaceWeather/PublicNews.tsx", "utf8"), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const icons = {};
const iconCode = ts.transpileModule(fs.readFileSync("components/spaceWeather/MetricCardIcons.tsx","utf8"), {
  compilerOptions: {jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText;
new Function("exports","require",iconCode)(icons,require);
const component = {};
new Function("exports", "require", code)(component, id => {
  if (id === "./MetricCardIcons") return icons;
  if (id === "./NewsFrontPage") return {default: () => null};
  if (id === "./DeferredMount") return {default: ({fallback}) => fallback};
  if (id === "next/dynamic") return {default: () => () => null};
  return id.endsWith(".css") ? {default:{}} : require(id);
});
const now = Date.parse("2026-12-17T22:00:00Z");
const time = new Date(now).toISOString();
const render = props => renderToStaticMarkup(React.createElement(component.default, {now, days:[], status:"", ...props}));
test("missing observations and stale forecasts stay unavailable", () => {
  const html = render({days:[{date:"2026-12-18", max_kp:9, issued_utc:"2026-12-10"}]});
  assert.match(html,/Data unavailable/);
  assert.match(html,/Current forecast unavailable/);
  assert.doesNotMatch(html,/Below storm level/);
});
test("CAT conversion, measured station means, forecast and observed storm stay separate", () => {
  const data = {metrics:{},local:{}, public_news:{assessed:time,latest:time,kp:7,kp_time:time,
    event:{storm:3},national:{mean:20,count:9,matched:0},total:19,weekly:[],regions:{}}};
  const html = render({data,days:[{date:"2026-12-18",issued_utc:time,max_kp:2}]});
  assert.match(html,/18 Dec, 00:00 CAT/);
  assert.match(html,/G3 storm/);
  assert.match(html,/Below storm level/);
  assert.match(html,/20.0 TECU/);
  assert.doesNotMatch(render({data, now:now+3600000}),/G3 storm|20.0 TECU/);
});

test("nighttime regional story needs a matched reference and stays concise", () => {
  const region = {mean:22,count:3,matched:3,direction:1,percent:12.6};
  const data = {metrics:{},local:{},public_news:{assessed:time,latest:time,kp:2,kp_time:time,
    event:{area:"Northern",direction:1,storm:0},national:{mean:20,count:9,matched:0},
    total:19,weekly:[],regions:{Northern:region}}};
  const article = () => render({data}).split("<article>")[1].split("</article>")[0];
  assert.match(article(),/overnight despite quiet global conditions/);
  assert.match(article(),/12.6% above/);
  const body = [...article().matchAll(/<p>(.*?)<\/p>/g)].map(m=>m[1].replace(/<b>.*?<\/b>/,"")).join(" ");
  const words = body.trim().split(/\s+/).length;
  assert.ok(words >= 50 && words <= 220);
  for (const title of ["What happened","Why it happened","What is happening now","How it affects Zimbabwe","What happens next"])
    assert.ok(article().includes(title), title);
  region.matched = 1;
  assert.doesNotMatch(article(),/12.6%|overnight/);
});

test("fast wind alone does not trigger a storm headline", () => {
  const html = render({data:{metrics:{speed:{latest:580,time}},forecast:[]}});
  assert.match(html,/Fast solar wind reaches Earth/);
  assert.doesNotMatch(html,/Breaking space weather news/);
  assert.match(html,/cannot confirm GPS problems or power outages/);
});

test("fresh station snapshot is shown while the bulletin loads without inventing a comparison", () => {
  const stations = [
    {station:"gutu",points:[{time,vtec_tecu:12}]},
    {station:"kari",points:[{time,vtec_tecu:20}]},
    {station:"old",points:[{time:"2026-12-17T20:00:00Z",vtec_tecu:90}]},
    {station:"gutu_",points:[{time:"2026-12-17T21:59:00Z",vtec_tecu:40}]},
  ];
  const html = render({stations,loading:true,current:{kp:2,updated_utc:time}});
  assert.match(html,/16\.0 TECU/);
  assert.match(html,/2 stations · latest snapshot/);
  assert.match(html,/snapshot reports Kp 2/);
  assert.match(html,/Loading assessment/);
  assert.match(html,/Historical comparison unavailable/);
  assert.doesNotMatch(html,/90\.0 TECU|0 matched stations/);
  assert.doesNotMatch(render({stations,now:now+3600000}),/16\.0 TECU/);
});

test("a stale outlook does not hide a current bulletin forecast", () => {
  const html = render({days:[{date:"2026-12-18",max_kp:9,issued_utc:"2026-12-10"}],
    data:{metrics:{},forecast:[{date:"2026-12-18",max_kp:2,issued_utc:time}]}});
  assert.match(html,/Below storm level/);
  assert.doesNotMatch(html,/Storm levels possible/);
});

const story = {id:"live-one",key:"k1",template:"storm_tec_enhancement",category:"tec",categories:["tec","gnss"],
  severity:2,status:"live",headline:"Event headline",preview:"A short preview.",body:["A short preview.","More detail."],
  sources:["ZINGSA National CORS Network","NOAA SWPC"],visual:null,reading_minutes:3,analysis_url:"/space-weather/?tab=analysis",
  links:[],published_at:time,updated_at:time,version:1,parent_id:null,updates:[]};

test("only current, sourced, complete live stories appear once", () => {
  const html = render({data:{metrics:{},news_candidates:[story,story,
    {...story,id:"b",headline:"Unsourced",sources:[]},{...story,id:"c",headline:"Expired",updated_at:"2025-01-01"},
    {...story,id:"d",headline:"Incomplete",body:[]}]}});
  assert.equal(html.split("Event headline").length,2);
  assert.doesNotMatch(html,/Unsourced|Expired|Incomplete/);
});

test("each news card shows category, headline, preview, time, reading time, source and analysis link", () => {
  const html = render({data:{metrics:{},news_candidates:[story]}});
  assert.match(html,/Zimbabwe TEC Intelligence/);
  assert.match(html,/3 min read/);
  assert.match(html,/Event headline/);
  assert.match(html,/A short preview\./);
  assert.match(html,/Assessed 18 Dec, 00:00 CAT/);
  assert.match(html,/Source: ZINGSA National CORS Network, NOAA SWPC/);
  assert.match(html,/Read the scientific analysis/);
});

test("stories with sections show the five questions in order; older stories fall back to paragraphs", () => {
  const titles = ["What happened","Why it happened","What is happening now","How it affects Zimbabwe","What happens next"];
  const sections = ["what","why","now","affects","next"].map((key, i) => ({key, title: titles[i], text: "Answer " + key + "."}));
  const html = render({data:{metrics:{},news_candidates:[{...story, sections}]}});
  const positions = titles.map(t => html.indexOf(t));
  assert.ok(positions.every(p => p > 0), "all five headings render");
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  const old = render({data:{metrics:{},news_candidates:[story]}});
  assert.doesNotMatch(old,/Why it happened/);
  assert.match(old,/More detail\./);
});

test("real visuals render, and stories without one get a plain category tile instead of stock art", () => {
  const points = [{code:"A",name:"Harare",lat:-17.8,lon:31,value:20,percent:12},{code:"B",name:"Bulawayo",lat:-20.1,lon:28.6,value:18,percent:-9}];
  const map = render({data:{metrics:{},news_candidates:[{...story,visual:{type:"station_tec",points,unit:"TECU",time,caption:"Latest TEC",credit:"ZINGSA"}}]}});
  assert.match(map,/Loading live TEC map/);
  assert.match(map,/Live Zimbabwe TEC heat map/);
  const sun = render({data:{metrics:{},news_candidates:[{...story,visual:{type:"image",url:"https://sdo.example/aia193.jpg",alt:"AIA 193",caption:"Sun",credit:"NASA SDO / GSFC"}}]}});
  assert.match(sun,/<img src="https:\/\/sdo.example\/aia193.jpg"/);
  const plain = render({data:{metrics:{},news_candidates:[story]}});
  assert.doesNotMatch(plain,/<img|<figure/);
});

test("archived stories merge with live ones without duplicating an open event", () => {
  const archived = {...story,id:"db-1",status:"open",headline:"Stored duplicate"};
  const other = {...story,id:"db-2",template:"daily_summary",category:"today",categories:["today"],status:"open",headline:"Daily summary story"};
  const html = render({archive:[archived,other],data:{metrics:{},news_candidates:[story]}});
  assert.match(html,/Event headline/);
  assert.doesNotMatch(html,/Stored duplicate/);
  assert.match(html,/Daily summary story/);
});

test("all ten categories are offered and Scientific Discoveries is empty rather than invented", () => {
  const html = render({data:{metrics:{}}});
  for (const label of ["Latest Space Weather News","Zimbabwe Space Weather Today","International Space Weather","Zimbabwe TEC Intelligence",
    "Regional Ionospheric Conditions","GNSS and Technology","Infrastructure Protection","Space Weather Forecast",
    "Space Weather Education","Scientific Discoveries"]) assert.ok(html.includes(label), label);
});

test("Today panel answers the three questions and never assumes normal when pending", () => {
  const today = {assessed:time,updated:time,answers:{international:"International line.",zimbabwe:"Zimbabwe line.",meaning:"Meaning line."},
    items:[{key:"solar",label:"Solar activity",status:"Data Unavailable",detail:null,tone:"off"},
      {key:"ionosphere",label:"Zimbabwe ionospheric status",status:"Assessment Pending",detail:null,tone:"off"}]};
  const html = render({data:{metrics:{},news_today:today}});
  assert.match(html,/What is happening internationally\?/);
  assert.match(html,/How is Zimbabwe responding\?/);
  assert.match(html,/What does it mean for you\?/);
  assert.match(html,/Data Unavailable/);
  assert.match(html,/Assessment Pending/);
  const stale = render({data:{metrics:{},news_today:today}, now:now+3600000});
  assert.doesNotMatch(stale,/International line\./);
  assert.match(stale,/Assessment Pending/);
});

test("outlook keeps the four evidence classes apart and never forecasts national TEC", () => {
  const outlook = {updated:time,verified_international:{source:"NOAA",status:"available",days:[
    {date:"2026-12-18",max_kp:2,level:"Below storm level",issued_utc:time,confidence:"NOAA probabilities shown",probabilities:{g1_percent:5}}]},
    current_zimbabwe:{status:"Within typical range",assessed:time,deviation:1.2,matched:12,total:19},
    conditional_local:{statements:["If storm-level activity develops, electron content may change."],status:"available",basis:"Reasoning from the international forecast; not a measurement"},
    zimbabwe_forecast:{available:false,status:"Assessment Pending",note:"No validated Zimbabwe-specific model is available."}};
  const html = render({data:{metrics:{},news_outlook:outlook},days:[{date:"2026-12-18",issued_utc:time,max_kp:2}]});
  for (const label of ["Verified international forecast","Current Zimbabwe observation","Conditional local outlook","Zimbabwe-specific forecast"])
    assert.ok(html.includes(label), label);
  assert.match(html,/G1 probability 5%/);
  assert.match(html,/NOAA probabilities shown/);
  assert.match(html,/No validated Zimbabwe-specific model/);
  assert.match(html,/Issued/);
});

test("public NOAA graphics precede Zimbabwe context and keep forecast issue times separate", () => {
  let received;
  const html = render({
    days: [
      {date:"2026-12-18", issued_utc:"2026-12-10", geomag_issued_utc:time, max_kp:3,
        g1_percent:15, r1_r2_percent:21, r3_percent:5, s1_percent:8},
      {date:"2026-12-19", issued_utc:time, max_kp:4, r1_r2_percent:30, r3_percent:0, s1_percent:7},
    ],
    renderForecast: days => {
      received = days;
      return React.createElement("section", null, "NOAA graphic panels");
    },
  });
  assert.match(html, /href="#public-noaa-outlook"/);
  assert.match(html, /id="public-noaa-outlook"/);
  assert.ok(html.indexOf("NOAA graphic panels") > html.indexOf("Next three days"));
  assert.ok(html.indexOf("Current Zimbabwe observation") > html.indexOf("NOAA graphic panels"));
  assert.equal(received[0].g1_percent, 15);
  assert.equal(received[0].r1_r2_percent, null);
  assert.equal(received[0].s1_percent, null);
  assert.equal(received[1].r3_percent, 0);
  assert.equal(received[1].s1_percent, 7);
});

test("national headlines precede regional and international news regardless of severity", () => {
  const global = {...story,id:"global",category:"international",categories:["international"],headline:"Global headline",severity:4};
  const regional = {...story,id:"regional",template:"provincial_conditions",category:"regional",categories:["regional"],headline:"Local headline",severity:3};
  const html = render({data:{metrics:{},news_candidates:[global,regional,story]}});
  const order = ["National news","Event headline","Regional news","Local headline","Compare regional electron content","More news and archives","Global headline"];
  for (const [i,label] of order.entries()) {
    assert.ok(html.includes(label),label);
    if (i) assert.ok(html.indexOf(label) > html.indexOf(order[i-1]),label);
  }
  assert.equal(html.split("Local headline").length,2);
});

test("regional TEC coverage stays visible when the national feed is busy", () => {
  const national = Array.from({length:12},(_,i)=>({...story,id:"n"+i,headline:"National event "+i}));
  const local = {...story,id:"local",template:"local_disturbance_quiet",severity:1,headline:"Local nighttime change"};
  const html = render({data:{metrics:{},news_candidates:[...national,local]}});
  assert.ok(html.indexOf("Local nighttime change") > html.indexOf("Regional news"));
  assert.ok(html.indexOf("Local nighttime change") < html.indexOf("More news and archives"));
});

test("Today uses dashboard cards and keeps the full assessment beside extracted readings", () => {
  const today = {assessed:time, updated:time, answers:{international:"Global",zimbabwe:"Local",meaning:"Impact"},
    items:[
      {key:"solar", label:"Solar activity", status:"B1.8 X-ray level", detail:null, tone:"ok"},
      {key:"geomagnetic", label:"Global magnetic activity", status:"Below storm level (Kp 1.67)", detail:"08:00 CAT",tone:"ok"},
      {key:"tec_deviation",label:"National TEC deviation",status:"+16.3% from typical",detail:"Compared with recent days",tone:"ok"},
    ]};
  const html = render({data:{metrics:{},news_today:today}});
  assert.match(html,/dashboard-metric-grid sw-metric-grid/);
  const panel = html.split('aria-label="Zimbabwe Space Weather Today"')[1].split("</section>")[0];
  assert.equal(panel.match(/class="sw-metric-icon"/g).length,3);
  for(const value of ["B1.8","Kp 1.67","+16.3%"]) assert.ok(html.includes(">"+value+"</span>"));
  assert.match(html,/Below storm level \(Kp 1.67\)/);
  assert.match(html,/Compared with recent days/);
});

test("outlook presents three daily forecasts followed by three Zimbabwe cards", () => {
  const days = [18,19,20].map((day,i)=>({date:"2026-12-"+day,issued_utc:time,max_kp:3+i,g1_percent:i*15}));
  const panel = render({days}).split('aria-label="Three-day outlook"')[1].split("</section>")[0];
  const [global,local] = panel.split("What the outlook means for Zimbabwe");
  for (const section of [global,local]) assert.equal(section.match(/class="sw-metric-icon"/g).length,3);
  assert.match(global,/G1 probability 0%/);
  assert.match(global,/Storm levels possible/);
  assert.match(local,/Assessment Pending/);
});
