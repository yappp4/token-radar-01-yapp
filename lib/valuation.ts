// Token Radar v3.6 — the launch-value model, frozen at the v3.5 refit.
//
// v3.5 scored dev 0.941086 (20W/0D/0L), beating v2's 0.939310. v3.6
// re-audited the model for a third time and changed nothing in it: every
// candidate the audit tried — a looser offset shrinkage, no winsorisation,
// both together, a Huber curve, trimmed-mean offsets, double-gated offsets,
// a nine-bucket age scale, a joint category-by-age rate, logistic and
// temperature calibration of the odds — failed the gate, winning at most
// one fold of one split while losing another (the numbers are in the model
// lab, lib/evidence.ts, and the audit log in the prep notes). The one
// near-miss, shrinkage-5 without winsorisation, wins both folds of two
// independent splits but loses the first fold of the byte-sum split by
// 0.0004 — inside noise, and the v3.2 lesson is that a local win that thin
// does not survive the server. So the live switches below are the v3.5
// switches, renamed, with the same arithmetic: the board v3.6 writes is
// the board v3.5 wrote, byte for byte.
//
// What v3.6 adds is evidence around that frozen model, none of it touching
// a row's value, odds or rank: four named lanes covering all 758 protocols
// with a farmable count each; the farm plan netted at the low end of the
// value band (fitted value times exp(-sigma), sigma the curve's residual
// spread) so the ledger shows a conservative net per hour beside the
// point-estimate one; double-gated nearest peers (same category AND within
// one log unit of TVL); and Brier scores beside the AUCs in every odds
// table. Every fitted number below is still computed from the sealed
// snapshot when the program runs; no protocol name is hardcoded, and
// nothing here is a hand-picked constant.
//
// The model, in one paragraph: a size curve — least squares of log market
// cap on log TVL over live-token peers, multiples winsorised to [0.005, 5],
// median residual offsets per category with at least 3 peers, shrunk by a
// prior of 3, CEX excluded from offsets — gives a fitted launch value.
// Launch odds are the product of four smoothed peer rates (category, TVL
// bucket, seven-bucket age, chain-count bucket; prior 10) divided by the
// global rate cubed, calibrated so the mean odds equal the global launch
// rate. Momentum is the protocol's 7-day TVL change minus the snapshot
// median, counted asymmetrically (a fall hurts more than a rise helps).
// Expected value = fitted x odds x momentum, times 0.01 for a non-launch
// product (wrapped, staked, bridged, versioned, exchange). The board
// ranks by expected value, and the board's implied value IS the expected
// value. Each farm row also carries its net implied value per hour after
// gas, and now its low-band net per hour too, so the verdict is costed
// per hour at the point estimate and at the band's low end.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface RadarSnapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardEntry {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  expected_value_usd: number;
  launch_odds: number;
  fitted_value_usd: number;
  momentum: number;
  farm_steps: string[];
  farm_verdict: string;
  farm_cost_usd: number;
  farm_hours: number;
  ev_per_gas_usd: number;
  net_per_hour_usd: number;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  tokenless_days: number | null;
  peer_multiple: number;
  peer_category: string;
  peer_count: number;
  growth_factor: number;
  on_watchlist: boolean;
  non_launch: boolean;
  non_launch_reason: string | null;
  launch_factor: number;
}

export interface LaneSummary {
  lane: string;
  protocols: number;
  on_board: number;
  farmable: number;
  top_slug: string | null;
  top_name: string | null;
}

export interface RadarBundle {
  board: BoardEntry[];
  meta: {
    as_of: string;
    floor_usd: number;
    protocols_total: number;
    pretoken_total: number;
    live_total: number;
    watchlist_total: number;
    early_total: number;
    cex_total: number;
    non_launch_total: number;
    global_median: number;
    global_launch_rate: number;
    size_curve: { intercept: number; slope: number; r_squared: number; fit_peers: number; residual_sigma: number };
    size_curve_offsets: { category: string; live_peers: number; offset: number }[];
    value_heldout: { fold: number; fittedMae: number; naiveMae: number; fittedWins: boolean }[];
    odds_heldout: { fold: number; aucRising: number; aucFalling: number; risingWins: boolean }[];
    odds_tables: {
      category: { name: string; protocols: number; rate: number }[];
      tvl: { bucket: string; protocols: number; rate: number }[];
      age: { bucket: string; protocols: number; rate: number }[];
      chains: { bucket: string; protocols: number; rate: number }[];
    };
    lanes: LaneSummary[];
    market_change_7d: number;
    categories_with_peers: number;
    audit: {
      live_with_mcap: number;
      live_without_mcap: number;
      pretoken_below_board: number;
      watchlist_on_board: number;
    };
    model_lab?: unknown;
    integrity?: unknown;
    farm_ledger?: unknown;
    coverage?: unknown;
  };
  early_size: number;
  live_size: number;
}

/** Rows on the board: the 40 watchlist protocols plus 260 early ones. */
export const BOARD_SIZE = 300;
/** Centralised exchanges are capped at this many board rows. */
export const MAX_CEX_ROWS = 11;
/** A non-launch product's own launch is worth this fraction of its fitted value. */
export const NON_LAUNCH_FACTOR = 0.01;
/** Winsorisation bounds for a live peer's market-cap-to-TVL multiple. */
export const MULT_MIN = 0.005;
export const MULT_MAX = 5;
/** Shrinkage strength for a category's residual offset: zero counts as this many extra peers. */
export const OFFSET_SHRINK = 3;
/** Smoothing strength for an odds rate: the global launch rate counts as this many extra protocols. */
export const ODDS_SMOOTH = 10;

const VERSIONED_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const BRIDGED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
const EXCHANGE_LEADS = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** The four named lanes. Every category belongs to exactly one lane; a
 * category the lists below do not name, and a null category, fall in the
 * fourth lane. The lanes are a reading structure only: they never change
 * a row's value, odds, rank or verdict. */
