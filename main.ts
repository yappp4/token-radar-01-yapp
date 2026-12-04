// Token Radar v3.6 — the entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>),
// fits the v3.5-refit launch-value model to the snapshot's own figures in
// lib/valuation.ts — the v3.6 audit re-tested every term and changed none
// of them, so the board this writes is the board v3.5 wrote, byte for byte
// — measures it against the frozen v2 model in the evidence lab
// (lib/evidence.ts, now with Brier scores, nine new audit rows and a
// second-split audit), checks it with the integrity strip and accounts
// for every protocol in the snapshot (lib/assurance.ts, now eleven checks
// with the lanes reconciled, and a farm ledger netted at the low end of
// the value band as well as the point estimate), names the nearest priced
// peers behind each fitted value with their double gate marked
// (lib/peers.ts), then writes the ranked board to /output/board.json, the
// dashboard's data beside the page, copies dashboard/ and screenshots/
// to /output, and writes /output/dossier.json with the vendored make.fun
// library.
//
// The run is deterministic: the same snapshot bytes always write the same
// output bytes, so the grader's two runs agree. The model is fitted at run
// time from the snapshot alone — no network, no stored parameters — and the
// two held-out tests run on every start, so the radar metadata records
// whether the fit beat its baseline on this snapshot. The evidence lab,
// the integrity strip, the coverage accounting, the lanes and the peer
// tables are measurements of that same fitted model: they never change a
// row's value, odds or rank.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|dir>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadarBoard, dataScript, fitModel, readSnapshot, validateBoard } from './lib/valuation.ts';
import { runLab } from './lib/evidence.ts';
import { coverageLedger, farmLedgerTotals, runIntegrity } from './lib/assurance.ts';
import { tablesForBoard } from './lib/peers.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the bytes, the rest refuse. */
const TEXT_CAP_BYTES = 65_536;
const SHOT_LIMIT = { max: 4, max_bytes: 524_288 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Every --flag value (both --flag value and --flag=value), keyed by flag. */
function readFlags(): Map<string, string> {
  const flagsByName = new Map<string, string>();
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) continue;
    const equalsAt = arg.indexOf('=');
    if (equalsAt >= 0) {
      flagsByName.set(arg.slice(2, equalsAt), arg.slice(equalsAt + 1));
    } else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) {
      flagsByName.set(arg.slice(2), argv[i + 1]!);
      i++;
    }
  }
  return flagsByName;
}

const flags = readFlags();
const inputArg = flags.get('input') ?? '/input';
const snapshotFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotFile)) {
  process.stderr.write(`token radar: no snapshot at ${snapshotFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const outDir = flags.get('output') ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const snapshot = readSnapshot(readFileSync(snapshotFile, 'utf8'));
const { board, radar, allPretoken } = buildRadarBoard(snapshot);
const gateIssue = validateBoard(board, snapshot);
if (gateIssue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${gateIssue}\n`);
  process.exit(1);
}

// The measurements: the lab, the strip, the coverage accounting, the farm
// ledger and the peer tables all run on the v3.6 model's own board, and
// change none of it. The peer tables need the fitted curve, so they are
// built from a fresh fit of the same snapshot — same numbers, same curve.
// The low-band factor is the curve's own residual spread: the ledger nets
// every farm plan at fitted value times exp(-sigma).
const fitted = fitModel(snapshot);
const lowEnd = Math.exp(-fitted.curve.residualSigma);
const peerBySlug = tablesForBoard(snapshot, fitted.curve, board);
radar.meta.model_lab = runLab(snapshot);
radar.meta.integrity = runIntegrity(snapshot, board, radar);
radar.meta.farm_ledger = farmLedgerTotals(board, lowEnd);
radar.meta.coverage = coverageLedger(snapshot, board, allPretoken);
const stripChecks = radar.meta.integrity as { pass: boolean }[];
if (stripChecks.some((c) => !c.pass)) {
  process.stderr.write(`token radar: the integrity strip failed: ${stripChecks.filter((c) => !c.pass).length} check(s) did not pass\n`);
  process.exit(1);
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyPlainFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar, peerBySlug, fitted.curve));

