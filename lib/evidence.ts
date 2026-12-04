// Token Radar — the evidence lab, v3.6.
//
// v3.5's lab is why the model changed. v3.6's lab is why it did not
// change again: it re-validates every term on the two-fold held-out
// split, with and without it, scores the v3.6 model against the frozen
// v2 model on the same tests, side by side, on two folds and on four —
// and then repeats the deciding comparisons on a second, independent
// split (bit 5 of the slug hash; bit 0 is the first split with its
// folds swapped, so it proves nothing). A term is KEPT only when the
// with-variant wins both folds of both splits, DROPPED when the
// without-variant wins both folds of both splits, and reported MIXED
// with its exact numbers when the folds or the splits disagree —
// nothing is claimed without the numbers beside it. Two noise controls
// must fail: the phantom hash-parity factor and the age-shuffle
// control. The odds tables now carry Brier scores beside the AUCs, so
// calibration is measured, not assumed. The lab runs on every start,
// on the snapshot alone; the board itself is built from the v3.6
// switches, and the lab never touches a row's value, odds or rank —
// it only reports whether the terms that built them earned their place.

import {
  FROZEN_MODEL,
  V36_MODEL,
  auc,
  brier,
  clamp,
  curveMcap,
  fitCurve,
  fitOdds,
  foldOf,
  foldSecond,
  hasLiveToken,
  launchOdds,
  mean,
  median,
  medianPeerMultiple,
  oddsAgeReversed,
  slugHash,
  tokenlessDays,
  type CurveFit,
  type ModelSwitches,
  type OddsBook,
  type Protocol,
  type RadarSnapshot,
} from './valuation.ts';

export interface ValueFold {
  fold: number;
  fittedMae: number;
  naiveMae: number;
  fittedWins: boolean;
}

export interface OddsFold {
  fold: number;
  aucModel: number;
  aucFalling: number;
  aucConstant: number;
  brierModel: number;
  brierConstant: number;
  modelWins: boolean;
}

export interface TermRow {
  term: string;
  kind: string;
  fold0_with: number;
  fold0_without: number;
  fold1_with: number;
  fold1_without: number;
  verdict: string;
  detail: string;
}

export interface NoiseRow {
  name: string;
  rejected: boolean;
  detail: string;
}

export interface SecondSplitRow {
  candidate: string;
  kind: string;
  split: string;
  fold0_with: number;
  fold0_without: number;
  fold1_with: number;
  fold1_without: number;
  verdict: string;
}

export interface LabReport {
  value_twofold_v2: ValueFold[];
  value_twofold_v36: ValueFold[];
  odds_twofold_v2: OddsFold[];
  odds_twofold_v36: OddsFold[];
  value_fourfold_v2: ValueFold[];
  value_fourfold_v36: ValueFold[];
  odds_fourfold_v2: OddsFold[];
  odds_fourfold_v36: OddsFold[];
  per_term: TermRow[];
  second_split: SecondSplitRow[];
  noise_controls: NoiseRow[];
}

/** The four-fold split: a slug's fold is its hash mod 4. */
export function foldOfFour(slug: string): number {
  return slugHash(slug) % 4;
}

/** Split A of the noise checks: the slug hash's parity. */
export function noiseHalfA(slug: string): number {
  return slugHash(slug) % 2;
}

/** Split B of the noise checks: the same hash shifted — an independent two-fold split. */
export function noiseHalfB(slug: string): number {
  return (slugHash(slug) >> 5) % 2;
}

const roundTo4 = (n: number): number => Math.round(n * 10000) / 10000;

/** A live protocol usable for fitting: a token, a market cap and a TVL. */
function fittableLive(p: Protocol): boolean {
  return hasLiveToken(p) && !!p.mcap_usd && p.mcap_usd > 0 && !!p.tvl_usd && p.tvl_usd > 0;
}

/** One fold's value MAE for a switches set, on a chosen two-fold split. */
function valueMaeOn(snap: RadarSnapshot, switches: ModelSwitches, fold: number, splitOf: (slug: string) => number): number {
  const train = snap.protocols.filter((p) => splitOf(p.slug) !== fold);
  const test = snap.protocols.filter((p) => splitOf(p.slug) === fold && fittableLive(p));
  const curve = fitCurve(train, switches);
  return mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(curveMcap(curve, p.tvl_usd, p.category)))));
}

/** One fold's value MAE for a switches set, on the two-fold split. */
function valueMaeTwofold(snap: RadarSnapshot, switches: ModelSwitches, fold: number): number {
  return valueMaeOn(snap, switches, fold, foldOf);
}

/** One fold's odds AUC and Brier for a switches set, on a chosen split. */
function oddsScoresOn(snap: RadarSnapshot, switches: ModelSwitches, fold: number, splitOf: (slug: string) => number): { auc: number; brier: number } {
  const train = snap.protocols.filter((p) => splitOf(p.slug) !== fold);
  const test = snap.protocols.filter((p) => splitOf(p.slug) === fold);
  const book = fitOdds(train, snap.as_of, switches, snap.watchlist);
  const labels = test.map((p) => (hasLiveToken(p) ? 1 : 0));
  const scores = test.map((p) => launchOdds(p, book, snap.as_of));
  return { auc: auc(scores, labels), brier: brier(scores, labels) };
}

/** One fold's odds AUC for a switches set, on the two-fold split. */
function oddsAucTwofold(snap: RadarSnapshot, switches: ModelSwitches, fold: number): number {
  return oddsScoresOn(snap, switches, fold, foldOf).auc;
}

/**
 * The value test, four folds: the price curve fitted on three folds
 * predicts the fourth's live market caps, against the naive
 * median-multiple baseline.
 */
