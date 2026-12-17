import test from "node:test";
import assert from "node:assert/strict";
import { buildNetworkMeanVtecSeries, mergeStationVtecHistory, referenceTec, vtecDifferenceHistogram, nearestReading } from "../lib/stormAnalysis.ts";

const day = Date.parse("2026-11-18T00:00:00Z");
test("daily station refresh retains missing bins and replaces updated observations without double counting", () => {
  const point = (minutes, value) => ({ time: new Date(day + minutes * 60_000).toISOString(), vtec_tecu: value });
  const previous = [{ station: "a", points: [point(2, 10), point(16, 20)] }, { station: "b", points: [point(3, 30)] }];
  const updated = mergeStationVtecHistory(previous, [{ station: "a", points: [point(4, 15), point(30, 40)] }, { station: "b", points: [] }], 15);
  assert.deepEqual(updated, [{ station: "a", points: [point(4, 15), point(16, 20), point(30, 40)] }, previous[1]]);
  assert.deepEqual(mergeStationVtecHistory(updated, [], 15), updated);
});
test("network mean equally weights station bins and leaves missing bins empty", () => {
  const point = (minutes, value) => ({
    time: new Date(day + minutes * 60_000).toISOString(),
    vtec_tecu: value,
  });
  const result = buildNetworkMeanVtecSeries([
    { station: "a_", points: [point(1, 10), point(2, 30), point(20, 20), point(30, 0)] },
    { station: "b", points: [point(3, 40), point(35, 51)] },
  ], day, day + 45 * 60_000);
  assert.deepEqual(result, [
    { time: day, value: 30 },
    { time: day + 15 * 60_000, value: 20 },
  ]);
});

test("reference comparison matches UTC quarter-hour across dates", () => {
  const result = referenceTec([{time:day,value:30},{time:day+900000,value:10}],
    [{time:day-86400000,value:20},{time:day-86400000+900000,value:20}]);
  assert.equal(result[0].delta,50);
  assert.equal(result[1].delta,-50);
});
test("missing or invalid reference does not create a baseline or difference", () => {
  const result = referenceTec([{time:day,value:20}], [{time:day-86400000,value:0}]);
  assert.equal(result[0].baseline,null);
  assert.equal(result[0].delta,null);
});
test("five-day reference weights each day equally and leaves incomplete bins empty", () => {
  const reference = [10, 20, 20, 25, 25].map((value, index) => ({
    time: day - (index + 1) * 86400000, value,
  }));
  reference.push({ time: reference[0].time + 60_000, value: 10 });
  const result = referenceTec([{ time: day, value: 30 }, { time: day + 900000, value: 30 }], reference, 5);
  assert.equal(result[0].baseline, 20);
  assert.equal(result[0].delta, 50);
  assert.equal(result[1].delta, null);
});
test("histogram uses matched TECU differences, strict thresholds and all bins", () => {
  const result = vtecDifferenceHistogram([
    { value: 10, baseline: 15 }, { value: 30, baseline: 20 },
    { value: 5, baseline: 20 }, { value: 50, baseline: 1 },
    { value: 20, baseline: null }, { value: NaN, baseline: 10 },
  ]);
  assert.equal(result.count, 4);
  assert.equal(result.mean, 9.75);
  assert.equal(result.over5, 75);
  assert.equal(result.over10, 50);
  assert.equal(result.minimum, -15);
  assert.equal(result.maximum, 49);
  assert.equal(result.labels.at(-1), "49");
  assert.equal(result.percentages[result.labels.indexOf("-5")], 25);
  assert.equal(result.percentages.reduce((a, b) => a + b, 0), 100);
  assert.ok(Math.abs(result.standardDeviation - Math.sqrt((14.75 ** 2 + 0.25 ** 2 + 24.75 ** 2 + 39.25 ** 2) / 4)) < 1e-10);
});
test("histogram is unavailable without matched finite observations", () => {
  assert.equal(vtecDifferenceHistogram([{ value: 12, baseline: null }, { value: Infinity, baseline: 10 }]), null);
});
test("histogram handles long analysis windows without dropping samples", () => {
  const result = vtecDifferenceHistogram(Array.from({ length: 140_000 }, () => ({ value: 12, baseline: 10 })));
  assert.equal(result.count, 140_000);
  assert.equal(result.percentages[result.labels.indexOf("2")], 100);
});
test("marker readouts reject observations too far from the selected time", () => {
  const points=[{time:day,value:20},{time:day+900000,value:null}];
  assert.equal(nearestReading(points,day+60000,120000).value,20);
  assert.equal(nearestReading(points,day+900000,120000),null);
});
