# LP Position Planner — Solana

For Raydium, Orca and Meteora pools: fee income vs impermanent loss, from
real volume and price history — and the same pair compared across pools.
A calculator, not a signal: it never promises a return, it shows the
trade-off and the assumptions behind every number.

Built for the Superteam Earn **Long Tail: Trading & Financial Markets
with Coingecko Data** hackathon (idea #2, LP position planner).
Live demo: https://haru-node.duckdns.org:10446/

## How it works

1. Enter a Solana token mint (SOL by default), a position size in USD
   (default $1,000) and a horizon (7 or 30 days).
2. The server fetches the token's pools from GeckoTerminal, keeps only
   Raydium / Orca / Meteora pools, and plans the top ones by 24h volume
   (at most 2 per DEX, at most 6 total).
3. For each pool it computes:
   - **Fee income (estimate)** = position × (24h volume × fee rate / pool
     liquidity) × days. This extrapolates one day of volume — volume is
     not a promise.
   - **Impermanent loss (measured)** = 2·√r/(1+r) − 1, where r is the
     pool's price ratio over the horizon, taken from the pool's own daily
     OHLCV closes.
   - **Net** = fees + IL (IL is negative), with a verdict: "fees cover IL"
     or "IL exceeds fees".
4. Pools are ranked by net estimate. A pool whose volume, liquidity or
   price history was not reported has an unknown net and is never ranked
   above a measured one.

## The formulas and assumptions (read before trusting the numbers)

- **Fee rate is an assumption, not live data.** GeckoTerminal does not
  report a pool's fee, so the planner uses a documented typical tier per
  DEX: Raydium AMM 0.25%, Raydium CLMM 0.25% (tiers vary 0.01–1%),
  Orca Whirlpool 0.05% (common SOL/USDC tier), Meteora DLMM 0.25%
  (base fee varies by bin step). Every fee number is shown next to its
  assumption, and the form lets you override the rate to re-plan.
- **Only same-pair pools are compared.** A pool is planned only when the
  queried token is the base token and the quote token is USD-pegged
  (USDC, USDT, …). Otherwise the pool's USD price move is not the pair
  ratio and the IL number would be wrong — such pools are excluded,
  not shown with a fudged number.
- **50/50 constant-product IL.** The formula above is for a 50/50 pool.
  Concentrated-liquidity pools (Orca Whirlpool, Raydium CLMM, Meteora
  DLMM) behave differently out of range; the figure is a baseline for
  comparison, not a quote for a ranged position.
- **Unknown means unknown.** A missing volume, liquidity or price history
  produces "unknown", never a zero that would fake a $0 fee or 0% IL.

## Screenshots

Captured 2026-12-05 22:25 UTC from the live demo (1280×900):

- `screenshots/01-top.png` — the planner form (SOL, $1,000, 30 days) + summary
- `screenshots/02-planner.png` — the pool comparison table (5 SOL/USDC pools)
- `screenshots/03-details.png` — how each number was built (fee, IL, OHLCV dates)
- `screenshots/04-assumptions.png` — assumptions + sources
- `screenshots/05-sources.png` — CoinGecko token context + assumptions + sources

Demo video: `demo.mp4` (150.000 s, 1280×720, h264, 25 fps, built from
the 5 screenshots above with `scripts/make-video.sh`; captions name the
numbers visible in the frames, verified at 15s / 75s / 135s). YouTube
link goes here after upload (Unlisted, ≤ 3 min).

## How Coingecko API is used

- **CoinGecko API v3 `/coins/{id}/market_chart`** (no key needed): the
  token's price move over the same horizon, shown as a cross-check next
  to the pools' own price moves. Only requested when the feed reports a
  CoinGecko coin id for the token.
- **CoinGecko API v3 Onchain token info** (`/onchain/networks/solana/
  tokens/{mint}`): only when `COINGECKO_API_KEY` is set — the endpoint
  returns 401 without a key. Without a key the server uses
  GeckoTerminal only and says so in the Sources list.
- **GeckoTerminal API** (CoinGecko's onchain/DEX data service, no key):
  the token's pools (24h volume, liquidity, price), the token's name /
  symbol / CoinGecko coin id, and each pool's daily OHLCV history.
  Market data powered by CoinGecko.

## How Solana is used

Everything is Solana onchain data: the token is identified by its Solana
mint address, pools are Solana DEX pools (Raydium, Orca, Meteora), and
volumes, liquidity and prices are read from Solana pool data via
GeckoTerminal. No wallet connection is needed — the planner only reads
public onchain data and never moves funds.

## Run it

```sh
node --version   # >= 18, zero dependencies
cp .env.example .env   # optional; leave COINGECKO_API_KEY blank for the no-key path
node server.js   # http://localhost:3000
npm test         # 11 unit tests
node scripts/smoke.mjs   # live smoke test against real upstream data
```

## Deployment

Live at https://haru-node.duckdns.org:10446/ (systemd
`lp-planner.service`, Node 20, internal port 127.0.0.1:3102, nginx TLS
on 10446 reusing the haru-node.duckdns.org certificate).
Deployment gotcha fixed on the server: CoinGecko 429s over IPv6, so the
service runs with `NODE_OPTIONS=--dns-result-order=ipv4first` (same fix
as the Analytics board before it).

## What it does not do

- No yield promises, no "best pool" signal, no wallet, no trades.
- No backtest with survivorship bias: it plans from live pools and
  states the horizon; it does not claim what dead pools would have paid.