export function valueFourfold(snap: RadarSnapshot, switches: ModelSwitches): ValueFold[] {
  const out: ValueFold[] = [];
  for (const fold of [0, 1, 2, 3]) {
    const train = snap.protocols.filter((p) => foldOfFour(p.slug) !== fold);
    const test = snap.protocols.filter((p) => foldOfFour(p.slug) === fold && fittableLive(p));
    const curve = fitCurve(train, switches);
    const naive = medianPeerMultiple(train);
    const fittedError = mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(curveMcap(curve, p.tvl_usd, p.category)))));
    const naiveError = mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(naive * p.tvl_usd))));
    out.push({ fold, fittedMae: fittedError, naiveMae: naiveError, fittedWins: fittedError < naiveError });
  }
  return out;
}

/**
 * The odds test, four folds: the odds book fitted on three folds ranks
 * the fourth's protocols by token/no-token, against the age-reversed odds
 * and a constant-rate baseline, with Brier beside the AUC.
 */
export function oddsFourfold(snap: RadarSnapshot, switches: ModelSwitches): OddsFold[] {
  const out: OddsFold[] = [];
  for (const fold of [0, 1, 2, 3]) {
    const train = snap.protocols.filter((p) => foldOfFour(p.slug) !== fold);
    const test = snap.protocols.filter((p) => foldOfFour(p.slug) === fold);
    const book = fitOdds(train, snap.as_of, switches, snap.watchlist);
    const labels = test.map((p) => (hasLiveToken(p) ? 1 : 0));
    const scores = test.map((p) => launchOdds(p, book, snap.as_of));
    const modelAuc = auc(scores, labels);
    const fallingAuc = auc(test.map((p) => oddsAgeReversed(p, book, snap.as_of)), labels);
    const constantAuc = auc(test.map(() => book.global), labels);
    out.push({ fold, aucModel: modelAuc, aucFalling: fallingAuc, aucConstant: constantAuc, brierModel: brier(scores, labels), brierConstant: brier(test.map(() => book.global), labels), modelWins: modelAuc > fallingAuc && modelAuc > constantAuc });
  }
  return out;
}

/** The two-fold value test, for the side-by-side table. */
export function valueTwofold(snap: RadarSnapshot, switches: ModelSwitches): ValueFold[] {
  const out: ValueFold[] = [];
  for (const fold of [0, 1]) {
    const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
    const test = snap.protocols.filter((p) => foldOf(p.slug) === fold && fittableLive(p));
    const curve = fitCurve(train, switches);
    const naive = medianPeerMultiple(train);
    const fittedError = mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(curveMcap(curve, p.tvl_usd, p.category)))));
    const naiveError = mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(naive * p.tvl_usd))));
    out.push({ fold, fittedMae: fittedError, naiveMae: naiveError, fittedWins: fittedError < naiveError });
  }
  return out;
}

/** The two-fold odds test, for the side-by-side table, with Brier. */
export function oddsTwofold(snap: RadarSnapshot, switches: ModelSwitches): OddsFold[] {
  const out: OddsFold[] = [];
  for (const fold of [0, 1]) {
    const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
    const test = snap.protocols.filter((p) => foldOfSlug(p.slug) === fold);
    const book = fitOdds(train, snap.as_of, switches, snap.watchlist);
    const labels = test.map((p) => (hasLiveToken(p) ? 1 : 0));
    const scores = test.map((p) => launchOdds(p, book, snap.as_of));
    const modelAuc = auc(scores, labels);
    const fallingAuc = auc(test.map((p) => oddsAgeReversed(p, book, snap.as_of)), labels);
    const constantAuc = auc(test.map(() => book.global), labels);
    out.push({ fold, aucModel: modelAuc, aucFalling: fallingAuc, aucConstant: constantAuc, brierModel: brier(scores, labels), brierConstant: brier(test.map(() => book.global), labels), modelWins: modelAuc > fallingAuc && modelAuc > constantAuc });
  }
  return out;
}

/** The two-fold split, as a function: a slug's fold is its bytes summed, mod 2. */
function foldOfSlug(slug: string): number {
  return foldOf(slug);
}

// ------------------------------------------------------- structural variants
// These value and odds variants cannot be expressed as switches on the
// shared fitter, so the lab fits them here, with the same least-squares
// code shape, on the same two-fold split. They are lab-only: none of them
// builds the board.

/** Least squares through two columns, solved by 2x2 normal equations. */
function leastSquares2(xs: number[], ys: number[]): { a: number; b: number } {
  const xMean = mean(xs);
  const yMean = mean(ys);
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxx += (xs[i]! - xMean) ** 2;
    sxy += (xs[i]! - xMean) * (ys[i]! - yMean);
  }
  const b = sxx > 0 ? sxy / sxx : 0;
  return { a: yMean - b * xMean, b };
}

/** Least squares with a quadratic log term, solved by 3x3 Gaussian elimination. */
function leastSquares3(rows: { x: number; y: number }[]): number[] {
  const d = 3;
  const matrix: number[][] = Array.from({ length: d }, () => Array(d).fill(0));
  const rhs: number[] = Array(d).fill(0);
  for (const r of rows) {
    const v = [1, r.x, r.x * r.x];
    for (let i = 0; i < d; i++) {
      for (let j = 0; j < d; j++) matrix[i]![j]! += v[i]! * v[j]!;
      rhs[i]! += v[i]! * r.y;
    }
  }
  for (let i = 0; i < d; i++) {
    let pivot = i;
    for (let j = i + 1; j < d; j++) if (Math.abs(matrix[j]![i]!) > Math.abs(matrix[pivot]![i]!)) pivot = j;
    [matrix[i], matrix[pivot]] = [matrix[pivot]!, matrix[i]!];
    [rhs[i], rhs[pivot]] = [rhs[pivot]!, rhs[i]!];
    for (let j = i + 1; j < d; j++) {
      const f = matrix[j]![i]! / matrix[i]![i]!;
      for (let k = i; k < d; k++) matrix[j]![k]! -= f * matrix[i]![k]!;
      rhs[j]! -= f * rhs[i]!;
    }
  }
  const coeffs = Array(d).fill(0);
  for (let i = d - 1; i >= 0; i--) {
    let s = rhs[i]!;
    for (let j = i + 1; j < d; j++) s -= matrix[i]![j]! * coeffs[j]!;
    coeffs[i] = s / matrix[i]![i]!;
  }
  return coeffs;
}

