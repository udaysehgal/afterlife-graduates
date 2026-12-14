import { test } from "node:test";
import assert from "node:assert/strict";
import { outcome, summarize, percentileOf, DAY } from "../lib/metrics.mjs";

const g = Date.UTC(2026, 11, 1, 15) / 1000; // graduated Dec 1, 15:00 UTC
const day = (n) => Date.UTC(2026, 11, 1 + n) / 1000;
const attrs = { price_usd: "0.00001", fdv_usd: "10000", volume_usd: { h24: "50" }, total_reserve_in_usd: "900" };

test("days are counted from the UTC day of graduation and empty days count as zero volume", () => {
  const o = outcome({ graduatedAt: g, now: day(4) + 3600, attrs, candles: [
    [day(0), 1e-5, 2e-5, 1e-5, 1.5e-5, 80_000],
    [day(2), 1e-5, 1e-5, 1e-5, 1e-5, 2_000],
  ] });
  assert.equal(o.ageDays, 4);
  assert.deepEqual(o.volumes, [80_000, 0, 2_000, 0, 0]);
  assert.equal(o.lastActiveDay, 2);
  assert.equal(o.peakDay, 0);
  assert.equal(o.peakFdv, 2e-5 * 1e9);
  assert.equal(o.aliveNow, false);
});

test("a single stray wick cannot set the peak", () => {
  const o = outcome({ graduatedAt: g, now: day(2), attrs, candles: [[day(0), 1e-5, 5, 1e-5, 1e-5, 9_000]] });
  assert.ok(Math.abs(o.peakPrice - 3e-5) < 1e-12);
});

test("candles from before graduation are ignored", () => {
  const o = outcome({ graduatedAt: g, now: day(2), attrs, candles: [[day(-1), 1, 1, 1, 1, 1e6], [day(0), 1e-5, 1e-5, 1e-5, 1e-5, 10]] });
  assert.equal(o.peakPrice, 1e-5);
  assert.equal(o.lastActiveDay, null);
});

test("survival only counts tokens old enough to have completed the day", () => {
  const mk = (age, vols) => ({ outcome: { ageDays: age, volumes: vols, peakFdv: 1, drawdown: 0.5, peakDay: 0, aliveNow: false } });
  const rows = [...Array(20)].map(() => mk(1, [5_000, 0])).concat([...Array(5)].map(() => mk(3, [5_000, 5_000, 0, 0])));
  const s = summarize(rows, { maxDay: 3 });
  assert.equal(s.survival[0].atRisk, 25);
  assert.equal(s.survival[0].share, 1);
  assert.equal(s.survival.length, 1); // day 1 has only 5 tokens at risk, below the 20-token floor
});

test("percentileOf", () => {
  assert.equal(percentileOf(5, [1, 2, 3, 10]), 0.75);
  assert.equal(percentileOf(null, [1]), null);
});
