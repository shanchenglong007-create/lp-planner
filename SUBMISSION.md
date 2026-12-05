# Submission pack — Long Tail: Trading & Financial Markets with Coingecko Data

## The bounty picked

- **Title:** Long Tail: Trading & Financial Markets with Coingecko Data
- **Sponsor:** Coingecko (via Superteam Earn)
- **Listing:** https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/
- **Idea:** #2, LP position planner — "For Raydium, Orca or Meteora pools,
  estimate fee income against impermanent loss from real volume and price
  history, and compare pools for the same pair."
- **Prizes (USDC only for 1st–3rd; the rest is an API plan, not cash):**
  - 1st: $3,000 USDC + 1-year CoinGecko API Lite plan (worth $5,988)
  - 2nd: $2,000 USDC + 1-year CoinGecko API Lite plan (worth $5,988)
  - 3rd: $1,250 USDC + 1-year CoinGecko API Lite plan (worth $5,988)
  - 4th / 5th: 1-year CoinGecko API Analyst plan only, no USDC
- **Deadline:** 15 December 2026, 23:59 UTC (results 22 December 2026).
  Caveat: the Trading page text fetched on 2026-12-06 does not itself
  show the date fields — the deadline is the hackathon-wide window
  (build 1–15 Dec, results 22 Dec), verified on the sibling Consumer
  Apps and Analytics listings for the same hackathon. Re-confirm on the
  listing page before submitting.
- **What to submit (from the listing page, read 2026-12-06):**
  - A link to your live app or demo (this has a UI, so a live link is expected)
  - A public GitHub repo
  - A demo video of up to 3 minutes (YouTube, Loom or X), viewable by
    anyone with the link
  - A README with setup steps and a `.env.example` (no real keys), a
    "How Coingecko API is used" section, a "How Solana is used" section,
    2–4 screenshots or GIFs, and — for an existing project — what was
    built from 1 Dec onwards (this is a new project, so n/a)
  - CoinGecko API data attributed wherever it is shown
- **Eligibility (from the listing):** open worldwide (subject to
  Superteam Earn terms and CoinGecko regional eligibility); project
  must be built during the hackathon (1–15 Dec); one project, one
  track; CoinGecko API data must be a core part; the project must use
  Solana (onchain data, wallet, signing, payment, or a program).
  Never commit API keys; leaked keys or fabricated results take an
  entry out of the running.
- **Track brief (verbatim substance):** "Build tools that help traders,
  LPs and treasuries find, size, execute and manage positions on Solana.
  Trading bots, backtesters, risk dashboards, LP planners and execution
  tools all count. … The numbers must be right and the risk visible.
  You don't need to show profits."
  Judging lens: "are the numbers right, and is the risk handled?"
- **CoinGecko Analyst key:** claim via the access form on the listing
  by **12 Dec 2026, 23:59 UTC** for a free key until 31 Dec. Not done
  here — no form was filled in and no account was logged into. Not
  needed for this build: pools, OHLCV and market chart work without a
  key; the Onchain token info endpoint is key-only and is honestly
  reported as "not attempted" when no key is configured.

## Why this cut

- The track's idea #2 is directly demoable with no-key data: pool
  volume, liquidity and OHLCV are all on GeckoTerminal; the token's
  price history is on CoinGecko market_chart (no key). Nothing in the
  core flow needs the Analyst key.
- The other ideas need more than a day-one build can honestly show:
  the backtester needs survivorship-bias-free history plus slippage
  modelling; funding/basis needs perps venues; execution-quality needs
  a wallet's trade history; the RWA premium tracker needs a reference
  price from another source.
- The honest edge: the planner's value is the comparison (same pair,
  different pools) plus visible risk — the fee assumption is labelled
  as an assumption, IL is measured from the pool's own history, and
  pools that would make the IL number wrong are excluded, not fudged.

## What was built (new project, 2026-12-06)

- `server.js` — zero-dependency Node server: `/api/health`,
  `/api/plan?mint=&position=&days=&fee=`, static UI, 5-minute cache.
- `lib/lp.js` — pure planning logic: 50/50 IL formula, fee estimate,
  pool picking (Raydium/Orca/Meteora, max 2 per DEX, max 6), OHLCV
  price ratio, ranking (unknown nets last), auto-written summary.
- `public/` — form (mint presets SOL/USDC/BONK/JUP, position, horizon,
  fee override), comparison table, per-pool detail cards, token
  context, assumptions, sources.
- `test/lp.test.js` — 11 unit tests, including hand-recomputed live
  numbers (Orca SOL/USDC fees) and the IL formula at r = 1, 4, 0.25.
- `scripts/smoke.mjs` — live smoke test: boots the server, checks
  health + plan for SOL, recomputes IL from the reported price ratio.
- `scripts/make-video.sh` — builds `demo.mp4` from the 5 screenshots.

## Verification (local, 2026-12-06)

- `npm test`: 11/11 pass.
- `node scripts/smoke.mjs`: SMOKE PASS — 5 pools planned for SOL, all
  with live volume + liquidity, all SOL vs a USD-pegged quote; IL
  recomputed from the price ratio matches the formula for all 5;
  market chart SOL 30d −36.42% over 721 points; invalid mint returns 400.
- Live numbers at smoke time (SOL, $1,000, 30 days): best net Meteora
  SOL/USDC +$1,218.52 (fees $1,243.26, IL −$24.74); worst net Raydium
  SOL/USDC +$88.31. All 5 pools' estimated fees covered IL at that
  moment — the page shows the verdict per pool and never claims it
  will stay that way.
- Honest-limit fix found during the build: a WETH/SOL pool was first
  planned for a SOL query, but its OHLCV tracks WETH/USD, not the
  WETH/SOL pair ratio, so its IL would have been wrong. The planner
  now only plans pools where the queried token is the base and the
  quote is USD-pegged; other pools are excluded and the rule is written
  in the README and the API assumptions.

## Submission checklist

- [x] Live demo link — deployed: https://haru-node.duckdns.org:10446/
      (Japan server, lp-planner.service, inner port 3102, nginx TLS 10446;
      public check: home 200, /api/health OK, /api/plan 5 SOL/USDC pools live)
- [ ] Public GitHub repo — to create: `lp-planner`
- [x] Demo video ≤ 3 min — BUILT locally 2026-12-06 06:30 UTC:
      `demo.mp4`, 150.000 s, 1280×720, h264, 25 fps, from the 5 real
      screenshots via `scripts/make-video.sh` (captions checked at 15s /
      75s / 135s). Still needs YouTube upload (Unlisted) by the main
      agent — video file is local only.
- [x] 2–4 screenshots / GIFs in the README — captured 2026-12-05
      22:25 UTC, 5 shots, 1280×900, all verified against the live demo
      (IL display bug found in review — "−0.02%" instead of "−2.45%" —
      fixed in public/app.js, re-deployed, re-shot)
- [x] CoinGecko attribution wherever data is shown ("Market data powered
      by CoinGecko", GeckoTerminal credited as CoinGecko's onchain/DEX
      data service)
- [ ] Submit on the listing before 15 Dec 2026, 23:59 UTC
