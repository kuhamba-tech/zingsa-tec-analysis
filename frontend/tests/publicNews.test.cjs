const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const code = ts.transpileModule(fs.readFileSync("components/spaceWeather/PublicNews.tsx", "utf8"), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const component = {};
new Function("exports", "require", code)(component, id => id.endsWith(".css") ? {default:{}} : require(id));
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
  assert.ok(words >= 50 && words <= 90);
  region.matched = 1;
  assert.doesNotMatch(article(),/12.6%|overnight/);
});

test("fast wind alone does not trigger a storm headline", () => {
  const html = render({data:{metrics:{speed:{latest:580,time}},forecast:[]}});
  assert.match(html,/Fast solar wind reaches Earth/);
  assert.doesNotMatch(html,/Breaking space weather news/);
  assert.match(html,/cannot confirm GPS problems or power outages/);
});

test("only current, sourced event articles within the editorial length appear once", () => {
  const story = {id:"one",category:"Navigation",status:"live",updated_at:time,
    body:["word ".repeat(55)],headline:"Event headline",sources:["ZINGSA"]};
  const html = render({data:{metrics:{},news_candidates:[story,story,
    {...story,headline:"Unsourced",sources:[]},{...story,headline:"Expired",updated_at:"2025-01-01"},
    {...story,headline:"Incomplete",body:["short"]}]}});
  assert.equal(html.split("Event headline").length,2);
  assert.doesNotMatch(html,/Unsourced|Expired|Incomplete/);
});
