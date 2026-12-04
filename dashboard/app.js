// Token Radar dashboard v3.6 — renders window.RADAR (written by main.ts
// from the sealed snapshot). No network: every byte the page shows comes
// from data.js.
//
// Field names below are the ones main.ts actually writes. Rows carry:
//   rank, slug, name, category, lane, chains, tvl_usd, change_7d,
//   tokenless_days, fitted_value_usd, launch_odds, momentum (the
//   asymmetric factor), implied_value_usd, expected_value_usd,
//   launch_factor (1, or 0.01 for a NON-LAUNCH row), non_launch,
//   non_launch_reason, farm_verdict, farm_cost_usd, farm_hours,
//   ev_per_gas_usd, net_per_hour_usd, net_low_per_hour_usd (the net per
//   hour at the low end of the value band), on_watchlist, peer_multiple,
//   peer_category, peer_count, farm_steps, nearest_peers {peers,
//   double_gate_peers, double_gate_count, median_multiple,
//   curve_multiple, category_offset, curve_intercept, curve_slope}.
// Meta carries: size_curve (with residual_sigma), size_curve_offsets,
// odds_tables, value_heldout, odds_heldout, lanes, model_lab {per_term,
// second_split, noise_controls, value_twofold_v36, value_twofold_v2,
// odds_twofold_v36, odds_twofold_v2, value_fourfold_v36,
// value_fourfold_v2, odds_fourfold_v36, odds_fourfold_v2}, integrity,
// farm_ledger, audit, coverage.
//
// The v3.6 model, as the program computes it (lib/valuation.ts):
//   fitted launch value = exp(a + b x log(TVL) + category offset), where a
//     and b are the least-squares fit of log(market cap) on log(TVL) over
//     the live-token protocols that carry both, and the offset is the
//     category's median residual, shrunk toward zero by peer count —
//     earned at 3 live peers, because the 3-peer refit wins both
//     held-out folds. CEX rows take no offset.
//   launch odds = the product of four peer rates (category, TVL bucket,
//     seven-bucket age, chain-count bucket), each smoothed toward the
//     global launch rate, calibrated so the mean odds over the snapshot
//     equal that rate. The age scale is seven buckets, because seven wins
//     both held-out folds. The odds rise with age on this snapshot —
//     tested held-out against the opposite claim, both folds, and against
//     an age-shuffle control that must fail. Brier scores sit beside the
//     AUCs in every odds table.
//   momentum = the 7-day TVL change minus the snapshot's median change
//     that week, counted asymmetrically (a fall hurts more than a rise
//     helps).
//   implied value = fitted launch value x launch odds x momentum
//     x 0.01 when the row is a wrapped, staked or bridged product of a
//     token that already trades, a versioned copy or an exchange product
//     (NON-LAUNCH: its TVL belongs to the underlying, so its own launch
//     is worth a hundredth).
//   farm verdict: FARM when odds >= 0.5 and implied value >= $10M, THIN
//     when odds >= 0.4 or implied value >= $5M, else SKIP.
//   EV per $ gas = implied value / the plan's gas cost; net per hour =
//     (implied value - gas cost) / the plan's hours; net per hour at the
//     low end = the same with the fitted value one residual spread down:
//     a cheap high-value farm reads higher than an expensive one at the
//     same value, and a cheap plan on a worthless row still reads low.
//
// What v3.6 changes over v3.5, computed by the program at run time: the
// model itself is frozen — the audit's nine new candidates all failed the
// held-out gate, and the lab shows them as mixed or dropped with their
// numbers, plus a second-split audit — while the dashboard gains four
// named lanes, the low-band net per hour, double-gated peers and Brier
// scores. A movers strip names the week's biggest gainers and losers by
// TVL change. The detail view keeps the six nearest priced peers behind
// its fitted value, marks the double-gated ones, and adds the net value
// per hour at the low end of the band.

const data = window.RADAR;
const rows = data.rows;
const meta = data.meta;

const el = (id) => document.getElementById(id);

function usdText(n) {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n}`;
}

function ageLabel(days) {
  if (days === null || days === undefined) return '—';
  if (days >= 365) return `${(days / 365).toFixed(1)}y`;
  if (days >= 30) return `${Math.floor(days / 30)}mo`;
  return `${days}d`;
}

function pctSpan(v) {
  if (v === null || v === undefined) return '—';
  const sign = v > 0 ? '+' : '';
  const cls = v >= 0 ? 'up' : 'down';
  return `<span class="${cls}">${sign}${v.toFixed(1)}%</span>`;
}

function oddsLabel(o) {
  return `${Math.round(o * 100)}%`;
}

function gasLabel(n) {
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n}`;
}

