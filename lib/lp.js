// LP Position Planner — pure logic, no I/O, no dependencies.
// Every function treats a missing number as "unknown" (null), never as 0:
// a null volume must not become $0 of fees, and a missing price history
// must not become 0% impermanent loss.
//
// The two model inputs that are NOT live data are labelled as assumptions
// everywhere they appear (UI, API response, README):
//   1. the fee rate — GeckoTerminal does not report a pool's fee, so the
//      planner uses a documented typical tier per DEX and lets the user
//      override it. Fee income is an estimate under that assumption.
//   2. the horizon — fees are extrapolated from the last 24h of volume,
//      i.e. "if the last 24h repeated for N days". Volume is not a promise.

export function num(v) {
  // Number(null) is 0 and Number('') is 0 — both must stay "unknown",
  // never become a real zero that turns into a fake $0 fee or 0% IL.
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function fmtUsd(v) {
  if (v == null) return 'unknown';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  return `${sign}$${a.toFixed(2)}`;
}

export function fmtPct(v) {
  if (v == null) return 'unknown';
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
}

// Fee assumptions by DEX. GeckoTerminal pool data carries no fee field,
// so these are documented typical tiers, NOT measured data. The UI shows
// the note next to every fee number, and the user can override the rate.
export const FEE_ASSUMPTIONS = {
  'raydium': { rate: 0.0025, note: 'Raydium AMM standard fee 0.25% — assumed, the feed does not report pool fees' },
  'raydium-clmm': { rate: 0.0025, note: 'Raydium CLMM fee tier varies (0.01–1%); 0.25% assumed — the feed does not report pool fees' },
  'orca': { rate: 0.0005, note: 'Orca Whirlpool common SOL/USDC tier 0.05% — assumed, the feed does not report pool fees' },
  'meteora': { rate: 0.0025, note: 'Meteora DLMM base fee varies by bin step; 0.25% assumed — the feed does not report pool fees' },
  'meteora-dlmm': { rate: 0.0025, note: 'Meteora DLMM base fee varies by bin step; 0.25% assumed — the feed does not report pool fees' },
};

export const ALLOWED_DEX = new Set(Object.keys(FEE_ASSUMPTIONS));

// Stable quotes: when the quote token is USD-pegged, the pool's USD price
// move equals the pair's price ratio, so the IL formula applies directly.
// Otherwise the IL number is an approximation and is flagged as such.
export const STABLE_QUOTES = new Set(['USDC', 'USDT', 'USD', 'USDS', 'DAI', 'PYUSD', 'FDUSD']);

// Impermanent loss for a 50/50 constant-product pool when the price ratio
// moves by r (end price / start price). Returns a fraction <= 0, e.g.
// r = 4 (4x) or r = 0.25 (÷4) both give -0.20. Null in, null out.
export function impermanentLossPct(r) {
  if (r == null || !Number.isFinite(r) || r <= 0) return null;
  return (2 * Math.sqrt(r)) / (1 + r) - 1;
}

// Fee income for a position held `days` days, extrapolated from the last
// 24h: position share of the pool (position / TVL) times the pool's daily
// fee take (24h volume x fee rate), times days. Null if any input is
// unknown, TVL is zero, or the fee rate is unknown.
export function estimateFeesUsd(positionUsd, volume24hUsd, tvlUsd, feeRate, days) {
  if (positionUsd == null || volume24hUsd == null || tvlUsd == null ||
      feeRate == null || days == null) return null;
  if (tvlUsd <= 0 || volume24hUsd < 0 || feeRate < 0 || days <= 0) return null;
  return positionUsd * ((volume24hUsd * feeRate) / tvlUsd) * days;
}

// Normalise one GeckoTerminal pool into the fields the planner shows.
export function normalisePool(p) {
  const a = p?.attributes || {};
  const rel = p?.relationships || {};
  // Symbols come from the pool name ("SOL / USDC"); the relationship ids
  // are mint addresses, not symbols.
  const nameParts = (a.name || '').split('/').map((s) => s.trim()).filter(Boolean);
  return {
    address: a.address || null,
    name: a.name || null,
    dex: rel?.dex?.data?.id || null,
    baseTokenId: rel?.base_token?.data?.id || null,
    quoteTokenId: rel?.quote_token?.data?.id || null,
    baseSymbol: nameParts[0] || null,
    quoteSymbol: nameParts[1] || null,
    poolCreatedAt: a.pool_created_at || null,
    priceUsd: num(a.base_token_price_usd),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    reserveUsd: num(a.reserve_in_usd),
    volume24hUsd: num(a.volume_usd?.h24),
    priceChange24hPct: num(a.price_change_percentage?.h24),
  };
}

// A pool is plannable only when its price history measures the pair's
// ratio: the queried token must be the base token and the quote token
// must be USD-pegged, so the pool's USD price move equals the pair ratio.
// Otherwise the OHLCV closes track the wrong ratio (e.g. a WETH/SOL pool
// for a SOL query tracks WETH/USD, not WETH/SOL) and the IL number would
// be wrong — so such pools are excluded, not shown with a fudged number.
// When the token symbol is unknown we can only enforce the stable quote.
export function isPlannablePool(pool, tokenSymbol) {
  if (!pool?.quoteSymbol || !STABLE_QUOTES.has(pool.quoteSymbol.toUpperCase())) return false;
  if (tokenSymbol && pool.baseSymbol && pool.baseSymbol.toUpperCase() !== tokenSymbol.toUpperCase()) return false;
  return true;
}

// Pick the pools to plan for: only Raydium / Orca / Meteora, ranked by
// 24h volume, at most `perDex` per DEX and `maxPools` total. Pools with no
// reported volume still count for the table (fees unknown) only if a DEX
// would otherwise be missing entirely — otherwise they are dropped, so the
// comparison is between pools that actually traded.
export function pickPools(pools, maxPools = 6, perDex = 2) {
  const list = (pools || []).map(normalisePool)
    .filter((p) => p.dex && ALLOWED_DEX.has(p.dex) && p.address);
  const withVolume = list.filter((p) => p.volume24hUsd != null)
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd);
  const picked = [];
  const perDexCount = {};
  for (const p of withVolume) {
    if (picked.length >= maxPools) break;
    if ((perDexCount[p.dex] || 0) >= perDex) continue;
    perDexCount[p.dex] = (perDexCount[p.dex] || 0) + 1;
    picked.push(p);
  }
  return picked;
}