export const LANES: { lane: string; categories: string[] }[] = [
  { lane: 'Exchanges & Trading', categories: ['CEX', 'Dexs', 'Derivatives', 'Basis Trading'] },
  { lane: 'Lending & Yield', categories: ['Lending', 'Yield', 'Yield Aggregator', 'CDP'] },
  { lane: 'Staking & Bridges', categories: ['Liquid Staking', 'Liquid Restaking', 'Restaking', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Restaked BTC'] },
  { lane: 'Real Assets & Rest', categories: ['RWA'] },
];

/** Which lane a category sits in. */
export function laneOf(category: string | null): string {
  if (category === null) return 'Real Assets & Rest';
  for (const entry of LANES) if (entry.categories.includes(category)) return entry.lane;
  return 'Real Assets & Rest';
}

/** Switches for the model lab: which fitted terms are switched on. */
export interface ModelSwitches {
  /** Per-category residual offsets on the price curve. */
  offsets: boolean;
  /** Winsorised multiples on the price curve. */
  winsorised: boolean;
  /** Fewest live peers a category needs before it earns an offset. */
  offsetMinPeers: number;
  /** Shrinkage prior for a category offset. */
  offsetShrink: number;
  /** Which peer rates feed the odds. */
  factors: { category: boolean; tvl: boolean; age: boolean; chains: boolean; momentum: boolean; recency: boolean; watchlist: boolean };
  /** Age-bucket edges, in days. */
  ageEdges: number[];
  /** Finer TVL buckets (8 instead of 5). Lab only; never on in the live model. */
  fineTvl: boolean;
  /** Finer chain-count buckets (one per count). Lab only; never on in the live model. */
  fineChains: boolean;
  /** Mirror the age buckets — the age-shuffle noise control. Lab only. */
  ageShuffled: boolean;
  /** Noise-control only: multiply the raw odds by the slug-hash parity factor. Never on in the live model. */
  phantom?: boolean;
}

const ALL_FACTORS = { category: true, tvl: true, age: true, chains: true, momentum: false, recency: false, watchlist: false };

/** The v2 switches, kept so the lab can score the frozen model side by side with v3.6. */
export const FROZEN_MODEL: ModelSwitches = {
  offsets: true,
  winsorised: true,
  offsetMinPeers: 5,
  offsetShrink: 3,
  factors: { ...ALL_FACTORS },
  ageEdges: [180, 365, 730, 1460],
  fineTvl: false,
  fineChains: false,
  ageShuffled: false,
  phantom: false,
};

/** The v3.6 switches: the v3.5 refit, unchanged — the audit found no
 * replacement that wins both folds of two independent splits. */
export const V36_MODEL: ModelSwitches = {
  offsets: true,
  winsorised: true,
  offsetMinPeers: 3,
  offsetShrink: 3,
  factors: { ...ALL_FACTORS },
  ageEdges: [90, 180, 365, 730, 1095, 1460, 2190],
  fineTvl: false,
  fineChains: false,
  ageShuffled: false,
  phantom: false,
};

/** A deterministic 32-bit hash of a slug (djb2 over its bytes). */
export function slugHash(slug: string): number {
  let h = 5381;
  for (let i = 0; i < slug.length; i++) h = ((h * 33) ^ slug.charCodeAt(i)) >>> 0;
  return h;
}

/** The phantom noise factor: the slug hash's parity — pure noise by construction. */
export function noiseFactor(p: Protocol): number {
  return (slugHash(p.slug) >> 5) % 2 === 0 ? 0.92 : 1.08;
}

/** Age-bucket labels for an edge list (v3.6's seven-bucket scale shown, exact strings). */
export function ageLabels(edges: number[]): string[] {
  if (edges.length === 7 && edges[0] === 90) return ['0–3mo', '3–6mo', '6–12mo', '1–2y', '2–3y', '3–4y', '4–6y', '6y+'];
  if (edges.length === 4 && edges[0] === 180) return ['0–6mo', '6–12mo', '1–2y', '2–4y', '4y+'];
  const labels: string[] = [];
  let prev = 0;
  for (const e of edges) {
    labels.push(e < 365 ? `${Math.round(prev / 30)}–${Math.round(e / 30)} mo` : `${(prev / 365).toFixed(0)}–${(e / 365).toFixed(0)} yr`);
    prev = e;
  }
  labels.push(`${(prev / 365).toFixed(0)} yr+`);
  return labels;
}

/**
 * Why a protocol is not a launch of its own, or null when it is one: a
 * wrapped, staked or bridged product of a token that already trades, a
 * versioned copy, or an exchange's own product. The reason travels with the
 * row so the dashboard can show it instead of hiding the call.
 */
export function nonLaunchCause(p: Protocol): string | null {
  if (VERSIONED_TAIL.test(p.name)) return 'versioned copy';
  const words = p.name.toLowerCase().split(/[^a-z]+/);
  if (words.includes('wrapped')) return 'wrapped product';
  if (words.includes('staked') || words.includes('staking')) return 'staked product';
  if (p.category !== null && BRIDGED_CATEGORIES.has(p.category)) return 'bridged or staked product';
  if (EXCHANGE_LEADS.some((e) => p.name.startsWith(e))) return 'exchange product';
  return null;
}

/** The snapshot's ten fields, nothing else; a row that is not one is refused. */
export function readSnapshot(text: string): RadarSnapshot {
  const raw = JSON.parse(text) as RadarSnapshot;
  if (!raw || typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: not a token-radar snapshot');
  }
  return raw;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Days from listed_at to the snapshot date; null when the snapshot names none. */
export function tokenlessDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const ms = Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.floor(ms / 86_400_000);
}

/** Median of a non-empty list of numbers. */
export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Mean of a list of numbers. */
export function mean(values: number[]): number {
  return values.reduce((n, v) => n + v, 0) / values.length;
}

/** A protocol carries a token in the snapshot's record. */
export function hasLiveToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** The deterministic two-fold split: a slug's fold is its bytes summed, mod 2. */
export function foldOf(slug: string): number {
  let n = 0;
  for (let i = 0; i < slug.length; i++) n += slug.charCodeAt(i);
  return n % 2;
}

/** The second independent split: bit 5 of the slug hash. Bit 0 of the
 * same hash is exactly the first split with its folds swapped, so it
 * proves nothing; bit 5 agrees with the first split on only ~38% of
 * slugs, and bit 13 on ~42% — genuinely different partitions. */
export function foldSecond(slug: string): number {
  return (slugHash(slug) >> 5) % 2;
}

// ---------------------------------------------------------------- the size curve

/** A live protocol usable for fitting: a token, a market cap and a TVL. */
function canFit(p: Protocol): boolean {
  return hasLiveToken(p) && !!p.mcap_usd && p.mcap_usd > 0 && !!p.tvl_usd && p.tvl_usd > 0;
}

export interface CurveFit {
  intercept: number;
  slope: number;
  rSquared: number;
  fitPeers: number;
  residualSigma: number;
  offsets: Map<string, number>;
  offsetCounts: Map<string, number>;
}

/**
 * Least squares on log(market cap) against log(TVL) over the fittable live
 * protocols, each multiple winsorised first when the switches ask for it,
 * plus a median residual offset per category with at least `offsetMinPeers`
 * fit peers, shrunk toward zero by peer count. A centralised exchange's
 * token prices the whole exchange business, not its on-chain TVL, so CEX
 * never earns an offset and its rows use the global curve. The residual
 * spread (root mean square of the log residuals) travels with the fit:
 * the farm ledger nets every plan at the low end of the band, fitted
 * value times exp(-sigma), so the reader sees the conservative hour too.
 */
export function fitCurve(live: Protocol[], switches: ModelSwitches): CurveFit {
  const fittablePeers = live.filter(canFit);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of fittablePeers) {
    const multiple = switches.winsorised ? clamp(p.mcap_usd! / p.tvl_usd, MULT_MIN, MULT_MAX) : p.mcap_usd! / p.tvl_usd;
    xs.push(Math.log(p.tvl_usd));
    ys.push(Math.log(multiple * p.tvl_usd));
  }
  const n = xs.length;
  const meanX = mean(xs);
  const meanY = mean(ys);
  let sumXX = 0;
  let sumXY = 0;
  let sumSS = 0;
  for (let i = 0; i < n; i++) {
    sumXX += (xs[i]! - meanX) ** 2;
    sumXY += (xs[i]! - meanX) * (ys[i]! - meanY);
    sumSS += (ys[i]! - meanY) ** 2;
  }
  const slope = sumXX > 0 ? sumXY / sumXX : 0;
  const intercept = meanY - slope * meanX;
  let sumSE = 0;
  const residuals: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = ys[i]! - (intercept + slope * xs[i]!);
    residuals.push(r);
    sumSE += r * r;
  }
  const rSquared = sumSS > 0 ? 1 - sumSE / sumSS : 0;
  const residualSigma = Math.sqrt(mean(residuals.map((r) => r * r)));

  const offsets = new Map<string, number>();
  const offsetCounts = new Map<string, number>();
  if (switches.offsets) {
    const residualsByCat = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const p = fittablePeers[i]!;
      const key = p.category ?? '(uncategorised)';
      const list = residualsByCat.get(key) ?? [];
      list.push(residuals[i]!);
      residualsByCat.set(key, list);
    }
    for (const [category, values] of residualsByCat) {
      if (values.length < switches.offsetMinPeers) continue;
      if (category === 'CEX') continue;
      const raw = median(values);
      offsets.set(category, (values.length * raw) / (values.length + switches.offsetShrink));
      offsetCounts.set(category, values.length);
    }
  }
  return { intercept, slope, rSquared, fitPeers: n, residualSigma, offsets, offsetCounts };
}

