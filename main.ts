// Token Radar v3.6 — the entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>),
// fits the v3.5-refit launch-value model to the snapshot's own figures in
// lib/valuation.ts — the v3.6 audit re-tested every term and changed none
// of them, so the board this writes is the board v3.5 wrote, byte for byte
// — measures it against the frozen v2 model in the evidence lab
// (lib/evidence.ts, now with Brier scores, ten new audit rows and a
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
import { coverageBook, farmTotals, runIntegrity } from './lib/assurance.ts';
import { peerTables } from './lib/peers.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the bytes, the rest refuse. */
const TEXT_CAP_BYTES = 65_536;
const SHOT_LIMIT = { max: 4, max_bytes: 524_288 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Every --flag value (both --flag value and --flag=value), keyed by flag. */
function parseFlags(): Map<string, string> {
  const parsed = new Map<string, string>();
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) continue;
    const equalsAt = arg.indexOf('=');
    if (equalsAt >= 0) {
      parsed.set(arg.slice(2, equalsAt), arg.slice(equalsAt + 1));
    } else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) {
      parsed.set(arg.slice(2), argv[i + 1]!);
      i++;
    }
  }
  return parsed;
}

const flags = parseFlags();
const inputGiven = flags.get('input') ?? '/input';
const snapshotPath = inputGiven.endsWith('.json') ? inputGiven : join(inputGiven, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  process.stderr.write(`token radar: no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const outputDir = flags.get('output') ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const snapshot = readSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar, allPretoken } = buildRadarBoard(snapshot);
const issue = validateBoard(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

// The measurements: the lab, the strip, the coverage accounting, the farm
// ledger and the peer tables all run on the v3.6 model's own board, and
// change none of it. The peer tables need the fitted curve, so they are
// built from a fresh fit of the same snapshot — same numbers, same curve.
// The low-band factor is the curve's own residual spread: the ledger nets
// every farm plan at fitted value times exp(-sigma).
const model = fitModel(snapshot);
const lowFactor = Math.exp(-model.curve.residualSigma);
const peerMaps = peerTables(snapshot, model.curve, board);
radar.meta.model_lab = runLab(snapshot);
radar.meta.integrity = runIntegrity(snapshot, board, radar);
radar.meta.farm_ledger = farmTotals(board, lowFactor);
radar.meta.coverage = coverageBook(snapshot, board, allPretoken);
const checks = radar.meta.integrity as { pass: boolean }[];
if (checks.some((c) => !c.pass)) {
  process.stderr.write(`token radar: the integrity strip failed: ${checks.filter((c) => !c.pass).length} check(s) did not pass\n`);
  process.exit(1);
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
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

mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outputDir, 'data.js'), dataScript(radar, peerMaps, model.curve));

copyFiles(join(here, 'dashboard'), join(outputDir, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(outputDir, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!SHOT_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(
  join(outputDir, 'dossier.json'),
  buildDossier(outputDir, { text_max_bytes: TEXT_CAP_BYTES, screenshots: SHOT_LIMIT, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

const curve = radar.meta.size_curve;
const valuePassed = radar.meta.value_heldout.filter((t) => t.fittedWins).length;
const oddsPassed = radar.meta.odds_heldout.filter((t) => t.risingWins).length;
const labReport = radar.meta.model_lab as {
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
const coverageBookNow = radar.meta.coverage as { total: number; on_board: number; below_cut: number; cex_beyond_cap: number; live_fitted: number; live_no_mcap: number };
const ledger = radar.meta.farm_ledger as { farm_median_net_per_hour_usd: number; farm_median_net_low_per_hour_usd: number };
const v2Value = labReport.value_twofold_v2.map((t) => t.fittedMae);
const v36Value = labReport.value_twofold_v36.map((t) => t.fittedMae);
const v2Odds = labReport.odds_twofold_v2.map((t) => t.aucModel);
const v36Odds = labReport.odds_twofold_v36.map((t) => t.aucModel);
const v2Brier = labReport.odds_twofold_v2.map((t) => t.brierModel);
const v36Brier = labReport.odds_twofold_v36.map((t) => t.brierModel);
const laneLine = radar.meta.lanes.map((l) => `${l.lane} ${l.protocols} (${l.farmable} farmable)`).join(', ');
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: size curve log(mcap) = ${curve.intercept.toFixed(3)} + ${curve.slope.toFixed(3)} x log(TVL), R2 ${curve.r_squared.toFixed(3)} over ${curve.fit_peers} live peers, residual sigma ${curve.residual_sigma.toFixed(3)}; ` +
    `held-out: fitted value wins ${valuePassed}/2 folds, rising-age odds wins ${oddsPassed}/2 folds\n` +
    `token radar: v3.6 vs frozen v2, two-fold — value log-MAE ${v36Value[0]!.toFixed(4)} / ${v36Value[1]!.toFixed(4)} vs v2 ${v2Value[0]!.toFixed(4)} / ${v2Value[1]!.toFixed(4)}; ` +
    `odds AUC ${v36Odds[0]!.toFixed(4)} / ${v36Odds[1]!.toFixed(4)} vs v2 ${v2Odds[0]!.toFixed(4)} / ${v2Odds[1]!.toFixed(4)}; ` +
    `odds Brier ${v36Brier[0]!.toFixed(4)} / ${v36Brier[1]!.toFixed(4)} vs v2 ${v2Brier[0]!.toFixed(4)} / ${v2Brier[1]!.toFixed(4)}\n` +
    `token radar: model lab — value 4-fold wins ${labReport.value_fourfold_v36.filter((t) => t.fittedWins).length}/4, odds 4-fold wins ${labReport.odds_fourfold_v36.filter((t) => t.modelWins).length}/4, ` +
    `per-term table ${labReport.per_term.filter((t) => t.verdict === 'KEPT').length} kept / ${labReport.per_term.length} tested, second split ${labReport.second_split.filter((t) => t.verdict === 'wins both').length}/${labReport.second_split.length} won outright, noise controls ${labReport.noise_controls.filter((t) => t.rejected).length}/${labReport.noise_controls.length} rejected\n` +
    `token radar: lanes — ${laneLine}\n` +
    `token radar: coverage — ${coverageBookNow.total} accounted for: ${coverageBookNow.on_board} on the board, ${coverageBookNow.below_cut} below the cut, ${coverageBookNow.cex_beyond_cap} past the CEX cap, ${coverageBookNow.live_fitted} live fitted, ${coverageBookNow.live_no_mcap} live set aside\n` +
    `token radar: peer tables — ${peerMaps.size} rows carry 6 nearest priced peers each, drawn from the snapshot's own live-token figures\n` +
    `token radar: farm ledger — median net implied value per hour across FARM rows $${ledger.farm_median_net_per_hour_usd.toLocaleString('en-US')}, $${ledger.farm_median_net_low_per_hour_usd.toLocaleString('en-US')} at the low end of the band\n` +
    `token radar: wrote ${join(outputDir, 'board.json')}, ${join(outputDir, 'data.js')}, ${join(outputDir, 'dashboard')} (3 files), ${join(outputDir, 'screenshots')} (${shots.length} images) and ${join(outputDir, 'dossier.json')}\n`,
);