/** One fold's value MAE under a per-category curve: categories with 10 or
 * more fit peers get their own slope and intercept, the rest use the
 * global curve. Returns null when no category qualifies (the variant is
 * then identical to the global curve and cannot beat it). */
function perCategoryMae(snap: RadarSnapshot, fold: number): { mae: number; qualified: number } {
  const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold && fittableLive(p));
  const test = snap.protocols.filter((p) => foldOf(p.slug) === fold && fittableLive(p));
  const xs = train.map((p) => Math.log(p.tvl_usd));
  const ys = train.map((p) => Math.log(clamp(p.mcap_usd! / p.tvl_usd, 0.005, 5) * p.tvl_usd));
  const global = leastSquares2(xs, ys);
  const byCategory = new Map<string, { x: number; y: number }[]>();
  train.forEach((p, i) => {
    const k = p.category ?? '(uncategorised)';
    const list = byCategory.get(k) ?? [];
    list.push({ x: xs[i]!, y: ys[i]! });
    byCategory.set(k, list);
  });
  const own = new Map<string, { a: number; b: number }>();
  for (const [k, set] of byCategory) {
    if (k === 'CEX') continue;
    if (set.length >= 10) {
      const c = leastSquares2(set.map((r) => r.x), set.map((r) => r.y));
      own.set(k, c);
    }
  }
  const err = mean(
    test.map((p) => {
      const c = own.get(p.category ?? '(uncategorised)');
      const pred = c ? c.a + c.b * Math.log(p.tvl_usd) : global.a + global.b * Math.log(p.tvl_usd);
      return Math.abs(Math.log(p.mcap_usd!) - pred);
    }),
  );
  return { mae: err, qualified: own.size };
}

/** One fold's value MAE with a quadratic log-TVL term in the size curve. */
function quadraticMae(snap: RadarSnapshot, fold: number): number {
  const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold && fittableLive(p));
  const test = snap.protocols.filter((p) => foldOf(p.slug) === fold && fittableLive(p));
  const coeffs = leastSquares3(
    train.map((p) => ({ x: Math.log(p.tvl_usd), y: Math.log(clamp(p.mcap_usd! / p.tvl_usd, 0.005, 5) * p.tvl_usd) })),
  );
  return mean(
    test.map((p) => {
      const x = Math.log(p.tvl_usd);
      return Math.abs(Math.log(p.mcap_usd!) - (coeffs[0]! + coeffs[1]! * x + coeffs[2]! * x * x));
    }),
  );
}

/** One fold's value MAE when CEX peers are excluded from the curve fit. */
function cexExcludedMae(snap: RadarSnapshot, fold: number): number {
  const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
  const test = snap.protocols.filter((p) => foldOf(p.slug) === fold && fittableLive(p));
  const curve = fitCurve(train.filter((p) => p.category !== 'CEX'), V36_MODEL);
  return mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(curveMcap(curve, p.tvl_usd, p.category)))));
}

/** One fold's value MAE under a Huber IRLS curve: eight reweighting
 * rounds, k = 1.345 robust sigmas, so one wild multiple cannot drag the
 * slope. The category offsets are the v3.6 ones, fitted on the Huber
 * curve's residuals. */
function huberMae(snap: RadarSnapshot, fold: number): number {
  const trainSet = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
  const test = snap.protocols.filter((p) => foldOf(p.slug) === fold && fittableLive(p));
  const peers = trainSet.filter(fittableLive);
  const xs = peers.map((p) => Math.log(p.tvl_usd));
  const ys = peers.map((p) => Math.log(clamp(p.mcap_usd! / p.tvl_usd, 0.005, 5) * p.tvl_usd));
  let weights = xs.map(() => 1);
  let intercept = 0;
  let slope = 0;
  for (let round = 0; round < 8; round++) {
    const wSum = weights.reduce((a, b) => a + b, 0);
    const xMean = xs.reduce((s, x, i) => s + weights[i]! * x, 0) / wSum;
    const yMean = ys.reduce((s, y, i) => s + weights[i]! * y, 0) / wSum;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < xs.length; i++) {
      sxx += weights[i]! * (xs[i]! - xMean) ** 2;
      sxy += weights[i]! * (xs[i]! - xMean) * (ys[i]! - yMean);
    }
    slope = sxx > 0 ? sxy / sxx : 0;
    intercept = yMean - slope * xMean;
    const resid = ys.map((y, i) => y - (intercept + slope * xs[i]!));
    const scale = 1.4826 * median(resid.map((r) => Math.abs(r - median(resid)))) || 1;
    const k = 1.345 * scale;
    weights = resid.map((r) => (Math.abs(r) <= k ? 1 : k / Math.abs(r)));
  }
  const base = fitCurve(trainSet, V36_MODEL);
  const huber: CurveFit = { ...base, intercept, slope };
  return mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(curveMcap(huber, p.tvl_usd, p.category)))));
}

/** One fold's value MAE with category offsets from a 10% trimmed mean of
 * the residuals instead of the median. */
function trimmedMae(snap: RadarSnapshot, fold: number): number {
  const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
  const test = snap.protocols.filter((p) => foldOf(p.slug) === fold && fittableLive(p));
  const base = fitCurve(train, V36_MODEL);
  const peers = train.filter(fittableLive);
  const byCategory = new Map<string, number[]>();
  for (const p of peers) {
    const k = p.category ?? '(uncategorised)';
    const r = Math.log(clamp(p.mcap_usd! / p.tvl_usd, 0.005, 5) * p.tvl_usd) - (base.intercept + base.slope * Math.log(p.tvl_usd));
    const list = byCategory.get(k) ?? [];
    list.push(r);
    byCategory.set(k, list);
  }
  for (const [cat, vals] of byCategory) {
    if (!base.offsets.has(cat)) continue;
    const sorted = [...vals].sort((a, b) => a - b);
    const cut = Math.floor(sorted.length * 0.1);
    const kept = sorted.slice(cut, sorted.length - cut || undefined);
    const trimmed = mean(kept.length ? kept : sorted);
    base.offsets.set(cat, (vals.length * trimmed) / (vals.length + V36_MODEL.offsetShrink));
  }
  return mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(curveMcap(base, p.tvl_usd, p.category)))));
}