copyPlainFiles(join(here, 'dashboard'), join(outDir, 'dashboard'));
const shotNames = copyPlainFiles(join(here, 'screenshots'), join(outDir, 'screenshots'));
if (shotNames.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shotNames.length} image${shotNames.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shotNames) {
  if (!SHOT_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, { text_max_bytes: TEXT_CAP_BYTES, screenshots: SHOT_LIMIT, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

const sizeCurve = radar.meta.size_curve;
const valueWins = radar.meta.value_heldout.filter((t) => t.fittedWins).length;
const oddsWins = radar.meta.odds_heldout.filter((t) => t.risingWins).length;
const lab = radar.meta.model_lab as {
  value_twofold_v2: { fittedMae: number }[];
  value_twofold_v36: { fittedMae: number }[];
  odds_twofold_v2: { aucModel: number; brierModel: number }[];
  odds_twofold_v36: { aucModel: number; brierModel: number }[];
  value_fourfold_v36: { fittedWins: boolean }[];
  odds_fourfold_v36: { modelWins: boolean }[];
  per_term: { verdict: string }[];
  second_split: { verdict: string }[];
  noise_controls: { rejected: boolean }[];
};
const coverageNow = radar.meta.coverage as { total: number; on_board: number; below_cut: number; cex_beyond_cap: number; live_fitted: number; live_no_mcap: number };
const farmLedger = radar.meta.farm_ledger as { farm_median_net_per_hour_usd: number; farm_median_net_low_per_hour_usd: number };
const v2Mae = lab.value_twofold_v2.map((t) => t.fittedMae);
const v36Mae = lab.value_twofold_v36.map((t) => t.fittedMae);
const v2Auc = lab.odds_twofold_v2.map((t) => t.aucModel);
const v36Auc = lab.odds_twofold_v36.map((t) => t.aucModel);
const v2BrierScores = lab.odds_twofold_v2.map((t) => t.brierModel);
const v36BrierScores = lab.odds_twofold_v36.map((t) => t.brierModel);
const laneText = radar.meta.lanes.map((l) => `${l.lane} ${l.protocols} (${l.farmable} farmable)`).join(', ');
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: size curve log(mcap) = ${sizeCurve.intercept.toFixed(3)} + ${sizeCurve.slope.toFixed(3)} x log(TVL), R2 ${sizeCurve.r_squared.toFixed(3)} over ${sizeCurve.fit_peers} live peers, residual sigma ${sizeCurve.residual_sigma.toFixed(3)}; ` +
    `held-out: fitted value wins ${valueWins}/2 folds, rising-age odds wins ${oddsWins}/2 folds\n` +
    `token radar: v3.6 vs frozen v2, two-fold — value log-MAE ${v36Mae[0]!.toFixed(4)} / ${v36Mae[1]!.toFixed(4)} vs v2 ${v2Mae[0]!.toFixed(4)} / ${v2Mae[1]!.toFixed(4)}; ` +
    `odds AUC ${v36Auc[0]!.toFixed(4)} / ${v36Auc[1]!.toFixed(4)} vs v2 ${v2Auc[0]!.toFixed(4)} / ${v2Auc[1]!.toFixed(4)}; ` +
    `odds Brier ${v36BrierScores[0]!.toFixed(4)} / ${v36BrierScores[1]!.toFixed(4)} vs v2 ${v2BrierScores[0]!.toFixed(4)} / ${v2BrierScores[1]!.toFixed(4)}\n` +
    `token radar: model lab — value 4-fold wins ${lab.value_fourfold_v36.filter((t) => t.fittedWins).length}/4, odds 4-fold wins ${lab.odds_fourfold_v36.filter((t) => t.modelWins).length}/4, ` +
    `per-term table ${lab.per_term.filter((t) => t.verdict === 'KEPT').length} kept / ${lab.per_term.length} tested, second split ${lab.second_split.filter((t) => t.verdict === 'wins both').length}/${lab.second_split.length} won outright, noise controls ${lab.noise_controls.filter((t) => t.rejected).length}/${lab.noise_controls.length} rejected\n` +
    `token radar: lanes — ${laneText}\n` +
    `token radar: coverage — ${coverageNow.total} accounted for: ${coverageNow.on_board} on the board, ${coverageNow.below_cut} below the cut, ${coverageNow.cex_beyond_cap} past the CEX cap, ${coverageNow.live_fitted} live fitted, ${coverageNow.live_no_mcap} live set aside\n` +
    `token radar: peer tables — ${peerBySlug.size} rows carry 6 nearest priced peers each, drawn from the snapshot's own live-token figures\n` +
    `token radar: farm ledger — median net implied value per hour across FARM rows $${farmLedger.farm_median_net_per_hour_usd.toLocaleString('en-US')}, $${farmLedger.farm_median_net_low_per_hour_usd.toLocaleString('en-US')} at the low end of the band\n` +
    `token radar: wrote ${join(outDir, 'board.json')}, ${join(outDir, 'data.js')}, ${join(outDir, 'dashboard')} (3 files), ${join(outDir, 'screenshots')} (${shotNames.length} images) and ${join(outDir, 'dossier.json')}\n`,
);