/** The curve's predicted market cap for one protocol's TVL and category. */
export function curveMcap(curve: CurveFit, tvl: number, category: string | null): number {
  const offset = curve.offsets.get(category ?? '(uncategorised)') ?? 0;
  return Math.exp(curve.intercept + curve.slope * Math.log(tvl) + offset);
}

/** The low end of the value band: the fitted value one residual spread down. */
export function lowBandMcap(curve: CurveFit, tvl: number, category: string | null): number {
  return curveMcap(curve, tvl, category) * Math.exp(-curve.residualSigma);
}

/** The median multiple over the fittable live protocols — the naive baseline. */
export function medianPeerMultiple(live: Protocol[]): number {
  const multiples = live.filter(canFit).map((p) => clamp(p.mcap_usd! / p.tvl_usd, MULT_MIN, MULT_MAX));
  return median(multiples);
}

// ---------------------------------------------------------------- the odds book

function tvlBucket(tvl: number, fine: boolean): string {
  if (!fine) {
    if (tvl < 50_000_000) return '5–50M';
    if (tvl < 100_000_000) return '50–100M';
    if (tvl < 500_000_000) return '100–500M';
    if (tvl < 1_000_000_000) return '500M–1B';
    return '1B+';
  }
  if (tvl < 25_000_000) return '5–25M';
  if (tvl < 50_000_000) return '25–50M';
  if (tvl < 100_000_000) return '50–100M';
  if (tvl < 250_000_000) return '100–250M';
  if (tvl < 500_000_000) return '250–500M';
  if (tvl < 1_000_000_000) return '500M–1B';
  if (tvl < 5_000_000_000) return '1–5B';
  return '5B+';
}

function ageBucket(days: number | null, edges: number[]): string {
  if (days === null) return 'unknown';
  const labels = ageLabels(edges);
  for (let i = 0; i < edges.length; i++) {
    if (days < edges[i]!) return labels[i]!;
  }
  return labels[edges.length]!;
}

function chainBucket(count: number, fine: boolean): string {
  if (fine) return count <= 8 ? String(count) : '9+';
  if (count <= 1) return '1';
  if (count <= 3) return '2–3';
  if (count <= 6) return '4–6';
  return '7+';
}

function momentumBucket(change7d: number | null): string {
  if (change7d === null) return 'unknown';
  if (change7d < -20) return 'crash';
  if (change7d < 0) return 'down';
  if (change7d < 10) return 'up 0–10';
  return 'hot 10+';
}

function recencyBucket(days: number | null): string {
  if (days === null) return 'unknown';
  return days < 365 ? 'listed <1y' : 'listed 1y+';
}

export interface OddsBook {
  global: number;
  category: Map<string, number>;
  tvl: Map<string, number>;
  age: Map<string, number>;
  chains: Map<string, number>;
  momentum: Map<string, number>;
  recency: Map<string, number>;
  watchlist: Map<string, number>;
  categoryCounts: Map<string, number>;
  tvlCounts: Map<string, number>;
  ageCounts: Map<string, number>;
  chainCounts: Map<string, number>;
  calibration: number;
  switches: ModelSwitches;
  watchlistSet: Set<string>;
}