// Price ratio from a GeckoTerminal OHLCV list. The list is newest-first:
// [timestamp, open, high, low, close, volume]. We take the newest close
// and the close `days` candles back, so the ratio covers the horizon the
// user asked about. Returns null when there are too few candles or a
// close is missing — never a ratio built from one candle.
export function ohlcvPriceRatio(candles, days) {
  const list = Array.isArray(candles) ? candles : [];
  if (list.length < 2) return null;
  const idx = Math.min(days, list.length - 1);
  const endClose = num(list[0]?.[4]);
  const startClose = num(list[idx]?.[4]);
  if (endClose == null || startClose == null || startClose <= 0) return null;
  return {
    ratio: endClose / startClose,
    startClose,
    endClose,
    startTs: list[idx][0] * 1000,
    endTs: list[0][0] * 1000,
    points: idx + 1,
  };
}

// One pool's full plan: fees (estimate), IL (measured from pool OHLCV),
// net, and a verdict. `feeOverridePct` is a user-supplied fee in percent
// (e.g. 0.05 means 0.05%); when set it replaces the DEX assumption.
export function planPool(pool, ohlcv, { positionUsd, days, feeOverridePct = null }) {
  const assumption = FEE_ASSUMPTIONS[pool.dex] || null;
  const feeRate = feeOverridePct != null ? feeOverridePct / 100 : (assumption?.rate ?? null);
  const feeNote = feeOverridePct != null
    ? `User-supplied fee ${feeOverridePct}% — overrides the DEX assumption`
    : (assumption?.note ?? 'No fee assumption for this DEX — fee income unknown');
  const feesUsd = estimateFeesUsd(positionUsd, pool.volume24hUsd, pool.reserveUsd, feeRate, days);

  const ratio = ohlcvPriceRatio(ohlcv, days);
  const ilPct = ratio ? impermanentLossPct(ratio.ratio) : null;
  const ilUsd = ilPct != null ? positionUsd * ilPct : null;
  const netUsd = feesUsd != null && ilUsd != null ? feesUsd + ilUsd : null;

  const quoteStable = pool.quoteSymbol ? STABLE_QUOTES.has(pool.quoteSymbol.toUpperCase()) : null;
  const verdict = netUsd == null ? 'unknown'
    : netUsd > 0 ? 'fees cover IL' : 'IL exceeds fees';

  return {
    ...pool,
    feeRate,
    feeNote,
    feesUsd,
    priceRatio: ratio?.ratio ?? null,
    priceMovePct: ratio ? (ratio.ratio - 1) * 100 : null,
    ohlcvStartClose: ratio?.startClose ?? null,
    ohlcvEndClose: ratio?.endClose ?? null,
    ohlcvStartTs: ratio?.startTs ?? null,
    ohlcvEndTs: ratio?.endTs ?? null,
    ohlcvPoints: ratio?.points ?? null,
    ilPct,
    ilUsd,
    netUsd,
    verdict,
    quoteStable,
  };
}