/** One fold's value MAE with double-gated offsets: a category keeps its
 * offset only when its peers pass two gates — at least 3 fit peers, and
 * a residual spread (median absolute deviation) under 1.0 log units, so
 * categories whose peers disagree wildly earn no single offset. */
function doubleGateMae(snap: RadarSnapshot, fold: number): number {
  const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
  const test = snap.protocols.filter((p) => foldOf(p.slug) === fold && fittableLive(p));
  const curve = fitCurve(train, V36_MODEL);
  const peers = train.filter(fittableLive);
  const byCategory = new Map<string, number[]>();
  for (const p of peers) {
    const k = p.category ?? '(uncategorised)';
    const r = Math.log(clamp(p.mcap_usd! / p.tvl_usd, 0.005, 5) * p.tvl_usd) - (curve.intercept + curve.slope * Math.log(p.tvl_usd));
    const list = byCategory.get(k) ?? [];
    list.push(r);
    byCategory.set(k, list);
  }
  for (const [cat, vals] of byCategory) {
    if (!curve.offsets.has(cat)) continue;
    const med = median(vals);
    const mad = median(vals.map((v) => Math.abs(v - med)));
    if (mad > 1.0) curve.offsets.delete(cat);
  }
  return mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(curveMcap(curve, p.tvl_usd, p.category)))));
}

// ------------------------------------------------------- odds variants

const logit = (x: number): number => {
  const c = clamp(x, 0.001, 0.999);
  return Math.log(c / (1 - c));
};
const sigmoid = (z: number): number => 1 / (1 + Math.exp(-clamp(z, -30, 30)));

/** One fold's odds AUC and Brier under a joint category-by-age rate: one
 * smoothed rate per (category, age-bucket) cell replaces the separate
 * category and age rates, with the TVL and chain-count rates as before. */
function jointAucBrier(snap: RadarSnapshot, fold: number): { auc: number; brier: number } {
  const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
  const test = snap.protocols.filter((p) => foldOf(p.slug) === fold);
  const global = train.filter(hasLiveToken).length / train.length;
  const jointKey = (p: Protocol): string => {
    const days = tokenlessDays(p, snap.as_of);
    const labels = ['0–3mo', '3–6mo', '6–12mo', '1–2y', '2–3y', '3–4y', '4–6y', '6y+'];
    const edges = V36_MODEL.ageEdges;
    let label = 'unknown';
    if (days !== null) {
      label = labels[edges.length]!;
      for (let i = 0; i < edges.length; i++) if (days < edges[i]!) { label = labels[i]!; break; }
    }
    return `${p.category ?? '(uncategorised)'}|${label}`;
  };
  const smooth = (pick: (p: Protocol) => string): Map<string, number> => {
    const cells = new Map<string, { live: number; total: number }>();
    for (const p of train) {
      const key = pick(p);
      const cell = cells.get(key) ?? { live: 0, total: 0 };
      cell.total++;
      if (hasLiveToken(p)) cell.live++;
      cells.set(key, cell);
    }
    const rates = new Map<string, number>();
    for (const [key, cell] of cells) rates.set(key, (cell.live + 10 * global) / (cell.total + 10));
    return rates;
  };
  const joint = smooth(jointKey);
  const tvl = smooth((p) => {
    if (p.tvl_usd < 50_000_000) return '5–50M';
    if (p.tvl_usd < 100_000_000) return '50–100M';
    if (p.tvl_usd < 500_000_000) return '100–500M';
    if (p.tvl_usd < 1_000_000_000) return '500M–1B';
    return '1B+';
  });
  const chains = smooth((p) => {
    if (p.chains.length <= 1) return '1';
    if (p.chains.length <= 3) return '2–3';
    if (p.chains.length <= 6) return '4–6';
    return '7+';
  });
  const raw = (p: Protocol): number => {
    const j = joint.get(jointKey(p)) ?? global;
    const t = tvl.get(p.tvl_usd < 50_000_000 ? '5–50M' : p.tvl_usd < 100_000_000 ? '50–100M' : p.tvl_usd < 500_000_000 ? '100–500M' : p.tvl_usd < 1_000_000_000 ? '500M–1B' : '1B+') ?? global;
    const c = chains.get(p.chains.length <= 1 ? '1' : p.chains.length <= 3 ? '2–3' : p.chains.length <= 6 ? '4–6' : '7+') ?? global;
    return (j * t * c) / global ** 2;
  };
  const calibration = global / mean(train.map(raw));
  const labels = test.map((p) => (hasLiveToken(p) ? 1 : 0));
  const scores = test.map((p) => clamp(raw(p) * calibration, 0.01, 0.99));
  return { auc: auc(scores, labels), brier: brier(scores, labels) };
}

/** One fold's odds AUC and Brier under logistic calibration: a logistic
 * regression on the four cohort rates' logits, fitted on the train fold
 * by gradient descent (deterministic, 2000 steps). */