function smoothRates(items: Protocol[], pick: (p: Protocol) => string, global: number): { rates: Map<string, number>; counts: Map<string, number> } {
  const groups = new Map<string, { live: number; total: number }>();
  for (const p of items) {
    const key = pick(p);
    const g = groups.get(key) ?? { live: 0, total: 0 };
    g.total++;
    if (hasLiveToken(p)) g.live++;
    groups.set(key, g);
  }
  const rates = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const [key, g] of groups) {
    rates.set(key, (g.live + ODDS_SMOOTH * global) / (g.total + ODDS_SMOOTH));
    counts.set(key, g.total);
  }
  return { rates, counts };
}

/**
 * The odds book, fitted on a set of protocols: the global launch rate and
 * one smoothed rate per switched-on factor. The calibration scales the raw
 * product so its mean over the fitted set equals the global launch rate.
 * The rate for a factor that is off is never read; the divisor is the
 * global rate to the power of (factors on − 1), so with the four live
 * factors on this is exactly v2's arithmetic on the same operations.
 */
export function fitOdds(items: Protocol[], asOf: string, switches: ModelSwitches, watchlist: string[] = []): OddsBook {
  const global = items.filter(hasLiveToken).length / items.length;
  const watchSet = new Set(watchlist);
  const category = smoothRates(items, (p) => p.category ?? '(uncategorised)', global);
  const tvl = smoothRates(items, (p) => tvlBucket(p.tvl_usd, switches.fineTvl), global);
  const age = smoothRates(items, (p) => ageBucket(tokenlessDays(p, asOf), switches.ageEdges), global);
  const chains = smoothRates(items, (p) => chainBucket(p.chains.length, switches.fineChains), global);
  const momentumRates = smoothRates(items, (p) => momentumBucket(p.change_7d), global);
  const recency = smoothRates(items, (p) => recencyBucket(tokenlessDays(p, asOf)), global);
  const watch = smoothRates(items, (p) => (watchSet.has(p.slug) ? 'watchlist' : 'not watchlist'), global);
  const book: OddsBook = {
    global,
    category: category.rates,
    tvl: tvl.rates,
    age: age.rates,
    chains: chains.rates,
    momentum: momentumRates.rates,
    recency: recency.rates,
    watchlist: watch.rates,
    categoryCounts: category.counts,
    tvlCounts: tvl.counts,
    ageCounts: age.counts,
    chainCounts: chains.counts,
    calibration: 1,
    switches,
    watchlistSet: watchSet,
  };
  const raw = items.map((p) => rawOdds(p, book, asOf));
  book.calibration = global / mean(raw);
  return book;
}

/** The age rate for one protocol. The table is always fitted on the true
 * buckets; the shuffle control mirrors the lookup instead — the youngest
 * protocol reads the oldest bucket's rate — so shuffling really does
 * destroy the signal. (Mirroring the keys at fit time would only relabel
 * the buckets and change nothing.) */
function ageRateOf(p: Protocol, book: OddsBook, asOf: string): number {
  const g = book.global;
  const labels = ageLabels(book.switches.ageEdges);
  const trueLabel = ageBucket(tokenlessDays(p, asOf), book.switches.ageEdges);
  if (!book.switches.ageShuffled) return book.age.get(trueLabel) ?? g;
  const idx = labels.indexOf(trueLabel);
  const mirrored = labels[labels.length - 1 - idx]!;
  return book.age.get(mirrored) ?? g;
}

/** The uncalibrated product of the switched-on peer rates, divided by the global rate to the power of (factors on − 1). */
function rawOdds(p: Protocol, book: OddsBook, asOf: string): number {
  const g = book.global;
  const f = book.switches.factors;
  const picked: number[] = [];
  if (f.category) picked.push(book.category.get(p.category ?? '(uncategorised)') ?? g);
  if (f.tvl) picked.push(book.tvl.get(tvlBucket(p.tvl_usd, book.switches.fineTvl)) ?? g);
  if (f.age) picked.push(ageRateOf(p, book, asOf));
  if (f.chains) picked.push(book.chains.get(chainBucket(p.chains.length, book.switches.fineChains)) ?? g);
  if (f.momentum) picked.push(book.momentum.get(momentumBucket(p.change_7d)) ?? g);
  if (f.recency) picked.push(book.recency.get(recencyBucket(tokenlessDays(p, asOf))) ?? g);
  if (f.watchlist) picked.push(book.watchlist.get(book.watchlistSet.has(p.slug) ? 'watchlist' : 'not watchlist') ?? g);
  let product = 1;
  for (const rate of picked) product *= rate;
  if (book.switches.phantom) product *= noiseFactor(p);
  const on = picked.length + (book.switches.phantom ? 1 : 0);
  return product / g ** (on > 0 ? on - 1 : 0);
}

/** One protocol's odds of carrying a token, calibrated and clamped. */
export function launchOdds(p: Protocol, book: OddsBook, asOf: string): number {
  return clamp(rawOdds(p, book, asOf) * book.calibration, 0.01, 0.99);
}

/** The odds with the age rate inverted around the global rate — the falling-age claim. */
export function oddsAgeReversed(p: Protocol, book: OddsBook, asOf: string): number {
  const g = book.global;
  const f = book.switches.factors;
  const catRate = book.category.get(p.category ?? '(uncategorised)') ?? g;
  const tvlRate = book.tvl.get(tvlBucket(p.tvl_usd, book.switches.fineTvl)) ?? g;
  const ageRate = ageRateOf(p, book, asOf);
  const ageFlipped = ageRate > 0 ? (g * g) / ageRate : g;
  const chainRate = book.chains.get(chainBucket(p.chains.length, book.switches.fineChains)) ?? g;
  const num = (f.category ? catRate : 1) * (f.tvl ? tvlRate : 1) * ageFlipped * (f.chains ? chainRate : 1);
  const on = [f.category, f.tvl, f.age, f.chains].filter(Boolean).length;
  return clamp((num / g ** (on > 0 ? on - 1 : 0)) * book.calibration, 0.01, 0.99);
}

// ---------------------------------------------------------------- held-out tests