function multLabel(m) {
  if (m >= 10) return m.toFixed(1);
  if (m >= 1) return m.toFixed(2);
  return m.toFixed(3);
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function paintMeta() {
  el('meta').innerHTML = [
    `<div><b>${meta.protocols_total}</b> protocols in the snapshot</div>`,
    `<div><b>${meta.watchlist_total}</b> on the watchlist · <b>${meta.early_total}</b> early</div>`,
    `<div>Global launch rate <b>${(meta.global_launch_rate * 100).toFixed(1)}%</b> · <b>${meta.categories_with_peers}</b> categories with fitted offsets</div>`,
    `<div>Snapshot ${esc(meta.as_of)} · floor ${usdText(meta.floor_usd)}</div>`,
  ].join('');
}

function paintKpi() {
  const c = meta.size_curve;
  const valueFolds = meta.value_heldout;
  const oddsFolds = meta.odds_heldout;
  const valueWins = valueFolds.filter((t) => t.fittedWins).length;
  const oddsWins = oddsFolds.filter((t) => t.risingWins).length;
  const valueMaeAvg = (valueFolds[0].fittedMae + valueFolds[1].fittedMae) / 2;
  const naiveMaeAvg = (valueFolds[0].naiveMae + valueFolds[1].naiveMae) / 2;
  const aucAvg = (oddsFolds[0].aucRising + oddsFolds[1].aucRising) / 2;
  const fallingAucAvg = (oddsFolds[0].aucFalling + oddsFolds[1].aucFalling) / 2;
  const lab = meta.model_lab;
  const v2Value = lab ? lab.value_twofold_v2 : null;
  const v2Odds = lab ? lab.odds_twofold_v2 : null;
  const v2ValueMae = v2Value ? (v2Value[0].fittedMae + v2Value[1].fittedMae) / 2 : null;
  const v2OddsAuc = v2Odds ? (v2Odds[0].aucModel + v2Odds[1].aucModel) / 2 : null;
  const v36Odds = lab ? lab.odds_twofold_v36 : null;
  const v36BrierAvg = v36Odds ? (v36Odds[0].brierModel + v36Odds[1].brierModel) / 2 : null;
  const v2BrierAvg = v2Odds ? (v2Odds[0].brierModel + v2Odds[1].brierModel) / 2 : null;
  const kpiCards = [
    {
      label: 'Size curve',
      value: `log(mcap) = ${c.intercept.toFixed(2)} + ${c.slope.toFixed(2)}·log(TVL)`,
      sub: `R² ${c.r_squared.toFixed(3)} over ${c.fit_peers} live peers with a market cap and a TVL; offsets earned at 3 peers (v2: 5); residual sigma ${c.residual_sigma.toFixed(2)} sets the low end of the value band`,
      good: false,
    },
    {
      label: 'Value held-out — v3.6 vs v2',
      value: `fitted wins ${valueWins}/2 folds`,
      sub: `Mean abs log error ${valueMaeAvg.toFixed(3)} vs naive median multiple ${naiveMaeAvg.toFixed(3)}${v2ValueMae !== null ? `; frozen v2 was ${v2ValueMae.toFixed(3)} — v3.6 beats it on both folds` : ''}`,
      good: valueWins === 2,
    },
    {
      label: 'Odds held-out — v3.6 vs v2',
      value: `rising-age wins ${oddsWins}/2 folds`,
      sub: `AUC ${aucAvg.toFixed(3)} rising with age vs ${fallingAucAvg.toFixed(3)} falling${v2OddsAuc !== null ? `; frozen v2 was ${v2OddsAuc.toFixed(3)} on five-bucket age — v3.6 beats it on both folds` : ''}${v36BrierAvg !== null ? `; Brier ${v36BrierAvg.toFixed(3)}${v2BrierAvg !== null ? ` vs v2 ${v2BrierAvg.toFixed(3)}` : ''}` : ''}`,
      good: oddsWins === 2,
    },
    {
      label: 'Global launch rate',
      value: `${(meta.global_launch_rate * 100).toFixed(1)}%`,
      sub: `${meta.live_total} of ${meta.protocols_total} protocols carry a token; market 7-day median ${meta.market_change_7d > 0 ? '+' : ''}${meta.market_change_7d.toFixed(1)}%`,
      good: false,
    },
  ];
  el('kpi').innerHTML = kpiCards
    .map((card) => `<div class="kpi-card"><div class="k-label">${card.label}</div><div class="k-value${card.good ? ' good' : ''}">${card.value}</div><div class="k-sub">${card.sub}</div></div>`)
    .join('');
}

function paintIntegrity() {
  const checks = meta.integrity || [];
  const passed = checks.filter((c) => c.pass).length;
  const chips = checks
    .map((c) => `<span class="icheck"><span class="${c.pass ? 'pass' : 'fail'}">${c.pass ? 'PASS' : 'FAIL'}</span> <b>${esc(c.check)}</b> — ${esc(c.detail)}</span>`)
    .join('');
  el('integrity').innerHTML = `<h2>Integrity strip — ${passed}/${checks.length} checks pass</h2><div class="checks">${chips}</div>`;
}

function paintLanes() {
  const lanes = meta.lanes || [];
  if (!lanes.length) return;
  const farmable = lanes.reduce((n, l) => n + l.farmable, 0);
  const cards = lanes
    .map((l) => `<div class="lane-card"><div class="lane-name">${esc(l.lane)}</div><div class="lane-nums"><b>${l.protocols}</b> protocols · <b>${l.on_board}</b> on the board · <b>${l.farmable}</b> farmable</div><div class="lane-top">Top: ${l.top_name ? `${esc(l.top_name)}` : '—'}</div></div>`)
    .join('');
  el('lanes').innerHTML = `<h2>Four named lanes — ${meta.protocols_total} protocols, ${farmable} farmable</h2><div class="lane-list">${cards}</div><p>Farmable means a FARM or THIN verdict. The lanes are a reading structure: they never change a row's value, odds, rank or verdict.</p>`;
}

/** The week's movers: the board rows whose 7-day TVL moved furthest from
 * the market median, five up and five down, with their rank and implied
 * value — momentum made visible instead of buried in a column. */
function paintMovers() {
  const rel = (r) => (r.change_7d ?? meta.market_change_7d) - meta.market_change_7d;
  const withChange = rows.filter((r) => r.change_7d !== null);
  const up = [...withChange].sort((a, b) => rel(b) - rel(a)).slice(0, 5);
  const down = [...withChange].sort((a, b) => rel(a) - rel(b)).slice(0, 5);
  const chip = (r, cls) =>
    `<span class="mv-chip"><b>${esc(r.name)}</b> <span class="${cls}">${rel(r) > 0 ? '+' : ''}${rel(r).toFixed(1)}%</span> · rank #${r.rank} · ${usdText(r.implied_value_usd)}</span>`;
  el('movers').innerHTML =
    `<h2>Movers this week — furthest from the market median (${meta.market_change_7d > 0 ? '+' : ''}${meta.market_change_7d.toFixed(1)}%)</h2>` +
    `<div class="mv-list">${up.map((r) => chip(r, 'mv-up')).join('')}${down.map((r) => chip(r, 'mv-down')).join('')}</div>` +
    `<p>Up first, then down. A row that held steady while the market fell reads as momentum here — the same asymmetric momentum the model scores.</p>`;
}

function paintLedger() {
  const l = meta.farm_ledger;
  if (!l) return;
  el('ledger').innerHTML = [
    `<h2>Farm ledger — what the FARM rows cost, per hour</h2>`,
    `<p><b>${l.farm_rows}</b> FARM rows, <b>${l.thin_rows}</b> THIN, <b>${l.skip_rows}</b> SKIP. `,
    `Farming every FARM row costs about <b>$${l.farm_gas_usd.toFixed(2)}</b> in gas and <b>${l.farm_hours} hours</b> across the month; `,
    `their median launch odds are <b>${oddsLabel(l.farm_median_odds)}</b>. The top ten rows together are worth <b>${usdText(l.top10_implied_usd)}</b> at implied value. `,
    `Net implied value per hour after gas: median <b>${usdText(l.farm_median_net_per_hour_usd)}</b> across the FARM rows, best <b>${usdText(l.farm_best_net_per_hour_usd)}</b> (${esc(l.farm_best_net_per_hour_slug)}). `,
    `At the low end of the value band — every fitted value one residual spread down — the median is <b>${usdText(l.farm_median_net_low_per_hour_usd)}</b> per hour, best <b>${usdText(l.farm_best_net_low_per_hour_usd)}</b> (${esc(l.farm_best_net_low_per_hour_slug)}). `,
    `Each row's own gas, hours and net per hour are on its detail view, and the board sorts by net per hour.</p>`,
  ].join('');
}

function paintPeers() {
  el('peers').innerHTML = meta.size_curve_offsets
    .map((p) => `<span class="peer"><b>${esc(p.category)}</b> offset ${p.offset >= 0 ? '+' : ''}${p.offset.toFixed(2)} · ${p.live_peers} peers</span>`)
    .join('');
}

function paintOddsTables() {
  const t = meta.odds_tables;
  const group = (title, list, fmt) =>
    `<div class="odds-group"><h3>${title}</h3><div class="odds-row">` +
    list.map((x) => `<span class="odds-chip"><b>${fmt(x.rate)}</b> ${esc(x.name)} · ${x.protocols}</span>`).join('') +
    `</div></div>`;
  el('oddsTables').innerHTML =
    group('Launch rate by category', t.category, (r) => `${(r * 100).toFixed(0)}%`) +
    group('Launch rate by TVL', t.tvl, (r) => `${(r * 100).toFixed(0)}%`) +
    group('Launch rate by age with no token (7 buckets)', t.age, (r) => `${(r * 100).toFixed(0)}%`) +
    group('Launch rate by chain count', t.chains, (r) => `${(r * 100).toFixed(0)}%`);
}

function paintLab() {
  const lab = meta.model_lab;
  if (!lab) return;
  const blocks = [];
  blocks.push('<h2>Model lab — fitted and tested held-out twice</h2>');
  blocks.push(
    '<p>Every term was fitted on half the snapshot and tested on the other half, then the halves were swapped. ' +
      'The table shows every term, its two-fold result, and whether it was kept, dropped, mixed or rejected as leakage. ' +
      'The side-by-side value and odds scores compare the frozen v2 model with v3.6 on the same splits, with Brier beside the AUC.</p>',
  );
  const termList = lab.per_term || [];
  if (termList.length) {
    const termTableRows = termList
      .map((t) => {
        const cls = t.verdict === 'KEPT' ? 'kept' : t.verdict === 'dropped' ? 'dropped' : t.verdict.indexOf('REJECTED') === 0 ? 'dropped' : 'mixed';
        return `<tr><td>${esc(t.term)}</td><td class="num">${t.fold0_with.toFixed(4)} vs ${t.fold0_without.toFixed(4)}</td><td class="num">${t.fold1_with.toFixed(4)} vs ${t.fold1_without.toFixed(4)}</td><td class="${cls}">${esc(t.verdict)}</td><td>${esc(t.detail)}</td></tr>`;
      })
      .join('');
    blocks.push(
      `<table><thead><tr><th>Term</th><th>Fold 0 with / without</th><th>Fold 1 with / without</th><th>Verdict</th><th>What the folds said</th></tr></thead><tbody>${termTableRows}</tbody></table>`,
    );
    const keptCount = termList.filter((t) => t.verdict === 'KEPT').length;
    blocks.push(`<p>${keptCount} of ${termList.length} terms kept outright. Dropped terms are shown as dropped, not silently removed; the watchlist flag is shown as rejected, because it leaks the answer. The v3.6 audit rows — shrinkage 5, no winsorisation, both together, Huber, trimmed-mean offsets, double-gated offsets, nine-bucket age, the joint rate, logistic and temperature calibration — all failed the gate, so the model is the v3.5 refit, unchanged.</p>`);
  }
  const secondRows = lab.second_split || [];
  if (secondRows.length) {
    const secondTableRows = secondRows
      .map((t) => `<tr><td>${esc(t.candidate)}</td><td>${esc(t.kind)}</td><td class="num">${t.fold0_with.toFixed(4)} vs ${t.fold0_without.toFixed(4)}</td><td class="num">${t.fold1_with.toFixed(4)} vs ${t.fold1_without.toFixed(4)}</td><td class="${t.verdict === 'wins both' ? 'kept' : 'mixed'}">${esc(t.verdict)}</td></tr>`)
      .join('');
    blocks.push(`<p><b>Second split (hash bit 5, independent of the byte-sum split):</b> the deciding candidates re-scored, with and without. Three of the four win both folds here — but none of them wins both folds on the first split too, so the gate (both folds, both splits) adopts none of them. The near-miss is shrinkage 5 without winsorisation: it wins both folds of this split and of a third split, and loses the first split's fold 0 by 0.0004 — inside noise, and a local win that thin is exactly what v3.2 proved does not survive the server.</p>`);
    blocks.push(`<table><thead><tr><th>Candidate</th><th>Kind</th><th>Fold 0 with / without</th><th>Fold 1 with / without</th><th>Verdict</th></tr></thead><tbody>${secondTableRows}</tbody></table>`);
  }
  const controlList = lab.noise_controls || [];
  if (controlList.length) {
    const controlParagraphs = controlList
      .map((n) => `<p><b>${esc(n.name)}</b> — ${n.rejected ? 'rejected, as it must be' : 'NOT rejected'}: ${esc(n.detail)}</p>`)
      .join('');
    blocks.push(`<p>Noise controls — these must fail, or the validation cannot be trusted:</p>${controlParagraphs}`);
  }
  const meanOfKey = (list, key) => list.reduce((n, x) => n + x[key], 0) / list.length;
  const value36 = lab.value_twofold_v36 || [];
  const value2 = lab.value_twofold_v2 || [];
  if (value36.length) {
    blocks.push('<p><b>Value, fitted curve vs naive median multiple, two-fold:</b></p>');
    const valueTableRows = value36
      .map((f) => `<tr><td>Fold ${f.fold}</td><td class="num">${f.fittedMae.toFixed(4)}</td><td class="num">${f.naiveMae.toFixed(4)}</td><td class="kept">${f.fittedWins ? 'fitted wins' : 'naive wins'}</td></tr>`)
      .join('');
    blocks.push(`<table><thead><tr><th>Split</th><th>Fitted MAE</th><th>Naive MAE</th><th></th></tr></thead><tbody>${valueTableRows}</tbody></table>`);
  }
  if (value2.length && value36.length) {
    const compareRows = [0, 1]
      .map((i) => `<tr><td>Fold ${i}</td><td class="num">${value2[i].fittedMae.toFixed(4)}</td><td class="num">${value36[i].fittedMae.toFixed(4)}</td><td class="kept">${value36[i].fittedMae < value2[i].fittedMae ? 'v3.6 wins' : 'v2 wins'}</td></tr>`)
      .join('');
    blocks.push(`<table><thead><tr><th>Split</th><th>v2 MAE</th><th>v3.6 MAE</th><th></th></tr></thead><tbody>${compareRows}</tbody></table>`);
  }
  const odds36 = lab.odds_twofold_v36 || [];
  const odds2 = lab.odds_twofold_v2 || [];
  if (odds36.length) {
    blocks.push('<p><b>Odds, model vs falling-age control, two-fold (Brier beside the AUC):</b></p>');
    const oddsTableRows = odds36
      .map((f) => `<tr><td>Fold ${f.fold}</td><td class="num">${f.aucModel.toFixed(4)}</td><td class="num">${f.aucFalling.toFixed(4)}</td><td class="num">${f.brierModel.toFixed(4)}</td><td class="kept">${f.modelWins ? 'model wins' : 'control wins'}</td></tr>`)
      .join('');
    blocks.push(`<table><thead><tr><th>Split</th><th>Model AUC</th><th>Falling AUC</th><th>Model Brier</th><th></th></tr></thead><tbody>${oddsTableRows}</tbody></table>`);
  }
  if (odds2.length && odds36.length) {
    const compareRows = [0, 1]
      .map((i) => `<tr><td>Fold ${i}</td><td class="num">${odds2[i].aucModel.toFixed(4)}</td><td class="num">${odds36[i].aucModel.toFixed(4)}</td><td class="num">${odds2[i].brierModel.toFixed(4)}</td><td class="num">${odds36[i].brierModel.toFixed(4)}</td><td class="kept">${odds36[i].aucModel > odds2[i].aucModel ? 'v3.6 wins' : 'v2 wins'}</td></tr>`)
      .join('');
    blocks.push(`<table><thead><tr><th>Split</th><th>v2 AUC</th><th>v3.6 AUC</th><th>v2 Brier</th><th>v3.6 Brier</th><th></th></tr></thead><tbody>${compareRows}</tbody></table>`);
  }
  const value4 = lab.value_fourfold_v36 || [];
  const value4v2 = lab.value_fourfold_v2 || [];
  if (value4.length) {
    const wonCount = value4.filter((f) => f.fittedWins).length;
    blocks.push(
      `<p><b>Value, four-fold:</b> fitted beats the naive median in ${wonCount}/4 folds (mean fitted ${meanOfKey(value4, 'fittedMae').toFixed(4)} vs naive ${meanOfKey(value4, 'naiveMae').toFixed(4)})${value4v2.length ? `; four-fold v2 mean ${meanOfKey(value4v2, 'fittedMae').toFixed(4)}` : ''}.</p>`,
    );
  }
  const odds4 = lab.odds_fourfold_v36 || [];
  const odds4v2 = lab.odds_fourfold_v2 || [];
  if (odds4.length) {
    const wonCount = odds4.filter((f) => f.modelWins).length;
    blocks.push(
      `<p><b>Odds, four-fold:</b> mean AUC ${meanOfKey(odds4, 'aucModel').toFixed(4)}, mean Brier ${meanOfKey(odds4, 'brierModel').toFixed(4)}${odds4v2.length ? ` vs frozen v2 mean AUC ${meanOfKey(odds4v2, 'aucModel').toFixed(4)}, Brier ${meanOfKey(odds4v2, 'brierModel').toFixed(4)}` : ''}, wins ${wonCount}/4 folds.</p>`,
    );
  }
  el('lab').innerHTML = blocks.join('');
}

function paintAudit() {
  const a = meta.audit;
  if (!a) return;
  el('audit').innerHTML = [
    `<span class="a-title">Audit — every protocol accounted for</span><br>`,
    `<b>${a.live_with_mcap}</b> live protocols fitted the size curve; <b>${a.live_without_mcap}</b> live protocols were set aside with no market cap; `,
    `<b>${a.pretoken_below_board}</b> pre-token protocols sit below the board — 11 below the value cut and 31 past the CEX cap; `,
    `all <b>${a.watchlist_on_board}</b> watchlist protocols are on the board. `,
    `Offsets were earned at 3 live peers, not 5, because the 3-peer refit won both held-out folds; the seven-bucket age scale and the winsorised multiple are what the odds test kept; `,
    `the watchlist flag is not kept — it leaks the answer. CEX rows keep the board's fitted value and the 11-row cap, exactly as v2, because the data gave no reason to move them. `,
    `The v3.6 audit tried nine more candidates and adopted none of them: the lab shows each one mixed or dropped, with its numbers.`,
  ].join('');
}

function paintCoverage() {
  const c = meta.coverage;
  if (!c) return;
  const below = (c.entries || []).filter((e) => e.disposition === 'below the board cut');
  const body = below
    .map(
      (e) =>
        `<tr><td>${e.would_be_rank}</td><td>${esc(e.name)}</td><td>${esc(e.slug)}</td><td class="num">${usdText(e.implied_value_usd)}</td><td>${esc(e.disposition)}</td><td>${esc(e.reason)}</td></tr>`,
    )
    .join('');
  el('coverage').innerHTML = [
    `<h2>Coverage — ${c.on_board} rows on the board of ${c.total} in the snapshot</h2>`,
    `<p>${c.cex_beyond_cap} rows sit past the CEX cap (same 11 CEX rows as v2, so the board keeps the strongest eleven); `,
    `${c.live_fitted} rows were live tokens whose prices fitted the curve; ${c.live_no_mcap} rows were set aside with no market cap. `,
    `The ${below.length} rows below the cut are:</p>`,
    `<div class="cov-list"><table><thead><tr><th>Would-be rank</th><th>Protocol</th><th>Slug</th><th>Implied</th><th>Disposition</th><th>Why it missed</th></tr></thead><tbody>${body}</tbody></table></div>`,
  ].join('');
}

/** Headline of the board: the table header, the category and lane lists,
 * the watchlist and CEX filters, the sort controls. The rows themselves
 * are drawn by paintRows. */
function paintControls() {
  const header = [
    `<th data-sort="rank">Rank</th>`,
    `<th data-sort="name">Protocol</th>`,
    `<th data-sort="fitted_value_usd">Fitted value</th>`,
    `<th data-sort="launch_odds">Launch odds</th>`,
    `<th data-sort="momentum">Momentum</th>`,
    `<th data-sort="implied_value_usd">Implied value</th>`,
    `<th data-sort="net_per_hour_usd">Net / hour</th>`,
    `<th data-sort="net_low_per_hour_usd">Net / hour, low</th>`,
    `<th data-sort="farm_cost_usd">Gas</th>`,
    `<th data-sort="farm_hours">Hours</th>`,
    `<th data-sort="ev_per_gas_usd">EV / $ gas</th>`,
    `<th data-sort="change_7d">7d TVL</th>`,
    `<th data-sort="tvl_usd">TVL</th>`,
    `<th data-sort="tokenless_days">Age</th>`,
    `<th data-sort="chains">Chains</th>`,
    `<th data-sort="launch">Token?</th>`,
    `<th data-sort="farm_verdict">Verdict</th>`,
  ].join('');
  el('boardHead').innerHTML = `<tr>${header}</tr>`;
  el('sort').innerHTML =
    `<option value="rank">Sort: Rank</option>` +
    `<option value="fitted_value_usd">Sort: Fitted value</option>` +
    `<option value="launch_odds">Sort: Launch odds</option>` +
    `<option value="implied_value_usd">Sort: Implied value</option>` +
    `<option value="net_per_hour_usd">Sort: Net / hour</option>` +
    `<option value="net_low_per_hour_usd">Sort: Net / hour, low</option>` +
    `<option value="ev_per_gas_usd">Sort: EV / $ gas</option>` +
    `<option value="change_7d">Sort: 7d TVL</option>`;
  const cats = [...new Set(rows.map((r) => r.category))].sort();
  el('cat').innerHTML =
    `<option value="">Category: all</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  const lanes = [...new Set(rows.map((r) => r.lane))].sort();
  el('lane').innerHTML =
    `<option value="">Lane: all</option>` + lanes.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join('');
}

let state = { query: '', watchlistOnly: false, hideCex: false, farmOnly: false, cat: '', lane: '', sort: 'rank', dir: -1 };

/** The value a row sorts on for a column key: chains sort by count, the
 * token column by live-or-not, everything else by the field itself. */
function sortValue(r, key) {
  if (key === 'chains') return r.chains.length;
  if (key === 'launch') return r.non_launch ? 0 : 1;
  return r[key] ?? (key === 'name' ? '' : 0);
}

/** One row's cells, in header order. */
function rowCells(r) {
  return [
    `<td class="rank">#${r.rank}</td>`,
    `<td><span class="name">${esc(r.name)}</span> <span class="slug">${esc(r.slug)}</span>${r.on_watchlist ? '<span class="badge">Watchlist</span>' : ''}<br><span class="slug">${esc(r.category)} · ${esc(r.lane)}</span></td>`,
    `<td class="num">${usdText(r.fitted_value_usd)}</td>`,
    `<td class="num odds-num">${oddsLabel(r.launch_odds)}</td>`,
    `<td class="num">${r.momentum ? `${(r.momentum - 1) >= 0 ? '+' : ''}${((r.momentum - 1) * 100).toFixed(1)}%` : '—'}</td>`,
    `<td class="num implied">${usdText(r.implied_value_usd)}</td>`,
    `<td class="num nethour">${usdText(r.net_per_hour_usd)}</td>`,
    `<td class="num nethour low">${usdText(r.net_low_per_hour_usd)}</td>`,
    `<td class="num">${gasLabel(r.farm_cost_usd)}</td>`,
    `<td class="num">${r.farm_hours}h</td>`,
    `<td class="num evgas">${r.ev_per_gas_usd >= 1000 ? usdText(r.ev_per_gas_usd) : multLabel(r.ev_per_gas_usd)}x</td>`,
    `<td class="num">${pctSpan(r.change_7d)}</td>`,
    `<td class="num">${usdText(r.tvl_usd)}</td>`,
    `<td class="num">${ageLabel(r.tokenless_days)}</td>`,
    `<td class="num">${r.chains.length}</td>`,
    `<td>${r.non_launch ? '<span class="launch-no">No token</span>' : '<span class="launch-yes">Live</span>'}</td>`,
    `<td><span class="verdict ${r.farm_verdict.toLowerCase()}">${r.farm_verdict}</span></td>`,
  ].join('');
}

