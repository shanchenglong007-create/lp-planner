// Live smoke test: boots the real server on an ephemeral port and checks
// /api/health + /api/plan against live upstream data.
// Run: node scripts/smoke.mjs   (exits non-zero on any failed assertion)
import { spawn } from 'node:child_process';
import { impermanentLossPct } from '../lib/lp.js';

const PORT = 3198;
const SOL = 'So11111111111111111111111111111111111111112';
const server = spawn(process.execPath, ['server.js'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
server.stdout.on('data', (d) => { out += d; });
server.stderr.on('data', (d) => { out += d; });

const fail = (msg) => { console.error('SMOKE FAIL:', msg); console.error(out); server.kill(); process.exit(1); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let up = false;
  for (let i = 0; i < 30; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.ok) { up = true; break; } } catch { /* not up yet */ }
    await sleep(500);
  }
  if (!up) fail('server did not start');

  const health = await (await fetch(`http://127.0.0.1:${PORT}/api/health`)).json();
  if (health.ok !== true) fail('health not ok: ' + JSON.stringify(health));
  console.log('health OK:', JSON.stringify(health));

  const res = await fetch(`http://127.0.0.1:${PORT}/api/plan?mint=${SOL}&position=1000&days=30`);
  const data = await res.json();
  console.log('plan HTTP', res.status, '| generatedAt', data.generatedAt);
  if (!res.ok) fail('plan not ok: ' + JSON.stringify(data).slice(0, 500));
  if (!Array.isArray(data.plans) || data.plans.length < 3) {
    fail('expected >= 3 pools planned, got ' + JSON.stringify(data.plans?.length));
  }
  const live = data.plans.filter((p) => p.volume24hUsd != null && p.reserveUsd != null);
  if (live.length < 3) fail('too few pools with live volume+liquidity: ' + live.length);
  console.log(`pools OK: ${data.plans.length} planned, ${live.length} with live volume+liquidity`);
  // Every planned pool must be a same-pair comparison: base is SOL and
  // the quote is USD-pegged, so the OHLCV ratio is the pair ratio.
  for (const p of data.plans) {
    if (p.baseSymbol !== 'SOL' || p.quoteStable !== true) {
      fail(`pool ${p.dex} ${p.name} is not a plannable SOL/stable pair (base ${p.baseSymbol}, quoteStable ${p.quoteStable})`);
    }
  }
  console.log('pair check OK: all planned pools are SOL vs a USD-pegged quote');
  for (const p of data.plans) {
    console.log(`  ${p.dex} ${p.name}: vol ${p.volume24hUsd} TVL ${p.reserveUsd} fee ${p.feeRate} fees ${p.feesUsd} IL ${p.ilPct} net ${p.netUsd} verdict ${p.verdict}`);
  }
  // Recompute IL from the reported price ratio — the server's IL must be
  // exactly the 50/50 formula applied to that ratio.
  const withIl = data.plans.filter((p) => p.ilPct != null && p.priceRatio != null);
  if (!withIl.length) fail('no pool has a measured IL');
  for (const p of withIl) {
    const expected = impermanentLossPct(p.priceRatio);
    if (Math.abs(p.ilPct - expected) > 1e-9) fail(`IL mismatch for ${p.dex}: ${p.ilPct} vs formula ${expected}`);
    if (Math.abs(p.ilUsd - 1000 * p.ilPct) > 1e-6) fail(`IL $ mismatch for ${p.dex}`);
    if (p.netUsd != null && Math.abs(p.netUsd - (p.feesUsd + p.ilUsd)) > 1e-6) fail(`net mismatch for ${p.dex}`);
  }
  console.log(`IL OK: ${withIl.length} pools recomputed from price ratio, formula matches`);
  if (!data.best) fail('no best plan ranked');
  console.log(`best: ${data.best.dex} ${data.best.name} net ${data.best.netUsd}`);
  if (!data.marketChart || data.marketChart.changePct == null) {
    console.log('WARNING: CoinGecko market chart missing (cross-check unavailable)');
  } else {
    console.log(`market chart OK: SOL 30d ${data.marketChart.changePct.toFixed(2)}% over ${data.marketChart.points} points`);
  }
  if (typeof data.note !== 'string' || data.note.length < 100) fail('summary note missing/too short');
  console.log('note OK, first line:', data.note.split('\n')[0]);
  const bad = data.sources.filter((s) => !s.ok);
  if (bad.length) console.log('WARNING sources failed:', JSON.stringify(bad.map((s) => s.name)));
  // Invalid mint must be a clean 400, not a 500.
  const badRes = await fetch(`http://127.0.0.1:${PORT}/api/plan?mint=not-a-mint`);
  if (badRes.status !== 400) fail('invalid mint should be 400, got ' + badRes.status);
  console.log('invalid mint OK: 400');
  console.log('SMOKE PASS');
} finally {
  server.kill();
}