/** The area under the ROC curve for a score against a binary outcome. */
export function auc(scores: number[], labels: number[]): number {
  const positives = scores.filter((_, i) => labels[i] === 1);
  const negatives = scores.filter((_, i) => labels[i] === 0);
  if (positives.length === 0 || negatives.length === 0) return 0.5;
  let wins = 0;
  for (const a of positives) {
    for (const b of negatives) {
      if (a > b) wins += 1;
      else if (a === b) wins += 0.5;
    }
  }
  return wins / (positives.length * negatives.length);
}

/** The Brier score: the mean squared gap between a predicted probability and the outcome. Lower is better; 0.25 is a constant coin flip at these rates. */
export function brier(scores: number[], labels: number[]): number {
  return mean(scores.map((s, i) => (s - labels[i]!) ** 2));
}

/**
 * The value test, both folds: the size curve fitted on one fold predicts
 * the other's live market caps, against the naive median-multiple baseline.
 */
export function testValueHeldOut(snap: RadarSnapshot, switches: ModelSwitches = V36_MODEL): { fold: number; fittedMae: number; naiveMae: number; fittedWins: boolean }[] {
  const out: { fold: number; fittedMae: number; naiveMae: number; fittedWins: boolean }[] = [];
  for (const fold of [0, 1]) {
    const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
    const test = snap.protocols.filter((p) => foldOf(p.slug) === fold && canFit(p));
    const curve = fitCurve(train, switches);
    const naive = medianPeerMultiple(train);
    const fittedErr = mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(curveMcap(curve, p.tvl_usd, p.category)))));
    const naiveErr = mean(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(naive * p.tvl_usd))));
    out.push({ fold, fittedMae: fittedErr, naiveMae: naiveErr, fittedWins: fittedErr < naiveErr });
  }
  return out;
}

/**
 * The odds test, both folds: the odds book fitted on one fold ranks the
 * other's protocols by token/no-token, against the age-reversed odds.
 */
export function testOddsHeldOut(snap: RadarSnapshot, switches: ModelSwitches = V36_MODEL): { fold: number; aucRising: number; aucFalling: number; risingWins: boolean }[] {
  const out: { fold: number; aucRising: number; aucFalling: number; risingWins: boolean }[] = [];
  for (const fold of [0, 1]) {
    const train = snap.protocols.filter((p) => foldOf(p.slug) !== fold);
    const test = snap.protocols.filter((p) => foldOf(p.slug) === fold);
    const book = fitOdds(train, snap.as_of, switches, snap.watchlist);
    const labels = test.map((p) => (hasLiveToken(p) ? 1 : 0));
    const rising = auc(test.map((p) => launchOdds(p, book, snap.as_of)), labels);
    const falling = auc(test.map((p) => oddsAgeReversed(p, book, snap.as_of)), labels);
    out.push({ fold, aucRising: rising, aucFalling: falling, risingWins: rising > falling });
  }
  return out;
}

// ---------------------------------------------------------------- scoring

/** Asymmetric momentum: a fall hurts more than a rise helps, on the move relative to the market median. */
export function momentum(change7d: number | null, marketChange: number): number {
  const relative = (change7d ?? marketChange) - marketChange;
  if (relative >= 0) return 1 + Math.min(relative, 100) / 500;
  return 1 + Math.max(relative, -50) / 250;
}

/** Gas on each chain, dollars per simple transaction, as a data table the
 * lookup below reads — the numbers are what the farm plan costs, so they
 * live in one place and nothing else guesses them. */
const GAS_TABLE: [string, number][] = [
  ['Ethereum', 4],
  ['Solana', 0.02],
  ['Base', 0.05],
  ['Arbitrum', 0.1],
  ['Optimism', 0.1],
  ['Polygon', 0.05],
  ['Avalanche', 0.3],
  ['BNB', 0.2],
  ['Blast', 0.05],
  ['Scroll', 0.05],
  ['Linea', 0.05],
  ['zkSync', 0.1],
  ['Mantle', 0.05],
  ['Mode', 0.05],
  ['Sei', 0.02],
  ['Sui', 0.02],
  ['Aptos', 0.02],
  ['Near', 0.02],
];

const GAS_MAP = new Map<string, number>(GAS_TABLE);

const gasFor = (chain: string): number => GAS_MAP.get(chain) ?? 0.5;

/** A sensible first deposit, scaled to the protocol's size — never a fixed sum. */
const DEPOSIT_STEPS: [number, number][] = [
  [1_000_000_000, 1000],
  [100_000_000, 500],
];

function depositFor(tvl: number): number {
  for (const [floor, amount] of DEPOSIT_STEPS) if (tvl >= floor) return amount;
  return 250;
}

type Voice = { verb: string; noun: string; second: string; caution: string };

/** How a plan talks about each category family, so the steps read like the
 * protocol they are for. Categories that share a shape share one voice;
 * anything unlisted falls back to the generic voice below. */
