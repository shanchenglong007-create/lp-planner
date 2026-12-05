#!/usr/bin/env bash
# Build the demo video from REAL screenshots of the running app.
# Usage: ./scripts/make-video.sh
# Inputs (all must be real captures of the live app):
#   screenshots/01-top.png  02-planner.png  03-details.png
#   screenshots/04-assumptions.png  05-sources.png
# Output: demo.mp4 (1280x720, 150s; no audio — captions carry the story).
# The script never invents frames: if a required screenshot is missing
# it stops and says which one, instead of substituting a mockup.
# Captions below name the numbers visible in the 2026-12-05 22:25 UTC
# capture set; if you re-shoot, re-check them against the new frames.
set -euo pipefail
cd "$(dirname "$0")/.."
for f in screenshots/01-top.png screenshots/02-planner.png screenshots/03-details.png screenshots/04-assumptions.png screenshots/05-sources.png; do
  if [ ! -f "$f" ]; then echo "MISSING: $f — capture it first"; exit 1; fi
done
command -v ffmpeg >/dev/null || { echo "ffmpeg not found"; exit 1; }
FONT=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
printf '%s' '1. LP Position Planner: fees vs impermanent loss, from real Solana volume and price history' > "$TMP/c1.txt"
printf '%s' '2. Same pair, five pools: best net Meteora SOL/USDC about $1,218; worst Raydium about $88' > "$TMP/c2.txt"
printf '%s' '3. Every number shows its work: fee 0.25 pct assumed, price $89.06 to $56.92, 31 daily closes' > "$TMP/c3.txt"
printf '%s' '4. Risk is visible: fees extrapolate one day of volume; IL is for a 50/50 pool' > "$TMP/c4.txt"
printf '%s' '5. Sources: CoinGecko market chart plus GeckoTerminal pools and OHLCV, no key needed' > "$TMP/c5.txt"
cap() { echo "drawtext=fontfile=$FONT:textfile=$TMP/c$1.txt:fontcolor=white:fontsize=24:box=1:boxcolor=black@0.6:x=(w-text_w)/2:y=h-64"; }
CAP1=$(cap 1); CAP2=$(cap 2); CAP3=$(cap 3); CAP4=$(cap 4); CAP5=$(cap 5)
# 5 shots x 30s = 150s (2:30) — under the 3-minute limit.
ffmpeg -y -loglevel error \
  -loop 1 -t 30 -i screenshots/01-top.png \
  -loop 1 -t 30 -i screenshots/02-planner.png \
  -loop 1 -t 30 -i screenshots/03-details.png \
  -loop 1 -t 30 -i screenshots/04-assumptions.png \
  -loop 1 -t 30 -i screenshots/05-sources.png \
  -filter_complex "\
[0:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25,$CAP1[v0]; \
[1:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25,$CAP2[v1]; \
[2:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25,$CAP3[v2]; \
[3:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25,$CAP4[v3]; \
[4:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25,$CAP5[v4]; \
[v0][v1][v2][v3][v4]concat=n=5:v=1:a=0[out]" \
  -map "[out]" -c:v libx264 -pix_fmt yuv420p -r 25 demo.mp4
echo "Wrote demo.mp4"
ffprobe -v error -show_entries format=duration -of csv=p=0 demo.mp4