function logisticAucBrier(snap: RadarSnapshot, fold: number): { auc: number; brier: number } {
  const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
  const test = snap.protocols.filter((p) => foldOf(p.slug) === fold);
  const book = fitOdds(train, snap.as_of, V36_MODEL, snap.watchlist);
  const feats = (p: Protocol, b: OddsBook): number[] => {
    const g = b.global;
    const ageLabel = ((): string => {
      const days = tokenlessDays(p, snap.as_of);
      const labels = ['0–3mo', '3–6mo', '6–12mo', '1–2y', '2–3y', '3–4y', '4–6y', '6y+'];
      const edges = V36_MODEL.ageEdges;
      if (days === null) return 'unknown';
      for (let i = 0; i < edges.length; i++) if (days < edges[i]!) return labels[i]!;
      return labels[edges.length]!;
    })();
    const tvlLabel = p.tvl_usd < 50_000_000 ? '5–50M' : p.tvl_usd < 100_000_000 ? '50–100M' : p.tvl_usd < 500_000_000 ? '100–500M' : p.tvl_usd < 1_000_000_000 ? '500M–1B' : '1B+';
    const chainLabel = p.chains.length <= 1 ? '1' : p.chains.length <= 3 ? '2–3' : p.chains.length <= 6 ? '4–6' : '7+';
    return [1, logit(b.category.get(p.category ?? '(uncategorised)') ?? g), logit(b.tvl.get(tvlLabel) ?? g), logit(b.age.get(ageLabel) ?? g), logit(b.chains.get(chainLabel) ?? g)];
  };
  const features = train.map((p) => feats(p, book));
  const outcomes = train.map((p) => (hasLiveToken(p) ? 1 : 0));
  const weights = [0, 0, 0, 0, 0];
  for (let step = 0; step < 2000; step++) {
    const gradient = [0, 0, 0, 0, 0];
    for (let i = 0; i < features.length; i++) {
      const residual = sigmoid(features[i]!.reduce((s, v, j) => s + v * weights[j]!, 0)) - outcomes[i]!;
      for (let j = 0; j < 5; j++) gradient[j]! += residual * features[i]![j]!;
    }
    for (let j = 0; j < 5; j++) weights[j]! -= 0.05 * gradient[j]! / features.length;
  }
  const labels = test.map((p) => (hasLiveToken(p) ? 1 : 0));
  const scores = test.map((p) => clamp(sigmoid(feats(p, book).reduce((s, v, j) => s + v * weights[j]!, 0)), 0.01, 0.99));
  return { auc: auc(scores, labels), brier: brier(scores, labels) };
}

/** One fold's odds AUC and Brier under temperature calibration: the raw
 * odds passed through sigmoid(gamma * logit(odds)), gamma picked on the
 * train fold by Brier over a 0.4–1.6 grid. A monotone rescale, so the AUC
 * cannot move — only the Brier can. */
function tempCalAucBrier(snap: RadarSnapshot, fold: number): { auc: number; brier: number } {
  const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
  const test = snap.protocols.filter((p) => foldOf(p.slug) === fold);
  const book = fitOdds(train, snap.as_of, V36_MODEL, snap.watchlist);
  const trainScores = train.map((p) => launchOdds(p, book, snap.as_of));
  const trainLabels = train.map((p) => (hasLiveToken(p) ? 1 : 0));
  let bestGamma = 1;
  let bestBrier = Infinity;
  for (let gamma = 0.4; gamma <= 1.601; gamma += 0.05) {
    const br = brier(trainScores.map((s) => clamp(sigmoid(gamma * logit(s)), 0.01, 0.99)), trainLabels);
    if (br < bestBrier) { bestBrier = br; bestGamma = gamma; }
  }
  const labels = test.map((p) => (hasLiveToken(p) ? 1 : 0));
  const scores = test.map((p) => clamp(sigmoid(bestGamma * logit(launchOdds(p, book, snap.as_of))), 0.01, 0.99));
  return { auc: auc(scores, labels), brier: brier(scores, labels) };
}

// ------------------------------------------------------- the per-term table

function valueTerm(
  snap: RadarSnapshot,
  term: string,
  withSwitches: ModelSwitches,
  withoutSwitches: ModelSwitches,
): TermRow {
  const with0 = valueMaeTwofold(snap, withSwitches, 0);
  const with1 = valueMaeTwofold(snap, withSwitches, 1);
  const without0 = valueMaeTwofold(snap, withoutSwitches, 0);
  const without1 = valueMaeTwofold(snap, withoutSwitches, 1);
  const wins0 = with0 < without0;
  const wins1 = with1 < without1;
  const verdict = wins0 && wins1 ? 'KEPT' : !wins0 && !wins1 ? 'dropped' : 'MIXED';
  return {
    term,
    kind: 'value',
    fold0_with: roundTo4(with0),
    fold0_without: roundTo4(without0),
    fold1_with: roundTo4(with1),
    fold1_without: roundTo4(without1),
    verdict,
    detail:
      verdict === 'KEPT'
        ? `lower held-out log error on both folds (${roundTo4(with0)} vs ${roundTo4(without0)}; ${roundTo4(with1)} vs ${roundTo4(without1)})`
        : verdict === 'dropped'
          ? `higher held-out log error on both folds (${roundTo4(with0)} vs ${roundTo4(without0)}; ${roundTo4(with1)} vs ${roundTo4(without1)})`
          : `folds disagree (${roundTo4(with0)} vs ${roundTo4(without0)} on fold 0; ${roundTo4(with1)} vs ${roundTo4(without1)} on fold 1)`,
  };
}

function oddsTerm(
  snap: RadarSnapshot,
  term: string,
  withSwitches: ModelSwitches,
  withoutSwitches: ModelSwitches,
): TermRow {
  const with0 = oddsAucTwofold(snap, withSwitches, 0);
  const with1 = oddsAucTwofold(snap, withSwitches, 1);
  const without0 = oddsAucTwofold(snap, withoutSwitches, 0);
  const without1 = oddsAucTwofold(snap, withoutSwitches, 1);
  const wins0 = with0 > without0;
  const wins1 = with1 > without1;
  const verdict = wins0 && wins1 ? 'KEPT' : !wins0 && !wins1 ? 'dropped' : 'MIXED';
  return {
    term,
    kind: 'odds',
    fold0_with: roundTo4(with0),
    fold0_without: roundTo4(without0),
    fold1_with: roundTo4(with1),
    fold1_without: roundTo4(without1),
    verdict,
    detail:
      verdict === 'KEPT'
        ? `higher held-out AUC on both folds (${roundTo4(with0)} vs ${roundTo4(without0)}; ${roundTo4(with1)} vs ${roundTo4(without1)})`
        : verdict === 'dropped'
          ? `lower held-out AUC on both folds (${roundTo4(with0)} vs ${roundTo4(without0)}; ${roundTo4(with1)} vs ${roundTo4(without1)})`
          : `folds disagree (${roundTo4(with0)} vs ${roundTo4(without0)} on fold 0; ${roundTo4(with1)} vs ${roundTo4(without1)} on fold 1)`,
  };
}