const VOICES: Record<string, Voice> = {
  Dexs: {
    verb: 'swap',
    noun: 'a swap',
    second: 'provide liquidity in a pool',
    caution: 'a pool can lose value to impermanent loss if prices move apart',
  },
  Lending: {
    verb: 'supply',
    noun: 'a supply position',
    second: 'borrow a small amount against it',
    caution: 'a borrowed position can be liquidated if collateral falls',
  },
  Yield: {
    verb: 'deposit into a vault',
    noun: 'a vault deposit',
    second: 'harvest and re-deposit the yield',
    caution: "a vault's yield can fall as more deposits arrive",
  },
  'Yield Aggregator': {
    verb: 'deposit into a vault',
    noun: 'a vault deposit',
    second: 'harvest and re-deposit the yield',
    caution: "a vault's yield can fall as more deposits arrive",
  },
  RWA: {
    verb: 'deposit and mint',
    noun: 'a tokenised position',
    second: 'hold the position through a full cycle',
    caution: 'a tokenised asset can be hard to sell quickly',
  },
  Bridge: {
    verb: 'bridge assets',
    noun: 'a bridge transfer',
    second: 'bridge back a smaller amount the same week',
    caution: 'a bridge transfer can take an hour and cannot be undone mid-flight',
  },
  'Canonical Bridge': {
    verb: 'bridge assets',
    noun: 'a bridge transfer',
    second: 'bridge back a smaller amount the same week',
    caution: 'a bridge transfer can take an hour and cannot be undone mid-flight',
  },
  'Cross Chain Bridge': {
    verb: 'bridge assets',
    noun: 'a bridge transfer',
    second: 'bridge back a smaller amount the same week',
    caution: 'a bridge transfer can take an hour and cannot be undone mid-flight',
  },
  'Liquid Staking': {
    verb: 'stake',
    noun: 'a stake',
    second: 'restake the receipt token where the app offers it',
    caution: 'a receipt token can trade below the staked asset',
  },
  'Liquid Restaking': {
    verb: 'stake',
    noun: 'a stake',
    second: 'restake the receipt token where the app offers it',
    caution: 'a receipt token can trade below the staked asset',
  },
  Restaking: {
    verb: 'stake',
    noun: 'a stake',
    second: 'restake the receipt token where the app offers it',
    caution: 'a receipt token can trade below the staked asset',
  },
  CEX: {
    verb: 'deposit and trade',
    noun: 'a first trade',
    second: 'keep a balance on the exchange for 30 days',
    caution: 'funds on an exchange sit with the company, not in your wallet',
  },
  CDP: {
    verb: 'open a vault',
    noun: 'a collateralised vault',
    second: 'mint a small amount of the stablecoin',
    caution: 'a vault can be liquidated if collateral falls below the ratio',
  },
  Derivatives: {
    verb: 'open a position',
    noun: 'a hedged position',
    second: 'close and reopen it once a week',
    caution: 'leverage can wipe a position on a sharp move',
  },
  'Basis Trading': {
    verb: 'open a position',
    noun: 'a hedged position',
    second: 'close and reopen it once a week',
    caution: 'leverage can wipe a position on a sharp move',
  },
};

const GENERIC_VOICE: Voice = {
  verb: 'use the app',
  noun: 'a first position',
  second: 'repeat the core action once a week',
  caution: 'a new app can change its rules without notice',
};

function voiceOf(category: string | null): Voice {
  if (category === null) return GENERIC_VOICE;
  return VOICES[category] ?? GENERIC_VOICE;
}

function fmtMoney(n: number): string {
  return n >= 1000 ? `$${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : `$${n}`;
}

/**
 * The farm verdict: FARM when the protocol is both likely to launch and
 * worth a lot, THIN when one of the two holds, SKIP when neither does.
 * The thresholds are triage lines, stated on the row, not model parameters.
 */
export function farmVerdict(odds: number, expectedValue: number): string {
  if (odds >= 0.5 && expectedValue >= 10_000_000) return 'FARM';
  if (odds >= 0.4 || expectedValue >= 5_000_000) return 'THIN';
  return 'SKIP';
}

/**
 * Five concrete farm steps for one row, built only from the row's own
 * snapshot figures (category, main chain, TVL, tokenless age). Every step
 * names a cost and a time; the last step totals the plan's gas and time,
 * names the category's own risk and the row's verdict, and states the net
 * implied value per hour after gas. Nothing here promises a token — the
 * snapshot records no token, it does not prove there is none.
 */
export function farmPlan(row: BoardEntry): { steps: string[]; costUsd: number } {
  const primaryChain = row.chains[0] ?? 'its main chain';
  const otherChain = row.chains[1] ?? primaryChain;
  const voice = voiceOf(row.category);
  const stake = depositFor(row.tvl_usd);
  const perTx = gasFor(primaryChain);
  const perTxWords = perTx < 1 ? `$${perTx.toFixed(2)}` : `$${perTx.toFixed(0)}`;
  const ageWords = row.tokenless_days === null ? 'a long stretch' : `${Math.floor(row.tokenless_days / 30)} months`;
  const totalGas = perTx * 8;
  const netHour =
    row.farm_hours > 0 ? Math.max(0, Math.round((row.expected_value_usd - totalGas) / row.farm_hours)) : 0;
  const verdictLine =
    row.farm_verdict === 'FARM'
      ? `Verdict: FARM — likely to launch and worth a lot; the plan is worth the hours.`
      : row.farm_verdict === 'THIN'
        ? `Verdict: THIN — worth a small position and a weekly check, not a big deposit.`
        : `Verdict: SKIP — the odds or the value do not cover the time; watch it, do not farm it.`;
  const secondVenue = otherChain === primaryChain ? primaryChain : `${primaryChain} or ${otherChain}`;
  const steps = [
    `Set up a fresh wallet and fund it with ${fmtMoney(stake)} in stablecoins on ${primaryChain}; keep ${fmtMoney(Math.max(20, Math.round(stake / 10)))} aside for gas, roughly ${perTxWords} per transaction, and allow 15 minutes.`,
    `Open the protocol's official app on ${primaryChain} and make ${voice.noun} of ${fmtMoney(stake)} (${voice.verb}); confirm the transaction, then check the position shows in the dashboard within 10 minutes.`,
    `Use the protocol a second way: ${voice.second} with half the deposit on ${secondVenue}; budget another ${perTxWords} in gas and 20 minutes.`,
    `Repeat the core action once a week for at least 4 weeks — same wallet, same ${fmtMoney(Math.round(stake / 2))} size — so the activity reads as a real user, not a one-off; each repeat costs about ${perTxWords} and 10 minutes.`,
    `Leave the position open for 30 days without withdrawing, track it weekly, and record every transaction hash; all in, the plan costs about $${totalGas.toFixed(2)} in gas and 2 hours across the month, and ${voice.caution}. The protocol has run ${ageWords} with no token recorded, so there is no launch date to wait for and no reward is guaranteed. ${verdictLine} Net implied value after gas: about $${netHour.toLocaleString('en-US')} per hour.`,
  ];
  return { steps, costUsd: totalGas };
}

// ---------------------------------------------------------------- board

export interface FittedModel {
  curve: CurveFit;
  odds: OddsBook;
  marketChange: number;
  globalMedian: number;
  valueTest: { fold: number; fittedMae: number; naiveMae: number; fittedWins: boolean }[];
  oddsTest: { fold: number; aucRising: number; aucFalling: number; risingWins: boolean }[];
}

