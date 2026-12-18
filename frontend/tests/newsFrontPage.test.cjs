const fs=require("fs"),ts=require("typescript"),React=require("react");
const {renderToStaticMarkup}=require("react-dom/server");
const test=require("node:test"),assert=require("node:assert/strict");
const base="components/spaceWeather/";
function load(name) {
  const source=fs.readFileSync(base+name,"utf8");
  const {outputText}=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const result={};
  new Function("exports","require",outputText)(result,id=>id.endsWith(".css")?{default:new Proxy({},{get:(_,k)=>k})}:id==="./newsProvinces"?load("newsProvinces.ts"):require(id));
  return result;
}
const Front=load("NewsFrontPage.tsx").default;
const stories=["Solar Eruption Could Bring Increased Activity Later This Week","Zimbabwe Records Increased Electron Content This Afternoon","Mashonaland Central Reports Higher Electron Content","Earth's Magnetic Field Remains Generally Stable"].map((headline,id)=>({
  headline,id:String(id),category:["international","tec","regional","international"][id],reading_minutes:2,
  preview:id===0?"Scientists are monitoring changes in solar activity and the potential for geomagnetic disturbances.":"Observations from Zimbabwe's national network of reference stations.",
  updated_at:"2026-12-18T11:01:00Z"
}));
function render(extra={}) {
  return renderToStaticMarkup(React.createElement(Front,{stories,national:[stories[1]],regional:s=>s.category==="regional",
    stamp:"18 Dec, 13:01 CAT",solar:"C-class level",magnetic:"Quiet (Kp 2)",ionosphere:"+12% TEC",gnss:"Unverified",
    fallback:"Current assessment",summary:"Awaiting measurements",...extra}));
}
test("the public front page renders all ten provinces and screens unmatched deviations",()=>{
  const html=render({local:{provinces:{Harare:{matched:1,percent:79},Midlands:{matched:3,percent:-16}}}});
  assert.equal((html.match(/<tr /g)||[]).length,10);
  assert.match(html,/-16.0%/);
  assert.doesNotMatch(html,/79.0%/);
  assert.ok(html.indexOf("Zimbabwe National Space Weather")<html.indexOf("Regional Space Weather (Zimbabwe)"));
  assert.match(html,/Most Read/);
  assert.match(html,/3-Day Outlook/);
  assert.match(html,/data-news-headline/);
});
test("the national card plots a measured TEC trend and ignores a single point",()=>{
  const html=render({trend:[{t:"2026-12-18T08:00:00Z",v:20},{t:"2026-12-18T09:00:00Z",v:28}]});
  assert.match(html,/National TEC from 20.0 to 28.0 TECU/);
  assert.doesNotMatch(render({trend:[{t:"2026-12-18T09:00:00Z",v:28}]}),/National TEC from/);
});
test("the front page can render without an archive or provincial readings",()=>{
  const html=render({stories:[],national:[]});
  assert.match(html,/Current assessment/);
  assert.match(html,/insufficient data/);
  assert.doesNotMatch(html,/NaN|undefined/);
});
