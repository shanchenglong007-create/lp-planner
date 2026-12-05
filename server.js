// LP Position Planner — zero-dependency Node server (Node >= 18).
// Serves the UI and proxies the data APIs so no key ever reaches the browser.
//
// Data flow (all live, nothing fabricated — if an upstream fails, that
// section is reported as "unknown", never filled in with made-up numbers):
//  1. GeckoTerminal API (CoinGecko's onchain/DEX data, no key):
//     - /networks/solana/tokens/{mint}/pools — the token's pools with
//       24h volume, liquidity (reserve) and price. Only Raydium, Orca
//       and Meteora pools are planned for (the track's idea #2).
//     - /networks/solana/tokens/{mint} + /info — token name/symbol and
//       the CoinGecko coin id, when the feed reports one.
//     - /networks/solana/pools/{address}/ohlcv/day — the pool's own daily
//       price history, used to measure impermanent loss over the horizon.
//  2. CoinGecko API v3 /coins/{id}/market_chart (no key needed,
//     live-verified 2026-12-06): the token's price move over the same
//     horizon, as a cross-check next to the pool's own history.
//  3. CoinGecko API v3 Onchain token info — ONLY when COINGECKO_API_KEY
//     is set (the endpoint returns 401 without a key). Without a key the
//     server uses GeckoTerminal only and says so in the sources list.
//  4. The fee rate is NOT live data: GeckoTerminal reports no pool fee,
//     so the planner uses a documented typical tier per DEX (see
//     lib/lp.js FEE_ASSUMPTIONS) and lets the user override it. Every fee
//     number is shown next to its assumption.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickPools, planPool, rankPlans, writeSummary, normalisePool, isPlannablePool } from './lib/lp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

// --- tiny .env loader (no dependency) ---
for (const name of ['.env']) {
  const p = path.join(__dirname, name);
  if (!existsSync(p)) continue;
  const text = await readFile(p, 'utf8');
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const PORT = Number(process.env.PORT || 3000);
const CG_KEY = (process.env.COINGECKO_API_KEY || '').trim();
const CG_BASE = (process.env.COINGECKO_API_BASE || 'https://api.coingecko.com/api/v3').replace(/\/$/, '');
const CG_IS_PRO = CG_BASE.includes('pro-api');
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS || 300_000);
const cache = new Map();

async function fetchJson(url, { timeoutMs = 15_000, headers = {} } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* keep null */ }
    return { ok: res.ok, status: res.status, json, text: text.slice(0, 300) };
  } catch (err) {
    return { ok: false, status: 0, json: null, error: String(err?.message || err) };
  } finally {
    clearTimeout(t);
  }
}

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function parseInputs(url) {
  const mint = (url.searchParams.get('mint') || '').trim();
  const positionRaw = Number(url.searchParams.get('position') || 1000);
  const daysRaw = Number(url.searchParams.get('days') || 30);
  const feeRaw = url.searchParams.get('fee');
  const positionUsd = Number.isFinite(positionRaw) && positionRaw >= 10 && positionRaw <= 1_000_000 ? positionRaw : 1000;
  const days = daysRaw === 7 ? 7 : 30;
  const feeOverridePct = feeRaw == null || feeRaw === ''
    ? null
    : (Number.isFinite(Number(feeRaw)) && Number(feeRaw) > 0 && Number(feeRaw) <= 5 ? Number(feeRaw) : null);
  return { mint, positionUsd, days, feeOverridePct };
}

