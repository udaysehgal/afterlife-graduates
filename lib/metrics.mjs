// Pure functions that turn one graduate's data into outcomes, and a cohort
// into the published statistics. Shared by the collector, the API and tests.

export const ALIVE_USD = 1_000; // a day counts as "alive" with at least this much DEX volume
export const DAY = 86_400;

export const dayStart = (unix) => Math.floor(unix / DAY) * DAY;

export function supplyOf(attrs) {
  const price = Number(attrs?.price_usd);
  const fdv = Number(attrs?.fdv_usd);
  if (price > 0 && fdv > 0) return fdv / price;
  const s = Number(attrs?.normalized_total_supply);
  return s > 0 ? s : null;
}

// candles: [ts, o, h, l, c, volUsd] in any order. graduatedAt and now: unix seconds.
export function outcome({ graduatedAt, candles, attrs, now }) {
  const g0 = dayStart(graduatedAt);
  const today = dayStart(now);
  const ageDays = Math.round((today - g0) / DAY); // number of complete days since graduation day
  const byDay = new Map();
  for (const [ts, o, h, , c, v] of candles) {
    const d = Math.round((dayStart(ts) - g0) / DAY);
    if (d < 0) continue; // bonding-curve history that some pools carry
    // Ignore single-trade wicks: cap the day's high at 3x its open/close.
    const body = Math.max(Number(o), Number(c));
    byDay.set(d, { h: Math.min(Number(h), body * 3), c: Number(c), v: Number(v) });
  }
  const volumes = [];
  for (let d = 0; d <= ageDays; d++) volumes.push(byDay.get(d)?.v || 0);
  let peak = 0, peakDay = null, lastClose = null, lastActive = null;
  for (let d = 0; d <= ageDays; d++) {
    const row = byDay.get(d);
    if (!row) continue;
    if (row.h > peak) { peak = row.h; peakDay = d; }
    lastClose = row.c;
    if (row.v >= ALIVE_USD) lastActive = d;
  }
  const supply = supplyOf(attrs);
  const priceNow = Number(attrs?.price_usd) || lastClose || 0;
  const vol24 = Number(attrs?.volume_usd?.h24) || 0;
  return {
    ageDays,
    volumes,
    peakPrice: peak || null,
    peakDay,
    peakFdv: supply && peak ? peak * supply : null,
    fdvNow: Number(attrs?.fdv_usd) || (supply ? priceNow * supply : null),
    drawdown: peak && priceNow ? Math.max(0, 1 - priceNow / peak) : null,
    lastActiveDay: lastActive,
    vol24,
    liquidityUsd: Number(attrs?.total_reserve_in_usd) || 0,
    aliveNow: vol24 >= ALIVE_USD,
  };
}

const quantile = (xs, q) => {
  const s = xs.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
export { quantile };

export function summarize(rows, { maxDay = 14 } = {}) {
  const usable = rows.filter((r) => r.outcome);
  const survival = [];
  for (let d = 0; d <= maxDay; d++) {
    const atRisk = usable.filter((r) => r.outcome.ageDays > d); // day d is complete
    const alive = atRisk.filter((r) => r.outcome.volumes[d] >= ALIVE_USD).length;
    if (atRisk.length >= 20) survival.push({ day: d, atRisk: atRisk.length, alive, share: alive / atRisk.length });
  }
  const mature = usable.filter((r) => r.outcome.ageDays >= 7);
  const share = (xs, f) => (xs.length ? xs.filter(f).length / xs.length : null);
  const peakFdvs = usable.map((r) => r.outcome.peakFdv);
  return {
    tokens: usable.length,
    matureTokens: mature.length,
    aliveNow: share(usable, (r) => r.outcome.aliveNow),
    aliveNowMature: share(mature, (r) => r.outcome.aliveNow),
    peakOnGraduationDay: share(usable.filter((r) => r.outcome.peakDay != null), (r) => r.outcome.peakDay === 0),
    reached1m: share(usable, (r) => (r.outcome.peakFdv || 0) >= 1_000_000),
    reached10m: share(usable, (r) => (r.outcome.peakFdv || 0) >= 10_000_000),
    medianPeakFdv: quantile(peakFdvs, 0.5),
    medianFdvNow: quantile(usable.map((r) => r.outcome.fdvNow), 0.5),
    medianDrawdown: quantile(usable.map((r) => r.outcome.drawdown), 0.5),
    drawdown90: share(usable.filter((r) => r.outcome.drawdown != null), (r) => r.outcome.drawdown >= 0.9),
    fdvPercentiles: [0.1, 0.25, 0.5, 0.75, 0.9, 0.99].map((q) => ({ q, peak: quantile(peakFdvs, q) })),
    survival,
  };
}

// Where a single token sits against the cohort's peak FDVs.
export function percentileOf(value, values) {
  const s = values.filter((x) => x != null).sort((a, b) => a - b);
  if (!s.length || value == null) return null;
  let i = 0;
  while (i < s.length && s[i] <= value) i++;
  return i / s.length;
}