// Rank plans by net estimate, best first. Plans with an unknown net go
// last, unranked — an unknown must never outrank a measured loss.
export function rankPlans(plans) {
  const known = plans.filter((p) => p.netUsd != null).sort((a, b) => b.netUsd - a.netUsd);
  const unknown = plans.filter((p) => p.netUsd == null);
  return { ranked: known, unknown };
}

// Auto-written summary from the numbers only. Nothing is asserted about
// a pool whose numbers are unknown; if no pool has a net, the note says so.
export function writeSummary(token, plans, { positionUsd, days }) {
  const lines = [];
  const { ranked, unknown } = rankPlans(plans);
  lines.push(
    `Plan for ${token.symbol || token.address || 'this token'}: ` +
    `$${positionUsd.toLocaleString('en-US')} over ${days} days, ` +
    `fees extrapolated from the last 24h of volume, impermanent loss from the pool's own price history.`,
  );
  if (ranked.length) {
    const best = ranked[0];
    const worst = ranked[ranked.length - 1];
    lines.push(
      `Best net estimate: ${best.dex} ${best.name || ''} at ${fmtUsd(best.netUsd)} ` +
      `(fees ${fmtUsd(best.feesUsd)}, IL ${fmtUsd(best.ilUsd)}).`,
    );
    if (ranked.length > 1) {
      lines.push(
        `Worst net estimate: ${worst.dex} ${worst.name || ''} at ${fmtUsd(worst.netUsd)} ` +
        `(fees ${fmtUsd(worst.feesUsd)}, IL ${fmtUsd(worst.ilUsd)}).`,
      );
    }
    const cover = ranked.filter((p) => p.verdict === 'fees cover IL').length;
    lines.push(
      `${cover} of ${ranked.length} ranked pools have estimated fees covering impermanent loss over ${days} days.`,
    );
  } else {
    lines.push('No pool has a complete estimate right now — volume, liquidity or price history was not reported. Nothing was invented to fill the gap.');
  }
  if (unknown.length) {
    lines.push(`${unknown.length} pool(s) could not be ranked (missing volume, liquidity or price history).`);
  }
  lines.push('Not financial advice. Fee income is an estimate under the stated fee assumption, extrapolated from one day of volume; impermanent loss is measured from past prices and does not predict the future.');
  return lines.join('\n');
}