async function buildPlan({ mint, positionUsd, days, feeOverridePct }) {
  const key = `${mint}|${positionUsd}|${days}|${feeOverridePct ?? ''}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;

  const sources = [];
  const cgHeaders = CG_KEY ? (CG_IS_PRO ? { 'x-cg-pro-api-key': CG_KEY } : { 'x-cg-demo-api-key': CG_KEY }) : {};

  // 1) The token's pools + token identity (GeckoTerminal, no key).
  const [poolsRes, tokenRes, infoRes] = await Promise.all([
    fetchJson(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}/pools?page=1`),
    fetchJson(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}`),
    fetchJson(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}/info`),
  ]);
  let token = { address: mint, name: null, symbol: null, coingeckoCoinId: null };
  if (tokenRes.ok && tokenRes.json?.data?.attributes) {
    const a = tokenRes.json.data.attributes;
    token.name = a.name || null;
    token.symbol = a.symbol || null;
    sources.push({ name: 'GeckoTerminal token (Solana, no key)', ok: true });
  } else {
    sources.push({ name: 'GeckoTerminal token', ok: false, status: tokenRes.status, detail: tokenRes.json?.errors?.[0]?.detail || tokenRes.error || tokenRes.text || 'no data' });
  }
  if (infoRes.ok && infoRes.json?.data?.attributes) {
    const a = infoRes.json.data.attributes;
    if (a.coingecko_coin_id) token.coingeckoCoinId = a.coingecko_coin_id;
    sources.push({ name: 'GeckoTerminal token info (Solana, no key)', ok: true });
  } else {
    sources.push({ name: 'GeckoTerminal token info', ok: false, status: infoRes.status, detail: infoRes.json?.errors?.[0]?.detail || infoRes.error || infoRes.text || 'no data' });
  }

  let pools = null;
  if (poolsRes.ok && Array.isArray(poolsRes.json?.data)) {
    pools = poolsRes.json.data;
    sources.push({ name: 'GeckoTerminal token pools p.1 (Solana, no key)', ok: true });
  } else {
    sources.push({ name: 'GeckoTerminal token pools', ok: false, status: poolsRes.status, detail: poolsRes.json?.errors?.[0]?.detail || poolsRes.error || poolsRes.text || 'no data' });
  }

  const picked = pools
    ? pickPools(pools).filter((p) => isPlannablePool(p, token.symbol))
    : [];

  // 2) Each picked pool's own daily price history (for IL).
  const ohlcvByAddr = new Map();
  await Promise.all(picked.map(async (p) => {
    const r = await fetchJson(
      `https://api.geckoterminal.com/api/v2/networks/solana/pools/${p.address}/ohlcv/day?aggregate=1&limit=${days + 1}`,
    );
    if (r.ok && Array.isArray(r.json?.data?.attributes?.ohlcv_list)) {
      ohlcvByAddr.set(p.address, r.json.data.attributes.ohlcv_list);
    }
    sources.push({
      name: `GeckoTerminal OHLCV day x${days + 1} — ${p.dex} ${p.name || p.address.slice(0, 8)}`,
      ok: r.ok,
      ...(r.ok ? {} : { status: r.status, detail: r.json?.errors?.[0]?.detail || r.error || r.text || 'no data' }),
    });
  }));

  // 3) CoinGecko market chart for the token, as a cross-check (no key
  // needed; only possible when the feed gave us a CoinGecko coin id).
  let marketChart = null;
  if (token.coingeckoCoinId) {
    const mc = await fetchJson(`${CG_BASE}/coins/${token.coingeckoCoinId}/market_chart?vs_currency=usd&days=${days}`, { headers: cgHeaders });
    if (mc.ok && Array.isArray(mc.json?.prices) && mc.json.prices.length >= 2) {
      const prices = mc.json.prices;
      marketChart = {
        startPriceUsd: prices[0][1],
        endPriceUsd: prices[prices.length - 1][1],
        changePct: (prices[prices.length - 1][1] / prices[0][1] - 1) * 100,
        points: prices.length,
      };
      sources.push({ name: `CoinGecko API v3 market_chart ${token.coingeckoCoinId} ${days}d` + (CG_KEY ? ' (key)' : ' (no key)'), ok: true });
    } else {
      sources.push({ name: 'CoinGecko API v3 market_chart', ok: false, status: mc.status, detail: mc.json?.status?.error_message || mc.error || mc.text || 'no data' });
    }
  } else {
    sources.push({ name: 'CoinGecko API v3 market_chart', ok: false, detail: 'no CoinGecko coin id reported for this token, so no market chart was requested' });
  }

  // 4) CoinGecko Onchain token info — key only; the endpoint 401s without one.
  if (CG_KEY) {
    const info = await fetchJson(`${CG_BASE}/onchain/networks/solana/tokens/${mint}`, { headers: cgHeaders });
    sources.push({
      name: 'CoinGecko API v3 Onchain token info (key)',
      ok: info.ok,
      ...(info.ok ? {} : { status: info.status, detail: info.json?.status?.error_message || info.error || info.text || 'no data' }),
    });
    if (info.ok && !token.coingeckoCoinId) {
      token.coingeckoCoinId = info.json?.data?.attributes?.coingecko_coin_id || null;
    }
  } else {
    sources.push({ name: 'CoinGecko API v3 Onchain token info', ok: false, detail: 'not attempted — no API key configured (endpoint requires one); GeckoTerminal covers token identity instead' });
  }

  const plans = picked.map((p) => planPool(p, ohlcvByAddr.get(p.address) || null, { positionUsd, days, feeOverridePct }));
  const { ranked, unknown } = rankPlans(plans);

  const data = {
    generatedAt: new Date().toISOString(),
    sources,
    inputs: { mint, positionUsd, days, feeOverridePct },
    token,
    marketChart,
    plans,
    best: ranked[0] || null,
    rankedCount: ranked.length,
    unknownCount: unknown.length,
    note: writeSummary(token, plans, { positionUsd, days }),
    assumptions: [
      'Fee income = position x (24h volume x fee rate / pool liquidity) x days. It extrapolates one day of volume — volume is not a promise.',
      'Fee rate is an assumption per DEX (see each pool’s fee note): GeckoTerminal does not report pool fees. Override it in the form to re-plan with your own rate.',
      'Impermanent loss = 2·√r/(1+r) − 1 for a 50/50 constant-product pool, where r is the pool price ratio over the horizon, measured from the pool’s own daily OHLCV closes.',
      'Only pools whose quote token is USD-pegged and whose base token is the queried token are planned: otherwise the pool’s USD price move is not the pair ratio and the IL number would be wrong, so those pools are excluded rather than shown with a fudged number.',
      'Concentrated-liquidity pools (Orca Whirlpool, Raydium CLMM, Meteora DLMM) behave differently out of range; the 50/50 figure is a baseline for comparison, not a quote for a ranged position.',
      'IL is computed from the pool’s USD price move. That equals the pair ratio only when the quote token is USD-pegged; otherwise the plan flags the quote as not stable.',
    ],
    disclaimer: 'Not financial advice. Estimates only — past volume and past prices do not predict future returns. Unknown means the feed did not report it.',
  };

  cache.set(key, { at: Date.now(), data });
  return data;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' };

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, coingeckoKeyConfigured: Boolean(CG_KEY) }));
      return;
    }
    if (url.pathname === '/api/plan') {
      const inputs = parseInputs(url);
      if (!MINT_RE.test(inputs.mint)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'mint must be a Solana token mint address (32–44 base58 characters)' }));
        return;
      }
      const data = await buildPlan(inputs);
      const ok = data.plans.length > 0;
      res.writeHead(ok ? 200 : 502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
      return;
    }
    let file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const filePath = path.normalize(path.join(PUBLIC_DIR, file));
    if (!filePath.startsWith(PUBLIC_DIR) || !existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath);
    const body = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(body);
  } catch (err) {
    if (res.headersSent) { res.end(); return; }
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(err?.message || err) }));
  }
});

server.listen(PORT, () => {
  console.log(`LP Position Planner running at http://localhost:${PORT}`);
  console.log(`CoinGecko key configured: ${Boolean(CG_KEY)} (not required — pools and market chart work without one)`);
});