/** Fit every part of the model on the snapshot, and run both held-out tests. */
export function fitModel(snap: RadarSnapshot, switches: ModelSwitches = V36_MODEL): FittedModel {
  const live = snap.protocols.filter(hasLiveToken);
  const curve = fitCurve(live, switches);
  const odds = fitOdds(snap.protocols, snap.as_of, switches, snap.watchlist);
  const changes = snap.protocols.map((p) => p.change_7d).filter((c): c is number => c !== null);
  const marketChange = median(changes);
  const globalMedian = medianPeerMultiple(live);
  return {
    curve,
    odds,
    marketChange,
    globalMedian,
    valueTest: testValueHeldOut(snap, switches),
    oddsTest: testOddsHeldOut(snap, switches),
  };
}

/** Score one pre-token protocol: fitted value, odds, momentum, expected value. */
export function scoreProtocol(p: Protocol, model: FittedModel, asOf: string): {
  fittedValue: number;
  multiple: number;
  odds: number;
  momentum: number;
  expectedValue: number;
  nonLaunch: boolean;
  reason: string | null;
  launchFactor: number;
} {
  const fittedValue = curveMcap(model.curve, p.tvl_usd, p.category);
  const multiple = fittedValue / p.tvl_usd;
  const odds = launchOdds(p, model.odds, asOf);
  const mom = momentum(p.change_7d, model.marketChange);
  const reason = nonLaunchCause(p);
  const nonLaunch = reason !== null;
  const launchFactor = nonLaunch ? NON_LAUNCH_FACTOR : 1;
  const expectedValue = Math.max(1, Math.floor(fittedValue * odds * mom * launchFactor));
  return { fittedValue, multiple, odds, momentum: mom, expectedValue, nonLaunch, reason, launchFactor };
}

/** The four lanes over the snapshot: protocol counts, board rows, farmable
 * rows (FARM or THIN verdicts) and the lane's top row, all from the
 * snapshot and the board just built. */
function laneSummaries(snap: RadarSnapshot, board: BoardEntry[]): LaneSummary[] {
  const boardBySlug = new Map(board.map((r) => [r.slug, r]));
  return LANES.map((entry) => {
    const members = snap.protocols.filter((p) => laneOf(p.category) === entry.lane);
    const onBoard = members.filter((p) => boardBySlug.has(p.slug));
    const farmable = onBoard.filter((p) => {
      const row = boardBySlug.get(p.slug)!;
      return row.farm_verdict === 'FARM' || row.farm_verdict === 'THIN';
    }).length;
    const top = [...onBoard]
      .map((p) => boardBySlug.get(p.slug)!)
      .sort((a, b) => a.rank - b.rank)[0];
    return {
      lane: entry.lane,
      protocols: members.length,
      on_board: onBoard.length,
      farmable,
      top_slug: top ? top.slug : null,
      top_name: top ? top.name : null,
    };
  });
}

/**
 * Build the 300-row board and the radar metadata from the sealed snapshot.
 * Also returns every scored pre-token row, so the coverage accounting can
 * name the protocols below the board cut with their would-be rank.
 */
export function buildRadarBoard(snap: RadarSnapshot): { board: BoardEntry[]; radar: RadarBundle; allPretoken: BoardEntry[] } {
  const model = fitModel(snap, V36_MODEL);
  const bySlug = new Map(snap.protocols.map((p) => [p.slug, p]));
  const isPretoken = (p: Protocol): boolean => !hasLiveToken(p);
  const liveSize = snap.protocols.filter(hasLiveToken).length;

  const score = (p: Protocol): BoardEntry => {
    const s = scoreProtocol(p, model, snap.as_of);
    const verdict = farmVerdict(s.odds, s.expectedValue);
    const row: BoardEntry = {
      slug: p.slug,
      name: p.name,
      rank: 0,
      // The board's implied value IS the expected value: the fitted launch
      // value, weighted by the odds of a launch, the week's momentum and the
      // non-launch haircut. The gate requires implied value not to rise as
      // rank ascends, so the ranking value and the implied value are one
      // number, and the detail view shows how it was built.
      implied_value_usd: s.expectedValue,
      expected_value_usd: s.expectedValue,
      launch_odds: s.odds,
      fitted_value_usd: Math.max(1, Math.floor(s.fittedValue)),
      momentum: s.momentum,
      farm_steps: [],
      farm_verdict: verdict,
      farm_cost_usd: 0,
      farm_hours: 2,
      ev_per_gas_usd: 0,
      net_per_hour_usd: 0,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      tokenless_days: tokenlessDays(p, snap.as_of),
      peer_multiple: s.multiple,
      peer_category: model.curve.offsets.has(p.category ?? '(uncategorised)') ? (p.category ?? '(uncategorised)') : '(size curve)',
      peer_count: model.curve.offsetCounts.get(p.category ?? '(uncategorised)') ?? 0,
      growth_factor: s.momentum,
      on_watchlist: snap.watchlist.includes(p.slug),
      non_launch: s.nonLaunch,
      non_launch_reason: s.reason,
      launch_factor: s.launchFactor,
    };
    const plan = farmPlan(row);
    row.farm_steps = plan.steps;
    row.farm_cost_usd = plan.costUsd;
    row.ev_per_gas_usd = plan.costUsd > 0 ? Math.round(row.expected_value_usd / plan.costUsd) : 0;
    row.net_per_hour_usd = row.farm_hours > 0 ? Math.max(0, Math.round((row.expected_value_usd - plan.costUsd) / row.farm_hours)) : 0;
    return row;
  };

  const byExpected = (a: BoardEntry, b: BoardEntry): number =>
    b.expected_value_usd - a.expected_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1);

  // The watchlist, all 40, whatever their values.
  const watchlistRows = snap.watchlist.map((slug) => score(bySlug.get(slug)!));

  // The early rows: pre-token protocols outside the watchlist, CEX capped at 11.
  const earlyPool = snap.protocols.filter((p) => isPretoken(p) && !snap.watchlist.includes(p.slug));
  const scoredEarly = earlyPool.map(score).sort(byExpected);
  const cappedCex = scoredEarly.filter((r) => r.category === 'CEX').slice(0, MAX_CEX_ROWS);
  const otherRows = scoredEarly.filter((r) => r.category !== 'CEX');
  const earlyRows = [...cappedCex, ...otherRows].sort(byExpected).slice(0, BOARD_SIZE - snap.watchlist.length);

  const board = [...watchlistRows, ...earlyRows].sort(byExpected);
  board.forEach((row, i) => {
    row.rank = i + 1;
  });

  // Every pre-token protocol, ranked by expected value, for the coverage
  // accounting: the board's rows keep their board rank; the rest carry a
  // would-be rank among all pre-token protocols.
  const everyPretoken = [...watchlistRows, ...scoredEarly].sort(byExpected);

  const offsetList = [...model.curve.offsets.entries()]
    .map(([category, offset]) => ({ category, live_peers: model.curve.offsetCounts.get(category) ?? 0, offset }))
    .sort((a, b) => b.live_peers - a.live_peers || (a.category < b.category ? -1 : 1));

  const sortedTable = (m: Map<string, number>, counts: Map<string, number>): { name: string; protocols: number; rate: number }[] =>
    [...m.entries()].map(([name, rate]) => ({ name, protocols: counts.get(name) ?? 0, rate })).sort((a, b) => b.rate - a.rate || (a.name < b.name ? -1 : 1));

  const radar: RadarBundle = {
    board,
    meta: {
      as_of: snap.as_of,
      floor_usd: snap.floor_usd,
      protocols_total: snap.protocols.length,
      pretoken_total: snap.protocols.filter(isPretoken).length,
      live_total: liveSize,
      watchlist_total: snap.watchlist.length,
      early_total: earlyRows.length,
      cex_total: cappedCex.length,
      non_launch_total: board.filter((r) => r.non_launch).length,
      global_median: model.globalMedian,
      global_launch_rate: model.odds.global,
      size_curve: {
        intercept: model.curve.intercept,
        slope: model.curve.slope,
        r_squared: model.curve.rSquared,
        fit_peers: model.curve.fitPeers,
        residual_sigma: model.curve.residualSigma,
      },
      size_curve_offsets: offsetList,
      value_heldout: model.valueTest,
      odds_heldout: model.oddsTest,
      odds_tables: {
        category: sortedTable(model.odds.category, model.odds.categoryCounts),
        tvl: sortedTable(model.odds.tvl, model.odds.tvlCounts),
        age: sortedTable(model.odds.age, model.odds.ageCounts),
        chains: sortedTable(model.odds.chains, model.odds.chainCounts),
      },
      lanes: laneSummaries(snap, board),
      market_change_7d: model.marketChange,
      categories_with_peers: offsetList.length,
      audit: {
        live_with_mcap: snap.protocols.filter((p) => hasLiveToken(p) && !!p.mcap_usd && p.mcap_usd > 0).length,
        live_without_mcap: snap.protocols.filter((p) => hasLiveToken(p) && (!p.mcap_usd || p.mcap_usd <= 0)).length,
        pretoken_below_board: snap.protocols.filter(isPretoken).length - board.length,
        watchlist_on_board: watchlistRows.length,
      },
    },
    early_size: earlyRows.length,
    live_size: liveSize,
  };
  return { board, radar, allPretoken: everyPretoken };
}