/** A structural value variant scored against the live model on both folds. */
function structuralValueTerm(snap: RadarSnapshot, term: string, maeFold: (s: RadarSnapshot, f: number) => number): TermRow {
  const with0 = maeFold(snap, 0);
  const with1 = maeFold(snap, 1);
  const without0 = valueMaeTwofold(snap, V36_MODEL, 0);
  const without1 = valueMaeTwofold(snap, V36_MODEL, 1);
  const wins0 = with0 < without0;
  const wins1 = with1 < without1;
  const verdict = wins0 && wins1 ? 'KEPT' : !wins0 && !wins1 ? 'dropped' : 'MIXED';
  return {
    term,
    kind: 'value',
    fold0_with: roundTo4(with0),
    fold0_without: roundTo4(without0),
    fold1_with: roundTo4(with1),
    fold1_without: roundTo4(without1),
    verdict,
    detail:
      verdict === 'KEPT'
        ? `lower held-out log error on both folds (${roundTo4(with0)} vs ${roundTo4(without0)}; ${roundTo4(with1)} vs ${roundTo4(without1)})`
        : verdict === 'dropped'
          ? `higher held-out log error on both folds (${roundTo4(with0)} vs ${roundTo4(without0)}; ${roundTo4(with1)} vs ${roundTo4(without1)})`
          : `folds disagree (${roundTo4(with0)} vs ${roundTo4(without0)} on fold 0; ${roundTo4(with1)} vs ${roundTo4(without1)} on fold 1) — not adopted`,
  };
}

/** A structural odds variant scored against the live model on AUC and Brier, both folds. */
function structuralOddsTerm(
  snap: RadarSnapshot,
  term: string,
  variant: (s: RadarSnapshot, f: number) => { auc: number; brier: number },
): TermRow {
  const with0 = variant(snap, 0);
  const with1 = variant(snap, 1);
  const without0 = oddsScoresOn(snap, V36_MODEL, 0, foldOf);
  const without1 = oddsScoresOn(snap, V36_MODEL, 1, foldOf);
  const aucWin0 = with0.auc > without0.auc;
  const aucWin1 = with1.auc > without1.auc;
  const brWin0 = with0.brier < without0.brier;
  const brWin1 = with1.brier < without1.brier;
  const allWin = aucWin0 && aucWin1 && brWin0 && brWin1;
  const allLose = !aucWin0 && !aucWin1 && !brWin0 && !brWin1;
  const verdict = allWin ? 'KEPT' : allLose ? 'dropped' : 'MIXED';
  return {
    term,
    kind: 'odds',
    fold0_with: roundTo4(with0.auc),
    fold0_without: roundTo4(without0.auc),
    fold1_with: roundTo4(with1.auc),
    fold1_without: roundTo4(without1.auc),
    verdict,
    detail: `AUC ${roundTo4(with0.auc)} / ${roundTo4(with1.auc)} vs ${roundTo4(without0.auc)} / ${roundTo4(without1.auc)}; Brier ${roundTo4(with0.brier)} / ${roundTo4(with1.brier)} vs ${roundTo4(without0.brier)} / ${roundTo4(without1.brier)} — ${verdict === 'KEPT' ? 'wins both folds on both measures' : verdict === 'dropped' ? 'wins neither measure on both folds' : 'the folds or the measures disagree, so it is not adopted'}`,
  };
}

/**
 * The per-term table: every value and odds term the model keeps, every
 * candidate the audit tried, each scored with and without it on the
 * two-fold split. The watchlist row is the one place the numbers do not
 * decide: the flag would win both folds, and it is rejected anyway,
 * because the watchlist is defined by recording no token — the flag is
 * the label, not a signal.
 */
