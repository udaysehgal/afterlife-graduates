// Build the Afterlife cohort: sample pump.fun graduations from Solana mainnet,
// then measure each token's life after graduation with CoinGecko onchain data.
//
//   node scripts/collect.mjs --days 21 --per-day 40
//
// Raw responses are cached in data/raw so an interrupted run resumes.

import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { migrationSignatures, parseMigration, RPC } from "../lib/solana.mjs";
import { tokensMulti, dailyCandles, source } from "../lib/coingecko.mjs";
import { outcome, summarize, DAY, dayStart, ALIVE_USD } from "../lib/metrics.mjs";

const { values: args } = parseArgs({
  options: {
    days: { type: "string", default: "21" },
    "per-day": { type: "string", default: "40" },
    out: { type: "string", default: "data/cohort.json" },
  },
});
const DAYS = Number(args.days), PER_DAY = Number(args["per-day"]);
mkdirSync("data/raw", { recursive: true });
const cache = (name, fn) => async (...a) => {
  const f = `data/raw/${name}-${a.join("_").slice(0, 120)}.json`;
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  const v = await fn(...a);
  writeFileSync(f, JSON.stringify(v));
  return v;
};
const log = (...m) => console.error(new Date().toISOString().slice(11, 19), ...m);

const now = Math.floor(Date.now() / 1000);
const today = dayStart(now);
const since = today - DAYS * DAY;

// 1. Every graduation signature in the window (complete UTC days only).
const sigFile = `data/raw/signatures-${since}-${today}.json`;
let sigs;
if (existsSync(sigFile)) sigs = JSON.parse(readFileSync(sigFile, "utf8"));
else {
  let pages = 0;
  sigs = (await migrationSignatures(since, { onPage: (p) => log(`signatures page ${++pages}, back to ${new Date(p.at(-1).blockTime * 1000).toISOString()}`) }))
    .filter((s) => s.blockTime < today);
  writeFileSync(sigFile, JSON.stringify(sigs));
}
log(`${sigs.length} successful migration-authority transactions in ${DAYS} days`);

// 2. Evenly spaced sample per UTC day, so every day weighs the same.
const byDay = new Map();
for (const s of sigs) {
  const d = dayStart(s.blockTime);
  if (!byDay.has(d)) byDay.set(d, []);
  byDay.get(d).push(s);
}
const sample = [];
const perDayCounts = {};
for (const [d, list] of [...byDay].sort((a, b) => a[0] - b[0])) {
  list.sort((a, b) => a.slot - b.slot);
  perDayCounts[new Date(d * 1000).toISOString().slice(0, 10)] = list.length;
  const step = list.length / Math.min(PER_DAY * 1.4, list.length); // oversample: some txs are not graduations
  for (let i = 0; i < list.length; i += step) sample.push(list[Math.floor(i)]);
}
log(`checking ${sample.length} sampled transactions on ${RPC}`);

// 3. Confirm each is a graduation and read the mint.
const parse = cache("tx", parseMigration);
const grads = [];
const keptPerDay = {};
for (const [i, s] of sample.entries()) {
  const day = new Date(dayStart(s.blockTime) * 1000).toISOString().slice(0, 10);
  if ((keptPerDay[day] || 0) >= PER_DAY) continue;
  const g = await parse(s.signature);
  if (g) { grads.push(g); keptPerDay[day] = (keptPerDay[day] || 0) + 1; }
  if (i % 50 === 0) log(`parsed ${i}/${sample.length}, ${grads.length} graduations`);
}

// 4. CoinGecko onchain: token state + migrated pool, then daily candles.
log(`CoinGecko via ${source.label}`);
const attrs = await tokensMulti([...new Set(grads.map((g) => g.mint))]);
const candles = cache("ohlcv", (pool) => dailyCandles(pool, DAYS + 10));
const rows = [];
for (const [i, g] of grads.entries()) {
  const a = attrs.get(g.mint);
  const pool = a?.launchpad_details?.migrated_destination_pool_address || null;
  let c = [];
  if (pool) {
    try { c = await candles(pool); } catch (e) { log(`candles ${pool}: ${e.message}`); }
  }
  rows.push({
    ...g,
    name: a?.name || null,
    symbol: a?.symbol || null,
    pool,
    // Counted only when the SOL-seeded pool read from the migration transaction is the pool CoinGecko reports.
    verified: Boolean(pool && pool === g.poolOnchain && g.seedSol > 0),
    outcome: a && pool ? outcome({ graduatedAt: g.blockTime, candles: c, attrs: a, now }) : null,
  });
  if (i % 25 === 0) log(`candles ${i}/${grads.length}`);
}

const result = {
  generatedAt: new Date(now * 1000).toISOString(),
  window: { from: new Date(since * 1000).toISOString(), to: new Date(today * 1000).toISOString() },
  method: {
    aliveUsd: ALIVE_USD,
    perDay: PER_DAY,
    graduationsPerDay: perDayCounts,
    totalGraduationTxs: sigs.length,
    solana: `getSignaturesForAddress on the pump.fun migration authority, each sampled transaction confirmed as a Migrate/MigrateV2 call to ${"6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P"}`,
    coingecko: `${source.label}: /networks/solana/tokens/multi (price, FDV, 24h volume, reserve, launchpad_details) and /networks/solana/pools/{pool}/ohlcv/day`,
  },
  summary: summarize(rows.filter((r) => r.verified)),
  excluded: rows.filter((r) => !r.verified).length,
  rows,
};
writeFileSync(args.out, JSON.stringify(result));
log(`wrote ${args.out}: ${rows.length} graduates`);
console.log(JSON.stringify(result.summary, null, 2));