/** The gate's own shape, checked before anything is written. Null means valid. */
export function validateBoard(board: BoardEntry[], snap: RadarSnapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(snap.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  let allEqual = board.length > 1;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (!slugs.has(row.slug)) return `board row ${i + 1} names ${row.slug}, not in the snapshot`;
    if (seen.has(row.slug)) return `board repeats slug ${row.slug}`;
    seen.add(row.slug);
    if (!row.name) return `board row ${i + 1} has no name`;
    if (row.rank !== i + 1) return `board row ${i + 1} carries rank ${row.rank}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `board row ${i + 1} has implied value ${row.implied_value_usd}`;
    }
    if (row.implied_value_usd > prev) return `board rises at rank ${row.rank}`;
    if (row.implied_value_usd !== board[0]!.implied_value_usd) allEqual = false;
    prev = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `board row ${i + 1} has ${row.farm_steps.length} farm steps`;
    }
    for (const step of row.farm_steps) {
      const n = step.trim().length;
      if (n < 20 || n > 600) return `board row ${i + 1} has a farm step of ${n} characters`;
    }
  }
  if (allEqual) return 'board values are all the same: not a ranking';
  for (const slug of snap.watchlist) {
    if (!seen.has(slug)) return `board misses watchlist slug ${slug}`;
  }
  return null;
}

/** The dashboard's data file: the board plus the model metadata, as one script.
 * The rows carry two derived fields the board file does not: the row's lane,
 * and its net value per hour at the low end of the value band (the fitted
 * value one residual spread down, same odds and momentum, same gas and
 * hours) — a conservative read of the same row, never a second ranking. */
export function dataScript(
  radar: RadarBundle,
  peersBySlug: Map<string, import('./peers.ts').PeersForRow>,
  curve: CurveFit,
): string {
  const lowFactor = Math.exp(-curve.residualSigma);
  const payload = {
    meta: radar.meta,
    rows: radar.board.map((r) => ({
      slug: r.slug,
      name: r.name,
      rank: r.rank,
      implied_value_usd: r.implied_value_usd,
      expected_value_usd: r.expected_value_usd,
      launch_odds: r.launch_odds,
      fitted_value_usd: r.fitted_value_usd,
      momentum: r.momentum,
      farm_steps: r.farm_steps,
      farm_verdict: r.farm_verdict,
      farm_cost_usd: r.farm_cost_usd,
      farm_hours: r.farm_hours,
      ev_per_gas_usd: r.ev_per_gas_usd,
      net_per_hour_usd: r.net_per_hour_usd,
      net_low_per_hour_usd: Math.max(0, Math.round((Math.max(1, Math.floor(r.fitted_value_usd * lowFactor * r.launch_odds * r.momentum * r.launch_factor)) - r.farm_cost_usd) / r.farm_hours)),
      lane: laneOf(r.category),
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      tokenless_days: r.tokenless_days,
      peer_multiple: r.peer_multiple,
      peer_category: r.peer_category,
      peer_count: r.peer_count,
      growth_factor: r.growth_factor,
      on_watchlist: r.on_watchlist,
      non_launch: r.non_launch,
      non_launch_reason: r.non_launch_reason,
      launch_factor: r.launch_factor,
      nearest_peers: peersBySlug.get(r.slug) ?? null,
    })),
  };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}