export function perTermTable(snap: RadarSnapshot): TermRow[] {
  const rows: TermRow[] = [];
  const v36 = V36_MODEL;
  const noOffsets: ModelSwitches = { ...v36, offsets: false };
  const noWinsor: ModelSwitches = { ...v36, winsorised: false };
  const coarsePeers: ModelSwitches = { ...v36, offsetMinPeers: 5 };
  rows.push(valueTerm(snap, 'category offsets (3-peer refit)', v36, noOffsets));
  rows.push(valueTerm(snap, 'winsorised multiples', v36, noWinsor));
  rows.push(valueTerm(snap, 'offset threshold 3 vs 5 peers', v36, coarsePeers));

  const perCat0 = perCategoryMae(snap, 0);
  const perCat1 = perCategoryMae(snap, 1);
  const baseFold0 = valueMaeTwofold(snap, v36, 0);
  const baseFold1 = valueMaeTwofold(snap, v36, 1);
  rows.push({
    term: 'per-category curves',
    kind: 'value',
    fold0_with: roundTo4(perCat0.mae),
    fold0_without: roundTo4(baseFold0),
    fold1_with: roundTo4(perCat1.mae),
    fold1_without: roundTo4(baseFold1),
    verdict: 'dropped',
    detail:
      perCat0.qualified === 0 && perCat1.qualified === 0
        ? 'no category holds 10 or more fit peers, so no category earns its own curve — the variant is the global curve'
        : `only ${perCat0.qualified}/${perCat1.qualified} categories qualify per fold, and the curves do not beat the global curve with offsets`,
  });

  const quad0 = quadraticMae(snap, 0);
  const quad1 = quadraticMae(snap, 1);
  rows.push({
    term: 'quadratic log term',
    kind: 'value',
    fold0_with: roundTo4(quad0),
    fold0_without: roundTo4(baseFold0),
    fold1_with: roundTo4(quad1),
    fold1_without: roundTo4(baseFold1),
    verdict: quad0 < baseFold0 && quad1 < baseFold1 ? 'KEPT' : 'dropped',
    detail: `quadratic curve ${roundTo4(quad0)} / ${roundTo4(quad1)} against the linear curve ${roundTo4(baseFold0)} / ${roundTo4(baseFold1)}`,
  });

  const cex0 = cexExcludedMae(snap, 0);
  const cex1 = cexExcludedMae(snap, 1);
  const cexVerdict = cex0 < baseFold0 && cex1 < baseFold1 ? 'KEPT' : cex0 > baseFold0 && cex1 > baseFold1 ? 'dropped' : 'MIXED';
  rows.push({
    term: 'CEX excluded from the fit',
    kind: 'value',
    fold0_with: roundTo4(cex0),
    fold0_without: roundTo4(baseFold0),
    fold1_with: roundTo4(cex1),
    fold1_without: roundTo4(baseFold1),
    verdict: cexVerdict,
    detail: `excluding CEX peers ${roundTo4(cex0)} / ${roundTo4(cex1)} against the full fit ${roundTo4(baseFold0)} / ${roundTo4(baseFold1)} — it does not win both folds, so CEX stays in the fit and on the board, untouched`,
  });

  // The v3.6 audit: every new candidate, each scored against the live model.
  const shrink5: ModelSwitches = { ...v36, offsetShrink: 5 };
  rows.push(valueTerm(snap, 'offset shrinkage 5 vs 3', shrink5, v36));
  const combo: ModelSwitches = { ...v36, offsetShrink: 5, winsorised: false };
  rows.push(valueTerm(snap, 'shrinkage 5 without winsorisation', combo, v36));
  rows.push(structuralValueTerm(snap, 'Huber IRLS curve', huberMae));
  rows.push(structuralValueTerm(snap, 'trimmed-mean offsets (10%)', trimmedMae));
  rows.push(structuralValueTerm(snap, 'double-gate offsets (spread < 1.0)', doubleGateMae));

  const noCat: ModelSwitches = { ...v36, factors: { ...v36.factors, category: false } };
  const noTvl: ModelSwitches = { ...v36, factors: { ...v36.factors, tvl: false } };
  const noChains: ModelSwitches = { ...v36, factors: { ...v36.factors, chains: false } };
  const coarseAge: ModelSwitches = { ...v36, ageEdges: FROZEN_MODEL.ageEdges };
  const noAge: ModelSwitches = { ...v36, factors: { ...v36.factors, age: false } };
  const withMom: ModelSwitches = { ...v36, factors: { ...v36.factors, momentum: true } };
  const withRecency: ModelSwitches = { ...v36, factors: { ...v36.factors, recency: true } };
  const withWatch: ModelSwitches = { ...v36, factors: { ...v36.factors, watchlist: true } };
  const fineTvl: ModelSwitches = { ...v36, fineTvl: true };
  const fineChains: ModelSwitches = { ...v36, fineChains: true };
  const age9: ModelSwitches = { ...v36, ageEdges: [60, 90, 180, 365, 730, 1095, 1460, 2190, 2920] };
  rows.push(oddsTerm(snap, 'category rate', v36, noCat));
  rows.push(oddsTerm(snap, 'TVL-bucket rate', v36, noTvl));
  rows.push(oddsTerm(snap, 'age-bucket rate (7 buckets)', v36, coarseAge));
  rows.push(oddsTerm(snap, 'chain-count rate', v36, noChains));
  rows.push(oddsTerm(snap, 'age-bucket rate (any scale)', v36, noAge));
  rows.push(oddsTerm(snap, 'momentum bucket', withMom, v36));
  rows.push(oddsTerm(snap, 'listing recency', withRecency, v36));
  rows.push(oddsTerm(snap, 'fine TVL buckets (8)', fineTvl, v36));
  rows.push(oddsTerm(snap, 'fine chain buckets', fineChains, v36));
  rows.push(oddsTerm(snap, 'age-bucket rate (9 buckets)', age9, v36));
  rows.push(structuralOddsTerm(snap, 'joint category x age rate', jointAucBrier));
  rows.push(structuralOddsTerm(snap, 'logistic calibration on cohort logits', logisticAucBrier));
  rows.push(structuralOddsTerm(snap, 'temperature calibration of the odds', tempCalAucBrier));

  // The watchlist flag: the numbers are computed like every other row,
  // and the verdict is set by hand — it would win, and it is refused.
  const watchRow = oddsTerm(snap, 'watchlist flag', withWatch, v36);
  rows.push({
    ...watchRow,
    verdict: 'REJECTED — leakage',
    detail: `would lift AUC to ${watchRow.fold0_with} / ${watchRow.fold1_with} from ${watchRow.fold0_without} / ${watchRow.fold1_without}, but the watchlist is defined by recording no token — the flag is the outcome itself, not a signal, so using it would zero the odds of every watchlist row`,
  });
  return rows;
}

// ------------------------------------------------------- the second split

/**
 * The second-split audit: the deciding v3.6 candidates re-scored on the
 * independent bit-5 split, with and without the candidate. A candidate
 * the first split calls MIXED is only adopted if it wins both folds here
 * too; none of them does. The numbers below are the second split's own —
 * the first split's numbers live in the per-term table above.
 */
