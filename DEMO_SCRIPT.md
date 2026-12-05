# Demo script — LP Position Planner (≤ 3 min)

Total: ~2 min 30 s. Record the screen at the live demo
https://haru-node.duckdns.org:10446/ (or http://localhost:3000) with
voiceover. No wallet, no key, no login needed.

## 0:00–0:20 — The question
"Should you LP this pair, and in which pool? This planner answers with
real volume and real price history — fees on one side, impermanent loss
on the other." Show the form: SOL, $1,000, 30 days. Press Plan it.

## 0:20–1:00 — The comparison table
Scroll the pool comparison. Point at the best net estimate (Meteora
SOL/USDC, about +$1,219 at the time of recording) and the worst
(Raydium SOL/USDC, about +$88). Say: "Same pair, five pools, five
different answers — because volume and liquidity differ. All five are
SOL/USDC, so it is a like-for-like comparison."

## 1:00–1:40 — How each number was built
Open the detail cards. Read one aloud: "Fees $1,243 — that is the
pool's last 24h of volume times a 0.25% fee, times our share of the
pool, times 30 days. IL −$25 — measured from the pool's own daily
closes: SOL fell about 37% in 30 days, and the formula gives −2.5%."
Point at the fee note: "The fee is an assumption — the feed does not
report pool fees — so it is written next to the number, and you can
override it."

## 1:40–2:20 — The honest limits
Show the Assumptions section. Say: "Three things it does not hide:
fees extrapolate one day of volume; the IL formula is for a 50/50 pool,
so a concentrated position out of range behaves differently; and pools
where the price history would measure the wrong ratio are left out
entirely instead of being shown with a fudged number. Unknown is shown
as unknown, never as zero." Show the Sources list, including the
CoinGecko Onchain line marked 'not attempted — no key'.

## 2:20–2:30 — Close
Show the terminal: `npm test` (11/11) and `node scripts/smoke.mjs`
(SMOKE PASS). Say: "Zero dependencies, Node 18+. Data is CoinGecko
plus GeckoTerminal, no key needed. It is a calculator, not a signal —
it never promises a return."
