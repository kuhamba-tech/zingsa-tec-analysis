const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadComponent() {
  const compiled = ts.transpileModule(
    readFileSync(path.join(__dirname, "../components/spaceWeather/AnnotatedSolarDisk.tsx"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
  ).outputText;
  const counts = { fetch: 0, detect: 0, close: 0 };
  let fail = false;
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    process: { env: {} },
    fetch: async () => {
      counts.fetch++;
      if (fail) throw new Error("offline");
      return { ok: true, blob: async () => ({ type: "image/png", size: 1024 }) };
    },
    createImageBitmap: async () => ({
      width: 10, height: 10, close: () => { counts.close++; },
    }),
    document: {
      createElement: () => ({
        getContext: () => ({ drawImage() {}, getImageData: () => ({}) }),
      }),
    },
    require(id) {
      if (id === "react") return { useEffect: effect => effect(), useState: initial => [initial, () => {}] };
      if (id === "react/jsx-runtime") return { jsx: () => null, jsxs: () => null };
      if (id === "@/lib/clientApiBase") return { resolveClientApiUrl: url => url };
      if (id === "@/lib/coronalHoleDetect") return {
        detectCandidateCoronalHoles: () => { counts.detect++; return { regions: [] }; },
      };
      if (id.endsWith(".module.css")) return { default: {} };
      throw new Error(`Unexpected import: ${id}`);
    },
  };
  vm.runInNewContext(compiled, context);
  return { render: module.exports.default, counts, setFailure: value => { fail = value; } };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test("shares simultaneous detections and refreshes subsequent images", async () => {
  const { render, counts } = loadComponent();
  render({ src: "first", alt: "Sun" });
  render({ src: "first", alt: "Sun" });
  await settle();
  assert.deepEqual(counts, { fetch: 1, detect: 1, close: 1 });
  render({ src: "first", alt: "Sun" });
  await settle();
  assert.deepEqual(counts, { fetch: 2, detect: 2, close: 2 });
  render({ src: "second", alt: "Sun" });
  await settle();
  assert.deepEqual(counts, { fetch: 3, detect: 3, close: 3 });
});

test("retries detection after the image proxies fail", async () => {
  const { render, counts, setFailure } = loadComponent();
  setFailure(true);
  render({ src: "first", alt: "Sun" });
  await settle();
  assert.equal(counts.fetch, 2);
  setFailure(false);
  render({ src: "first", alt: "Sun" });
  await settle();
  assert.equal(counts.fetch, 3);
  assert.equal(counts.detect, 1);
});
