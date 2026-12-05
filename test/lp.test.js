import test from 'node:test';
import assert from 'node:assert/strict';
import {
  num, fmtUsd, impermanentLossPct, estimateFeesUsd, normalisePool,
  pickPools, ohlcvPriceRatio, planPool, rankPlans, writeSummary,
  isPlannablePool,
} from '../lib/lp.js';

test('num: null and empty stay unknown, never 0', () => {
  assert.equal(num(null), null);
  assert.equal(num(undefined), null);
  assert.equal(num(''), null);
  assert.equal(num('12.5'), 12.5);
  assert.equal(num(0), 0); // a real zero is a real zero
});

test('impermanentLossPct: known values from the 50/50 formula', () => {
  assert.equal(impermanentLossPct(1), 0); // no move, no loss
  assert.ok(Math.abs(impermanentLossPct(4) - (-0.2)) < 1e-12); // 4x up
  assert.ok(Math.abs(impermanentLossPct(0.25) - (-0.2)) < 1e-12); // 4x down, symmetric
  // SOL 30d: pool price fell to 0.6328 of its start (live-verified 2026-12-06)
  assert.ok(Math.abs(impermanentLossPct(0.6328) - (-0.02566)) < 1e-4);
  assert.equal(impermanentLossPct(null), null);
  assert.equal(impermanentLossPct(0), null);
  assert.equal(impermanentLossPct(-2), null);
});

test('estimateFeesUsd: orca SOL/USDC live numbers, recomputed by hand', () => {
  // position $1,000, 24h volume $218,302,042, TVL $13,462,710, fee 0.05%, 30 days
  const fees = estimateFeesUsd(1000, 218302042, 13462710, 0.0005, 30);
  // pool daily fees = 218,302,042 x 0.0005 = 109,151.02; share = 1000/13,462,710
  const expected = 1000 * ((218302042 * 0.0005) / 13462710) * 30;
  assert.ok(Math.abs(fees - expected) < 1e-6);
  assert.ok(fees > 200 && fees < 300, `fees ${fees} out of expected range`);
  assert.equal(estimateFeesUsd(1000, null, 13462710, 0.0005, 30), null);
  assert.equal(estimateFeesUsd(1000, 218302042, null, 0.0005, 30), null);
  assert.equal(estimateFeesUsd(1000, 218302042, 0, 0.0005, 30), null);
  assert.equal(estimateFeesUsd(1000, 218302042, 13462710, null, 30), null);
});

test('normalisePool reads symbols from the pool name, not mint ids', () => {
  const p = normalisePool({
    attributes: { address: 'abc', name: 'SOL / USDC', volume_usd: { h24: '100' }, reserve_in_usd: '1000' },
    relationships: { dex: { data: { id: 'orca' } }, base_token: { data: { id: 'solana_So111' } }, quote_token: { data: { id: 'solana_EPjF' } } },
  });
  assert.equal(p.baseSymbol, 'SOL');
  assert.equal(p.quoteSymbol, 'USDC');
  assert.equal(p.baseTokenId, 'solana_So111');
  assert.equal(p.volume24hUsd, 100);
});

test('pickPools: only Raydium/Orca/Meteora, max 2 per DEX, by volume', () => {
  const mk = (dex, vol, name = 'SOL / USDC') => ({
    attributes: { address: dex + vol, name, volume_usd: { h24: String(vol) }, reserve_in_usd: '1000' },
    relationships: { dex: { data: { id: dex } } },
  });
  const pools = [
    mk('orca', 100), mk('orca', 90), mk('orca', 80),
    mk('raydium', 95), mk('meteora', 85), mk('pump-fun', 999),
    mk('raydium-clmm', 70), mk('meteora-dlmm', 60),
  ];
  const picked = pickPools(pools);
  assert.equal(picked.length, 6);
  assert.ok(!picked.some((p) => p.dex === 'pump-fun')); // not a target DEX
  assert.equal(picked.filter((p) => p.dex === 'orca').length, 2); // capped
  assert.equal(picked[0].dex, 'orca'); // highest volume first
  assert.equal(picked[0].volume24hUsd, 100);
});

test('ohlcvPriceRatio: newest-first list, ratio spans the horizon', () => {
  // 31 daily closes, newest first: 100, 99, ..., 70
  const candles = Array.from({ length: 31 }, (_, i) => [1700000000 - i * 86400, 0, 0, 0, 100 - i, 0]);
  const r = ohlcvPriceRatio(candles, 30);
  assert.equal(r.ratio, 100 / 70);
  assert.equal(r.points, 31);
  assert.equal(r.startClose, 70);
  assert.equal(r.endClose, 100);
  assert.equal(ohlcvPriceRatio(candles, 7).ratio, 100 / 93);
  assert.equal(ohlcvPriceRatio([candles[0]], 30), null); // too few candles
  assert.equal(ohlcvPriceRatio(null, 30), null);
});

