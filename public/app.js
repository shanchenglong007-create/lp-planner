const $ = (id) => document.getElementById(id);

function fmtUsd(v) {
  if (v == null) return 'unknown';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  return `${sign}$${a.toFixed(2)}`;
}
function fmtPct(v, signed = true) {
  if (v == null) return 'unknown';
  return `${signed && v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
}
function fmtDate(ts) {
  if (ts == null) return 'unknown';
  return new Date(ts).toISOString().slice(0, 10);
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

async function loadPlan() {
  const mint = $('mint').value.trim();
  const position = $('position').value;
  const days = $('days').value;
  const fee = $('fee').value.trim();
  $('status').textContent = 'Loading live pool data…';
  const q = new URLSearchParams({ mint, position, days });
  if (fee) q.set('fee', fee);
  let res, data;
  try {
    res = await fetch('/api/plan?' + q.toString());
    data = await res.json();
  } catch (e) {
    $('status').textContent = 'Failed to reach the planner: ' + e.message;
    return;
  }
  if (!res.ok) {
    $('status').textContent = 'Error: ' + (data.error || ('HTTP ' + res.status));
    return;
  }
  $('status').textContent = '';
  $('note').textContent = data.note || '';
  $('generatedAt').textContent = data.generatedAt ? 'Generated at ' + data.generatedAt + ' (UTC).' : '';

  $('plans').innerHTML = data.plans.length ? data.plans.map((p) => {
    const netCls = p.netUsd == null ? '' : (p.netUsd > 0 ? 'up' : 'down');
    const ilCls = p.ilUsd == null ? '' : (p.ilUsd < 0 ? 'down' : '');
    return `<tr>
      <td>${esc(p.name || p.address)}${p.quoteStable === false ? ' <span title="Quote is not USD-pegged — IL is approximate">⚠ non-stable quote</span>' : ''}</td>
      <td>${esc(p.dex)}</td>
      <td class="num">${fmtUsd(p.reserveUsd)}</td>
      <td class="num">${fmtUsd(p.volume24hUsd)}</td>
      <td class="num">${p.feeRate != null ? (p.feeRate * 100).toFixed(2) + '%' : 'unknown'}</td>
      <td class="num">${fmtUsd(p.feesUsd)}</td>
      <td class="num">${fmtPct(p.priceMovePct)}</td>
      <td class="num ${ilCls}">${fmtUsd(p.ilUsd)}${p.ilPct != null ? ' (' + (p.ilPct * 100).toFixed(2) + '%)' : ''}</td>
      <td class="num ${netCls}">${fmtUsd(p.netUsd)}</td>
      <td>${esc(p.verdict)}</td>
    </tr>`;
  }).join('') : '<tr><td colspan="10">No Raydium / Orca / Meteora pools found for this mint.</td></tr>';

  $('details').innerHTML = data.plans.length ? data.plans.map((p) => `
    <div class="card">
      <b>${esc(p.dex)} — ${esc(p.name || '')}</b>
      <span>Fee: ${p.feeRate != null ? (p.feeRate * 100).toFixed(2) + '%' : 'unknown'} — ${esc(p.feeNote)}</span>
      <span>Price: ${fmtUsd(p.ohlcvStartClose)} (${fmtDate(p.ohlcvStartTs)}) → ${fmtUsd(p.ohlcvEndClose)} (${fmtDate(p.ohlcvEndTs)}), ${p.ohlcvPoints || 0} daily closes</span>
      <span>IL formula: 2·√r/(1+r) − 1 with r = ${p.priceRatio != null ? p.priceRatio.toFixed(4) : 'unknown'}</span>
    </div>`).join('') : '<span class="muted">No plan yet.</span>';

  $('marketChart').textContent = data.marketChart
    ? `CoinGecko market chart for ${esc(data.token.symbol || data.token.address)}: ${fmtUsd(data.marketChart.startPriceUsd)} → ${fmtUsd(data.marketChart.endPriceUsd)} over ${data.inputs.days} days (${fmtPct(data.marketChart.changePct)}, ${data.marketChart.points} points). Cross-check against the pools' own price moves above.`
    : 'CoinGecko market chart: unknown — no CoinGecko coin id was reported for this token, so no chart was requested.';

  $('assumptions').innerHTML = (data.assumptions || []).map((a) => `<li>${esc(a)}</li>`).join('');
  $('sources').innerHTML = (data.sources || []).map((s) => {
    const cls = s.ok ? 'up' : 'down';
    return `<li><span class="${cls}">${s.ok ? 'OK' : 'FAILED'}</span> — ${esc(s.name)}${s.ok ? '' : ` (HTTP ${s.status ?? '—'}: ${esc(s.detail || '')})`}</li>`;
  }).join('');
}

document.querySelectorAll('.presets button').forEach((b) => {
  b.addEventListener('click', () => { $('mint').value = b.dataset.mint; });
});
$('planForm').addEventListener('submit', (e) => { e.preventDefault(); loadPlan(); });
loadPlan();
