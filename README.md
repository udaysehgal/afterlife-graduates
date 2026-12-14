# Afterlife

**What happens to pump.fun tokens after they graduate?** Afterlife samples graduations straight from Solana mainnet, follows each token's pool with CoinGecko onchain data, and publishes a survival curve: how many graduates are still trading one day, three days and a week later. Paste any pump.fun token to see where it sits against the cohort.

[Live study](https://afterlife-graduates.vercel.app)

## Findings

The snapshot covers 1,050 sampled migrations from Nov 22 to Dec 12, 2026 UTC. Of those, 904 matched CoinGecko's migrated pool and had a positive SOL seed on-chain. Among verified graduates old enough to measure at seven days, 10 of 595 crossed $1,000 in day-seven volume in their migrated pool.

## Run locally

Requires Node.js 22 or newer. There are no package dependencies.

```sh
cp .env.example .env    # optional: COINGECKO_API_KEY, SOLANA_RPC_URL
npm test
npm start               # http://localhost:3000, serves the published cohort in data/cohort.json
```

Rebuild the cohort from scratch (about an hour on public endpoints, a few minutes with a CoinGecko key and a private RPC):

```sh
set -a; source .env; set +a
npm run collect -- --days 21 --per-day 50
```

Raw RPC and CoinGecko responses are cached in `data/raw/`, so an interrupted run resumes where it stopped.

## How Coingecko API is used

CoinGecko's onchain API drives every outcome in the study and the token checker:

- `GET /onchain/networks/solana/tokens/multi/{addresses}` returns price, FDV, 24-hour volume and reserve for 30 graduates per call. Its `launchpad_details` field gives the graduation time and the PumpSwap pool each token migrated to.
- `GET /onchain/networks/solana/pools/{pool}/ohlcv/day` gives each migrated pool's daily volume and highs since graduation. A day counts as alive with at least $1,000 of volume. The peak uses daily highs capped at three times the day's open or close, so one stray trade can't set it.
- `GET /onchain/networks/solana/tokens/{address}` powers the live checker for any token.

With `COINGECKO_API_KEY` set, calls go to `pro-api.coingecko.com/api/v3/onchain` (or `api.coingecko.com` with `COINGECKO_API_PLAN=demo`). Without a key they use CoinGecko's public onchain endpoint at `api.geckoterminal.com/api/v2`, which returns the same data at 30 calls a minute. The page names the source it used.

## How Solana is used

- **The cohort comes from the chain.** `getSignaturesForAddress` lists every transaction signed by pump.fun's migration authority (`39azUYFWPz3VHgKCf3VChUwbpURdCHRxjWVowf5jUJjg`) in the window. Afterlife takes an evenly spaced sample per UTC day, so the sample isn't biased toward tokens that survived. It keeps a transaction only if `getTransaction` shows a pump.fun `Migrate`/`MigrateV2` instruction.
- **Graduation size comes from the migration transaction.** The new pool's WSOL balance after migration is the SOL the graduation seeded. That number splits graduates into full graduations (about 70 SOL) and micro graduations (under 5 SOL), which behave very differently.
- **Cross-check.** A graduate counts only if the pool in the migration transaction matches the pool CoinGecko reports.
- **The checker verifies on chain.** For any token, it finds the migrated pool's first transaction and confirms that transaction migrated this token. It also reads the SOL seeded, then links the transaction on Solana Explorer.

## Layout

```
scripts/collect.mjs   builds data/cohort.json: chain sample → CoinGecko outcomes → summary
lib/solana.mjs        RPC helpers, migration-authority paging, migration decoding
lib/coingecko.mjs     CoinGecko onchain client (authenticated or public)
lib/metrics.mjs       per-token outcome and cohort survival maths (shared by browser and server)
api/token.mjs         /api/token?mint=… live checker (Vercel function)
index.html            the published study
test/                 node --test unit tests for the maths
```

## Built during Long Tail

Everything here was built from scratch between Dec 13 and Dec 15, 2026 for the Long Tail Analytics, Data & Media track.

## Screenshots

![Trading activity after pump.fun graduation](docs/survival.png)

![Live CoinGecko lookup and verified Solana migration](docs/verified-lookup.png)

## Limits

- Volume is DEX volume in the migrated PumpSwap pool. A token that moved its liquidity elsewhere counts as quiet.
- Survival at day *d* only counts tokens old enough to have completed day *d*, so later days rest on fewer tokens. The chart shows each point's count.
- The sample is evenly spaced within each UTC day, at up to 50 graduations a day. The page lists how many migrations pump.fun signed each day.
- This is research, not financial advice.