test('planPool: full plan, verdict, and unknown handling', () => {
  const pool = {
    address: 'x', name: 'SOL / USDC', dex: 'orca', baseSymbol: 'SOL', quoteSymbol: 'USDC',
    priceUsd: 57, reserveUsd: 13462710, volume24hUsd: 218302042,
  };
  const candles = Array.from({ length: 31 }, (_, i) => [1700000000 - i * 86400, 0, 0, 0, 100 - i, 0]);
  const plan = planPool(pool, candles, { positionUsd: 1000, days: 30, feeOverridePct: null });
  assert.equal(plan.feeRate, 0.0005); // orca assumption
  assert.ok(plan.feesUsd > 200);
  assert.ok(Math.abs(plan.ilPct - impermanentLossPct(100 / 70)) < 1e-12);
  assert.ok(Math.abs(plan.ilUsd - 1000 * plan.ilPct) < 1e-6);
  assert.ok(Math.abs(plan.netUsd - (plan.feesUsd + plan.ilUsd)) < 1e-6);
  assert.equal(plan.verdict, 'fees cover IL');
  assert.equal(plan.quoteStable, true);

  const noVol = planPool({ ...pool, volume24hUsd: null }, candles, { positionUsd: 1000, days: 30 });
  assert.equal(noVol.feesUsd, null);
  assert.equal(noVol.netUsd, null);
  assert.equal(noVol.verdict, 'unknown');

  const noHist = planPool(pool, null, { positionUsd: 1000, days: 30 });
  assert.equal(noHist.ilPct, null);
  assert.equal(noHist.netUsd, null);

  const override = planPool(pool, candles, { positionUsd: 1000, days: 30, feeOverridePct: 0.25 });
  assert.equal(override.feeRate, 0.0025);
  assert.match(override.feeNote, /User-supplied fee 0.25%/);
});

test('isPlannablePool: only base-token vs stable-quote pools', () => {
  const solUsdc = { baseSymbol: 'SOL', quoteSymbol: 'USDC' };
  const wethSol = { baseSymbol: 'WETH', quoteSymbol: 'SOL' };
  const usdcSol = { baseSymbol: 'USDC', quoteSymbol: 'SOL' };
  assert.equal(isPlannablePool(solUsdc, 'SOL'), true);
  // WETH/SOL for a SOL query: OHLCV tracks WETH/USD, not the pair ratio.
  assert.equal(isPlannablePool(wethSol, 'SOL'), false);
  // USDC/SOL: base is not the queried token, quote is not stable.
  assert.equal(isPlannablePool(usdcSol, 'SOL'), false);
  assert.equal(isPlannablePool(usdcSol, 'USDC'), false);
  // Unknown token symbol: only the stable-quote rule can be enforced.
  assert.equal(isPlannablePool(solUsdc, null), true);
  assert.equal(isPlannablePool(wethSol, null), false);
});

test('rankPlans: unknown nets go last, never above a measured loss', () => {
  const plans = [
    { netUsd: -50, dex: 'a' },
    { netUsd: null, dex: 'b' },
    { netUsd: 100, dex: 'c' },
  ];
  const { ranked, unknown } = rankPlans(plans);
  assert.deepEqual(ranked.map((p) => p.dex), ['c', 'a']);
  assert.deepEqual(unknown.map((p) => p.dex), ['b']);
});

test('writeSummary only asserts what the numbers support', () => {
  const plans = [
    { netUsd: 100, feesUsd: 120, ilUsd: -20, dex: 'orca', name: 'SOL / USDC', verdict: 'fees cover IL' },
    { netUsd: -30, feesUsd: 10, ilUsd: -40, dex: 'raydium', name: 'SOL / USDC', verdict: 'IL exceeds fees' },
  ];
  const note = writeSummary({ symbol: 'SOL' }, plans, { positionUsd: 1000, days: 30 });
  assert.match(note, /Best net estimate: orca/);
  assert.match(note, /1 of 2 ranked pools have estimated fees covering/);
  const empty = writeSummary({ symbol: 'SOL' }, [], { positionUsd: 1000, days: 30 });
  assert.match(empty, /No pool has a complete estimate/);
});

test('fmtUsd handles null and negatives', () => {
  assert.equal(fmtUsd(null), 'unknown');
  assert.equal(fmtUsd(-25.7), '-$25.70');
  assert.equal(fmtUsd(1.5e9), '$1.50B');
});