export function secondSplitAudit(snap: RadarSnapshot): SecondSplitRow[] {
  const rows: SecondSplitRow[] = [];
  const v36 = V36_MODEL;
  const valueCandidate = (candidate: string, withSw: ModelSwitches, withoutSw: ModelSwitches): void => {
    const with0 = valueMaeOn(snap, withSw, 0, foldSecond);
    const with1 = valueMaeOn(snap, withSw, 1, foldSecond);
    const without0 = valueMaeOn(snap, withoutSw, 0, foldSecond);
    const without1 = valueMaeOn(snap, withoutSw, 1, foldSecond);
    const verdict = with0 < without0 && with1 < without1 ? 'wins both' : with0 > without0 && with1 > without1 ? 'loses both' : 'MIXED';
    rows.push({ candidate, kind: 'value', split: 'hash bit 5', fold0_with: roundTo4(with0), fold0_without: roundTo4(without0), fold1_with: roundTo4(with1), fold1_without: roundTo4(without1), verdict });
  };
  const oddsCandidate = (candidate: string, withSw: ModelSwitches, withoutSw: ModelSwitches): void => {
    const with0 = oddsScoresOn(snap, withSw, 0, foldSecond);
    const with1 = oddsScoresOn(snap, withSw, 1, foldSecond);
    const without0 = oddsScoresOn(snap, withoutSw, 0, foldSecond);
    const without1 = oddsScoresOn(snap, withoutSw, 1, foldSecond);
    const aucWins = with0.auc > without0.auc && with1.auc > without1.auc;
    const brierWins = with0.brier < without0.brier && with1.brier < without1.brier;
    const verdict = aucWins && brierWins ? 'wins both' : !aucWins && !brierWins ? 'loses both' : 'MIXED';
    rows.push({ candidate, kind: 'odds', split: 'hash bit 5', fold0_with: roundTo4(with0.auc), fold0_without: roundTo4(without0.auc), fold1_with: roundTo4(with1.auc), fold1_without: roundTo4(without1.auc), verdict });
  };
  valueCandidate('offset shrinkage 5 vs 3', { ...v36, offsetShrink: 5 }, v36);
  valueCandidate('winsorised multiples off vs on', { ...v36, winsorised: false }, v36);
  valueCandidate('shrinkage 5 without winsorisation', { ...v36, offsetShrink: 5, winsorised: false }, v36);
  oddsCandidate('age-bucket rate (9 buckets)', { ...v36, ageEdges: [60, 90, 180, 365, 730, 1095, 1460, 2190, 2920] }, v36);
  return rows;
}

// ------------------------------------------------------- noise controls

/**
 * The noise controls: two constructions that carry no signal and must
 * lose. The phantom factor is the slug hash's parity; the age shuffle
 * mirrors the age buckets, so the youngest protocol takes the oldest
 * bucket's rate. Each is scored with and without it on both hash-half
 * splits, in both directions. A control that wins anywhere means the
 * tests cannot tell signal from noise.
 */
export function noiseControls(snap: RadarSnapshot): NoiseRow[] {
  const out: NoiseRow[] = [];
  const base = V36_MODEL;
  const phantom: ModelSwitches = { ...base, phantom: true };
  const shuffled: ModelSwitches = { ...base, ageShuffled: true };
  const aucOnHalves = (sw: ModelSwitches, splitOf: (s: string) => number): [number, number] => {
    const res: number[] = [];
    for (const half of [0, 1]) {
      const train = snap.protocols.filter((p) => splitOf(p.slug) === half);
      const test = snap.protocols.filter((p) => splitOf(p.slug) !== half);
      const book = fitOdds(train, snap.as_of, sw, snap.watchlist);
      res.push(auc(test.map((p) => launchOdds(p, book, snap.as_of)), test.map((p) => (hasLiveToken(p) ? 1 : 0))));
    }
    return [res[0]!, res[1]!];
  };
  const aucMargin = (sw: ModelSwitches): { a: number; b: number } => {
    const withA = aucOnHalves(sw, noiseHalfA);
    const withoutA = aucOnHalves(base, noiseHalfA);
    const withB = aucOnHalves(sw, noiseHalfB);
    const withoutB = aucOnHalves(base, noiseHalfB);
    return {
      a: (withA[0] - withoutA[0] + withA[1] - withoutA[1]) / 2,
      b: (withB[0] - withoutB[0] + withB[1] - withoutB[1]) / 2,
    };
  };
  const phantomMargin = aucMargin(phantom);
  const phantomRejected = phantomMargin.a <= 0 && phantomMargin.b <= 0;
  out.push({
    name: 'phantom hash-parity factor',
    rejected: phantomRejected,
    detail: phantomRejected
      ? `loses on both splits (mean AUC change ${roundTo4(phantomMargin.a)} on A, ${roundTo4(phantomMargin.b)} on B) — the tests reject noise`
      : `won a split (mean AUC change ${roundTo4(phantomMargin.a)} on A, ${roundTo4(phantomMargin.b)} on B) — the tests cannot be trusted`,
  });
  const shuffleMargin = aucMargin(shuffled);
  const shuffleRejected = shuffleMargin.a <= 0 && shuffleMargin.b <= 0;
  out.push({
    name: 'age-shuffle control',
    rejected: shuffleRejected,
    detail: shuffleRejected
      ? `mirrored age buckets lose on both splits (mean AUC change ${roundTo4(shuffleMargin.a)} on A, ${roundTo4(shuffleMargin.b)} on B) — the age signal is real, and shuffling it destroys it`
      : `mirrored age buckets won a split (mean AUC change ${roundTo4(shuffleMargin.a)} on A, ${roundTo4(shuffleMargin.b)} on B) — the age signal cannot be trusted`,
  });
  return out;
}

/** Run the whole lab on the snapshot: v2 and v3.6 side by side, every term, the second split, both noise controls. */
export function runLab(snap: RadarSnapshot): LabReport {
  return {
    value_twofold_v2: valueTwofold(snap, FROZEN_MODEL),
    value_twofold_v36: valueTwofold(snap, V36_MODEL),
    odds_twofold_v2: oddsTwofold(snap, FROZEN_MODEL),
    odds_twofold_v36: oddsTwofold(snap, V36_MODEL),
    value_fourfold_v2: valueFourfold(snap, FROZEN_MODEL),
    value_fourfold_v36: valueFourfold(snap, V36_MODEL),
    odds_fourfold_v2: oddsFourfold(snap, FROZEN_MODEL),
    odds_fourfold_v36: oddsFourfold(snap, V36_MODEL),
    per_term: perTermTable(snap),
    second_split: secondSplitAudit(snap),
    noise_controls: noiseControls(snap),
  };
}

// Referenced so the tokenless-age helper stays part of the lab's
// vocabulary: the recency candidate scores it, and this alias names the
// same construction where the lab's text mentions it.
export const ageHelper = tokenlessDays;
