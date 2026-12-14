// Minimal Solana JSON-RPC helpers for finding pump.fun graduations on mainnet.

export const RPC = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
export const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
// pump.fun's migration authority signs every bonding-curve graduation (Migrate / MigrateV2).
export const MIGRATION_AUTHORITY = "39azUYFWPz3VHgKCf3VChUwbpURdCHRxjWVowf5jUJjg";
const WSOL = "So11111111111111111111111111111111111111112";

const gap = Number(process.env.RPC_MIN_GAP_MS || (RPC.includes("mainnet-beta") ? 260 : 40));
let last = 0;

export async function rpc(method, params, { retries = 8 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const wait = last + gap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    let res;
    try {
      res = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
    } catch (e) {
      if (attempt >= retries) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt >= retries) throw new Error(`RPC ${res.status} on ${method}`);
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    const body = await res.json();
    if (body.error) throw new Error(`RPC ${method}: ${body.error.message}`);
    return body.result;
  }
}

// All successful migration-authority signatures with blockTime >= since (unix s).
export async function migrationSignatures(since, { onPage } = {}) {
  const out = [];
  let before;
  for (;;) {
    const page = await rpc("getSignaturesForAddress", [MIGRATION_AUTHORITY, { limit: 1000, before, commitment: "finalized" }]);
    if (!page.length) break;
    for (const s of page) if (!s.err && s.blockTime >= since) out.push({ signature: s.signature, slot: s.slot, blockTime: s.blockTime });
    onPage?.(page);
    if (page[page.length - 1].blockTime < since) break;
    before = page[page.length - 1].signature;
  }
  return out;
}

// Returns { mint, signature, slot, blockTime } if the transaction is a pump.fun graduation.
export async function parseMigration(signature, options) {
  const tx = await rpc("getTransaction", [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "finalized" }], options);
  if (!tx || tx.meta?.err) return null;
  const logs = tx.meta.logMessages || [];
  const migrated = logs.some((l) => /Instruction: Migrate(V2)?$/.test(l));
  const viaPump = tx.transaction.message.instructions.some((i) => i.programId === PUMP_PROGRAM);
  if (!migrated || !viaPump) return null;
  const mints = [...new Set((tx.meta.postTokenBalances || []).map((b) => b.mint))].filter((m) => m !== WSOL);
  const pumpMint = mints.find((m) => m.endsWith("pump")) || (mints.length === 1 ? mints[0] : null);
  if (!pumpMint) return null;
  // The new pool's WSOL and token balances right after migration: how much liquidity the graduation seeded.
  const post = tx.meta.postTokenBalances || [];
  const wsol = post.filter((b) => b.mint === WSOL).sort((a, b) => Number(b.uiTokenAmount.amount) - Number(a.uiTokenAmount.amount))[0];
  const pool = wsol?.owner || null;
  const seedTokens = post.find((b) => b.mint === pumpMint && b.owner === pool);
  return {
    mint: pumpMint,
    signature,
    slot: tx.slot,
    blockTime: tx.blockTime,
    poolOnchain: pool,
    seedSol: wsol ? Number(wsol.uiTokenAmount.amount) / 1e9 : null,
    seedTokens: seedTokens ? Number(seedTokens.uiTokenAmount.uiAmountString) : null,
  };
}
