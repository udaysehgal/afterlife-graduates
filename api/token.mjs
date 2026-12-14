// GET /api/token?mint=<pump.fun mint>
// Looks up one graduate: CoinGecko onchain token state and the migrated pool's
// daily candles, plus the graduation transaction found and verified on Solana.

import { rpc, parseMigration } from "../lib/solana.mjs";
import { token, dailyCandles, source } from "../lib/coingecko.mjs";
import { outcome } from "../lib/metrics.mjs";
import cohort from "../data/cohort.json" with { type: "json" };

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const knownMigrations = new Map(cohort.rows.filter((row) => row.verified).map((row) => [row.mint, row]));

// The migration transaction created the pool, so it is the pool's oldest signature.
async function graduationTx(pool) {
  let before, oldest = null;
  for (let page = 0; page < 6; page++) {
    const sigs = await rpc("getSignaturesForAddress", [pool, { limit: 1000, before, commitment: "finalized" }], { retries: 2 });
    if (!sigs.length) return oldest;
    oldest = sigs[sigs.length - 1];
    if (sigs.length < 1000) return oldest;
    before = oldest.signature;
  }
  return null;
}

export async function lookup(mint) {
  const attrs = await token(mint);
  if (!attrs) return { status: 404, body: { error: "CoinGecko has no Solana token with this address." } };
  const lp = attrs.launchpad_details;
  const pool = lp?.migrated_destination_pool_address;
  if (!lp?.completed || !pool) {
    return {
      status: 422,
      body: {
        error: lp ? "This token has not graduated from its bonding curve yet." : "This token did not come from a launchpad CoinGecko tracks.",
        graduationPercentage: lp?.graduation_percentage ?? null,
        name: attrs.name,
        symbol: attrs.symbol,
      },
    };
  }
  let graduation = null, note = null;
  try {
    const known = knownMigrations.get(mint);
    const signature = known?.poolOnchain === pool ? known.signature : (await graduationTx(pool))?.signature;
    if (signature) {
      const g = await parseMigration(signature, { retries: 2 });
      if (g && g.mint === mint && g.poolOnchain === pool) graduation = g;
      else note = "The candidate transaction could not be verified as the migration of this token.";
    } else {
      note = "The migration was outside the bounded Solana transaction lookup.";
    }
  } catch (e) {
    note = `Solana RPC: ${e.message}`;
  }
  const graduatedAt = graduation?.blockTime ?? Math.floor(Date.parse(lp.completed_at) / 1000);
  const candles = await dailyCandles(pool, 60);
  const now = Math.floor(Date.now() / 1000);
  return {
    status: 200,
    body: {
      mint,
      name: attrs.name,
      symbol: attrs.symbol,
      image: attrs.image_url && attrs.image_url !== "missing.png" ? attrs.image_url : null,
      pool,
      completedAt: lp.completed_at,
      graduation,
      note,
      outcome: outcome({ graduatedAt, candles, attrs, now }),
      source: source.label,
      fetchedAt: new Date(now * 1000).toISOString(),
    },
  };
}

export default async function handler(req, res) {
  const mint = new URL(req.url, "http://x").searchParams.get("mint")?.trim() || "";
  if (!BASE58.test(mint)) {
    res.statusCode = 400;
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ error: "Paste a Solana token mint address." }));
  }
  try {
    const { status, body } = await lookup(mint);
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "s-maxage=300, stale-while-revalidate=600");
    res.end(JSON.stringify(body));
  } catch (e) {
    res.statusCode = 502;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: `Upstream data unavailable: ${e.message}` }));
  }
}