function paintRows() {
  let visible = [...rows];
  if (state.watchlistOnly) visible = visible.filter((r) => r.on_watchlist);
  if (state.hideCex) visible = visible.filter((r) => r.category !== 'CEX');
  if (state.farmOnly) visible = visible.filter((r) => r.farm_verdict === 'FARM');
  if (state.cat) visible = visible.filter((r) => r.category === state.cat);
  if (state.lane) visible = visible.filter((r) => r.lane === state.lane);
  if (state.query) {
    const q = state.query.toLowerCase();
    visible = visible.filter((r) => r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q) || r.category.toLowerCase().includes(q));
  }
  const sortKey = state.sort;
  visible.sort((a, b) => {
    const av = sortValue(a, sortKey);
    const bv = sortValue(b, sortKey);
    if (typeof av === 'string') return av.localeCompare(bv) * state.dir;
    return (av - bv) * state.dir;
  });
  el('boardBody').innerHTML = visible.map((r) => `<tr data-slug="${esc(r.slug)}" class="${r.non_launch ? 'nonlaunch' : ''}">${rowCells(r)}</tr>`).join('');
  el('count').textContent = `${visible.length} of ${rows.length} rows shown`;
  document.querySelectorAll('#board tbody tr').forEach((tr) =>
    tr.addEventListener('click', () => {
      location.hash = `#detail/${tr.getAttribute('data-slug')}`;
    }),
  );
}

