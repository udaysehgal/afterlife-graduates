// CoinGecko onchain API client.
// With COINGECKO_API_KEY it calls the authenticated onchain API
// (pro-api.coingecko.com/api/v3/onchain). Without a key it falls back to the
// public CoinGecko onchain API served from api.geckoterminal.com/api/v2, which
// returns the same JSON shapes at a lower rate limit.

const key = process.env.COINGECKO_API_KEY || "";
const plan = (process.env.COINGECKO_API_PLAN || "pro").toLowerCase();

export const source = key
  ? plan === "demo"
    ? { base: "https://api.coingecko.com/api/v3/onchain", header: "x-cg-demo-api-key", label: "CoinGecko API (demo key)", minGapMs: 2100 }
    : { base: "https://pro-api.coingecko.com/api/v3/onchain", header: "x-cg-pro-api-key", label: "CoinGecko API (onchain, authenticated)", minGapMs: 130 }
  : { base: "https://api.geckoterminal.com/api/v2", header: null, label: "CoinGecko onchain API (public GeckoTerminal endpoint)", minGapMs: 2100 };

let last = 0;
async function pace() {
  const wait = last + source.minGapMs - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
}

export async function cg(path, { retries = 5 } = {}) {
  for (let attempt = 0; ; attempt++) {
    await pace();
    const res = await fetch(source.base + path, {
      headers: { accept: "application/json", ...(source.header ? { [source.header]: key } : {}) },
    });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (attempt >= retries || ![429, 500, 502, 503, 504].includes(res.status)) {
      throw new Error(`CoinGecko ${res.status} for ${path}: ${(await res.text()).slice(0, 200)}`);
    }
    await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
  }
}

export async function tokensMulti(mints) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += 30) {
    const batch = mints.slice(i, i + 30);
    const body = await cg(`/networks/solana/tokens/multi/${batch.join(",")}`);
    for (const t of body?.data || []) out.set(t.attributes.address, t.attributes);
  }
  return out;
}

export async function token(mint) {
  const body = await cg(`/networks/solana/tokens/${mint}`);
  return body?.data?.attributes || null;
}

// Daily candles: [timestamp, open, high, low, close, volumeUsd], newest first.
export async function dailyCandles(pool, limit = 45) {
  const body = await cg(`/networks/solana/pools/${pool}/ohlcv/day?aggregate=1&limit=${limit}&currency=usd&token=base`);
  return body?.data?.attributes?.ohlcv_list || [];
}