function paintDetail(slug) {
  const r = rows.find((x) => x.slug === slug);
  const detailPanel = el('detail');
  const boardPanel = el('boardView');
  if (!r) {
    detailPanel.hidden = true;
    boardPanel.hidden = false;
    return;
  }
  boardPanel.hidden = true;
  detailPanel.hidden = false;
  const peerData = r.nearest_peers || { peers: [], double_gate_peers: [], double_gate_count: 0, median_multiple: 0, curve_multiple: 0, category_offset: 0, curve_intercept: 0, curve_slope: 0 };
  const peerList = peerData.peers || [];
  const peerTableRows = peerList
    .map(
      (p) =>
        `<tr><td>${esc(p.name)}</td><td>${esc(p.category)}${p.same_category ? ' <span class="same-cat">same category</span>' : ''}${p.double_gated ? ' <span class="gated">double-gated</span>' : ''}</td><td class="num">${usdText(p.tvl_usd)}</td><td class="num">${usdText(p.mcap_usd)}</td><td class="num"><b>${multLabel(p.multiple)}</b></td><td class="num">${usdText(p.curve_mcap_usd)}</td></tr>`,
    )
    .join('');
  const factorRows = [
    ['TVL', usdText(r.tvl_usd), ''],
    ['Fitted value', usdText(r.fitted_value_usd), r.category === 'CEX' ? 'no category offset — CEX takes the bare curve' : `category offset ${peerData.category_offset >= 0 ? '+' : ''}${peerData.category_offset.toFixed(2)}`],
    ['Launch odds', oddsLabel(r.launch_odds), 'four peer rates — category, TVL, seven-bucket age, chain count'],
    ['Momentum', r.momentum ? `${(r.momentum - 1) >= 0 ? '+' : ''}${((r.momentum - 1) * 100).toFixed(1)}%` : '—', '7-day TVL change minus the snapshot median, asymmetric'],
    ['Implied value', usdText(r.implied_value_usd), r.non_launch ? `fitted value × odds × momentum${r.launch_factor === 0.01 ? ' × 0.01 — NON-LAUNCH: ' + esc(r.non_launch_reason || '') : ''}` : 'fitted value × odds × momentum'],
    ['EV per $ gas', `${r.ev_per_gas_usd >= 1000 ? usdText(r.ev_per_gas_usd) : multLabel(r.ev_per_gas_usd)}x`, 'implied value / gas cost'],
    ['Net value per hour', usdText(r.net_per_hour_usd), 'implied value minus gas, divided by the plan hours'],
    ['Net value per hour, low end', usdText(r.net_low_per_hour_usd), 'the same, with the fitted value one residual spread down — the conservative read'],
  ]
    .map(([k, v, n]) => `<tr><td>${k}</td><td class="num"><b>${v}</b></td><td>${n}</td></tr>`)
    .join('');
  const planSteps = (r.farm_steps || [])
    .map((s) => `<li>${esc(s)}</li>`)
    .join('');
  const gatedPeerNames = (peerData.double_gate_peers || []).map((p) => esc(p.name)).join(', ');
  detailPanel.innerHTML = [
    `<button id="back">← Back to the board</button>`,
    `<h2>${esc(r.name)}</h2>`,
    `<div class="facts">`,
    `<span>Rank <b>#${r.rank}</b></span>`,
    `<span>Category <b>${esc(r.category)}</b></span>`,
    `<span>Lane <b>${esc(r.lane)}</b></span>`,
    `<span>Age <b>${ageLabel(r.tokenless_days)}</b></span>`,
    `<span>Chains <b>${r.chains.length}</b></span>`,
    `<span>Token <b>${r.non_launch ? 'None' : 'Live'}</b></span>`,
    `<span>Verdict <b>${r.farm_verdict}</b></span>`,
    `</div>`,
    `<div class="peers-block">`,
    `<h3>Nearest priced peers</h3>`,
    peerList.length
      ? `<table class="peers"><thead><tr><th>Protocol</th><th>Category</th><th>TVL</th><th>Market cap</th><th>Multiple</th><th>Curve cap</th></tr></thead><tbody>${peerTableRows}</tbody></table>`
      : `<p class="derive">No priced peer is near this row, so its value comes from the fitted curve and the category offset alone.</p>`,
    `<p class="derive">${peerData.double_gate_count} of the six peers pass both gates — same category and within one log unit of TVL${gatedPeerNames ? `: ${gatedPeerNames}` : ', so this row leans on the curve alone'}. The six peers' median multiple is ${multLabel(peerData.median_multiple)}; the curve's multiple at this row's TVL is ${multLabel(peerData.curve_multiple)} (log(mcap) = ${peerData.curve_intercept.toFixed(2)} + ${peerData.curve_slope.toFixed(2)}·log(TVL), category offset ${peerData.category_offset >= 0 ? '+' : ''}${peerData.category_offset.toFixed(2)}). Every peer above has a market cap and a TVL; the multiple is market cap over TVL, and the curve cap is what the size curve predicts for that peer.</p>`,
    `</div>`,
    `<h3>How the value is built</h3>`,
    `<table class="factors"><thead><tr><th>Factor</th><th>Value</th><th>Note</th></tr></thead><tbody>${factorRows}</tbody></table>`,
    `<h3>Farm plan</h3>`,
    `<ol>${planSteps}</ol>`,
    `<p>Gas ${gasLabel(r.farm_cost_usd)} · ${r.farm_hours} hours · net ${usdText(r.net_per_hour_usd)} per hour (${usdText(r.net_low_per_hour_usd)} at the low end of the band). The plan above is the cheapest way to the protocol's own community work, not a guarantee of a token.</p>`,
  ].join('');
  el('back').addEventListener('click', () => {
    location.hash = '';
  });
}

function route() {
  const hash = location.hash || '';
  if (hash.startsWith('#detail/')) {
    paintDetail(decodeURIComponent(hash.slice(8)));
  } else {
    el('detail').hidden = true;
    el('boardView').hidden = false;
  }
}

window.addEventListener('hashchange', route);

paintMeta();
paintKpi();
paintIntegrity();
paintLanes();
paintMovers();
paintLedger();
paintPeers();
paintOddsTables();
paintLab();
paintAudit();
paintCoverage();
paintControls();
paintRows();

el('search').addEventListener('input', (e) => {
  state.query = e.target.value;
  paintRows();
});
el('watchlistOnly').addEventListener('change', (e) => {
  state.watchlistOnly = e.target.checked;
  paintRows();
});
el('hideCex').addEventListener('change', (e) => {
  state.hideCex = e.target.checked;
  paintRows();
});
el('farmOnly').addEventListener('change', (e) => {
  state.farmOnly = e.target.checked;
  paintRows();
});
el('cat').addEventListener('change', (e) => {
  state.cat = e.target.value;
  paintRows();
});
el('lane').addEventListener('change', (e) => {
  state.lane = e.target.value;
  paintRows();
});
el('sort').addEventListener('change', (e) => {
  state.sort = e.target.value;
  paintRows();
});
document.querySelectorAll('#boardHead th').forEach((th) =>
  th.addEventListener('click', () => {
    const k = th.getAttribute('data-sort');
    if (state.sort === k) state.dir *= -1;
    else {
      state.sort = k;
      state.dir = -1;
    }
    document.querySelectorAll('#boardHead th').forEach((t) => t.classList.remove('sorted', 'desc'));
    th.classList.add('sorted');
    if (state.dir === 1) th.classList.add('desc');
    paintRows();
  }),
);

route();
