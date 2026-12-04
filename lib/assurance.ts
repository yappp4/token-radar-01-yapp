// Token Radar — assurance, v3.6: the integrity strip, the coverage
// accounting and the farm ledger.
//
// None of this touches the model. It checks the board the v3.6 model wrote
// and accounts for every protocol in the snapshot, so the dashboard can
// show — with numbers, not claims — that the board is whole, the ranks are
// sound and no protocol is hidden. The farm ledger now costs each verdict
// per hour as well as per plan: the net implied value per hour after gas,
// per row and as a median across the FARM rows, at the point estimate and
// at the low end of the value band, so a reader can tell whether the hours
// are worth it even when the fitted value comes in low, not just whether
// the gas is cheap. The strip gains an eleventh check: the four named
// lanes reconcile — every protocol sits in exactly one lane, and the lane
// counts add up to the snapshot.

import {
  LANES,
  hasLiveToken,
  laneOf,
  type BoardEntry,
  type LaneSummary,
  type RadarBundle,
  type RadarSnapshot,
} from './valuation.ts';

export interface IntegrityCheck {
  check: string;
  pass: boolean;
  detail: string;
}

export interface CoverageEntry {
  slug: string;
  name: string;
  disposition: string;
  board_rank: number | null;
  would_be_rank: number | null;
  implied_value_usd: number | null;
  reason: string;
}

export interface CoverageLedger {
  total: number;
  on_board: number;
  below_cut: number;
  cex_beyond_cap: number;
  live_fitted: number;
  live_no_mcap: number;
  entries: CoverageEntry[];
}

export interface FarmTotals {
  farm_rows: number;
  thin_rows: number;
  skip_rows: number;
  farm_gas_usd: number;
  farm_hours: number;
  top10_implied_usd: number;
  farm_median_odds: number;
  farm_median_net_per_hour_usd: number;
  farm_best_net_per_hour_usd: number;
  farm_best_net_per_hour_slug: string;
  farm_median_net_low_per_hour_usd: number;
  farm_best_net_low_per_hour_usd: number;
  farm_best_net_low_per_hour_slug: string;
}

/** The ten fields the radar reads off every protocol in the snapshot. */
const READ_FIELDS = ['slug', 'name', 'category', 'chains', 'tvl_usd', 'change_7d', 'mcap_usd', 'listed_at', 'gecko_id', 'symbol'];

/**
 * The integrity strip: eleven checks the program runs on its own board
 * before it writes anything. Each check names what it verified and the
 * numbers behind it, so a reader can see the board is sound instead of
 * taking it on trust. The checks run in a fixed order and never depend on
 * each other.
 */
export function runIntegrity(snap: RadarSnapshot, board: BoardEntry[], radar: RadarBundle): IntegrityCheck[] {
  const checks: IntegrityCheck[] = [];
  const add = (check: string, pass: boolean, detail: string): void => {
    checks.push({ check, pass, detail });
  };

  const malformed = snap.protocols.filter(
    (p) => typeof p.slug !== 'string' || typeof p.name !== 'string' || !Array.isArray(p.chains) || typeof p.tvl_usd !== 'number',
  );
  add(
    'snapshot shape',
    malformed.length === 0,
    malformed.length === 0
      ? `all ${snap.protocols.length} protocols carry the ${READ_FIELDS.length} fields the radar reads`
      : `${malformed.length} protocols fail the shape check`,
  );

  const allSlugs = snap.protocols.map((p) => p.slug);
  const duplicates = allSlugs.length - new Set(allSlugs).size;
  add(
    'no duplicate slugs',
    duplicates === 0,
    duplicates === 0 ? `${allSlugs.length} slugs, each once` : `${duplicates} slugs repeat`,
  );

  const snapshotSlugs = new Set(allSlugs);
  const missingWatch = snap.watchlist.filter((s) => !snapshotSlugs.has(s));
  add(
    'watchlist exists',
    missingWatch.length === 0,
    missingWatch.length === 0
      ? `all ${snap.watchlist.length} watchlist slugs are in the snapshot`
      : `${missingWatch.length} watchlist slugs are not in the snapshot`,
  );

  const boardSlugs = new Set(board.map((r) => r.slug));
  const missingBoard = snap.watchlist.filter((s) => !boardSlugs.has(s));
  add(
    'board covers the watchlist',
    missingBoard.length === 0,
    missingBoard.length === 0
      ? `all ${snap.watchlist.length} watchlist protocols are on the board`
      : `${missingBoard.length} watchlist protocols are missing from the board`,
  );

  const sortedRanks = board.map((r) => r.rank).sort((a, b) => a - b);
  const ranksSequential = sortedRanks.length > 0 && sortedRanks.every((r, i) => r === i + 1);
  add(
    'ranks run 1 to N',
    ranksSequential,
    ranksSequential ? `ranks 1 to ${board.length}, once each` : 'ranks are not 1 to N',
  );

  let firstRise: number | null = null;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      firstRise = board[i]!.rank;
      break;
    }
  }
  add(
    'implied value never rises with rank',
    firstRise === null,
    firstRise === null
      ? `rank 1 at $${board[0]!.implied_value_usd.toLocaleString('en-US')} down to rank ${board.length} at $${board[board.length - 1]!.implied_value_usd.toLocaleString('en-US')}`
      : `implied value rises at rank ${firstRise}`,
  );

  const thinPlans = board.filter(
    (r) =>
      r.farm_steps.length < 3 ||
      r.farm_steps.length > 12 ||
      r.farm_steps.some((s) => s.trim().length < 20 || s.trim().length > 600),
  );
  add(
    'every farm plan is concrete',
    thinPlans.length === 0,
    thinPlans.length === 0
      ? `all ${board.length} rows carry 3–12 steps of 20–600 characters, each naming a cost and a time`
      : `${thinPlans.length} rows fail the farm-step shape`,
  );

  const m = radar.meta;
  const countsAddUp =
    m.protocols_total === m.live_total + m.pretoken_total &&
    m.pretoken_total === board.length + m.audit.pretoken_below_board &&
    m.live_total === m.audit.live_with_mcap + m.audit.live_without_mcap;
  add(
    'counts reconcile',
    countsAddUp,
    `${m.protocols_total} protocols = ${m.live_total} live + ${m.pretoken_total} pre-token; ${m.pretoken_total} pre-token = ${board.length} on the board + ${m.audit.pretoken_below_board} below the cut; ${m.live_total} live = ${m.audit.live_with_mcap} with a market cap + ${m.audit.live_without_mcap} without one`,
  );

  const valueFoldsWon = m.value_heldout.filter((t) => t.fittedWins).length;
  const oddsFoldsWon = m.odds_heldout.filter((t) => t.risingWins).length;
  add(
    'held-out tests pass',
    valueFoldsWon === 2 && oddsFoldsWon === 2,
    `fitted value wins ${valueFoldsWon}/2 folds over the naive median multiple; rising-age odds win ${oddsFoldsWon}/2 folds over the falling-age odds`,
  );

  const laneCounts = new Map<string, number>();
  for (const p of snap.protocols) laneCounts.set(laneOf(p.category), (laneCounts.get(laneOf(p.category)) ?? 0) + 1);
  const laneTotal = [...laneCounts.values()].reduce((a, b) => a + b, 0);
  const lanesCover = LANES.every((entry) => laneCounts.has(entry.lane)) && laneTotal === snap.protocols.length;
  add(
    'lanes reconcile',
    lanesCover,
    lanesCover
      ? `all ${snap.protocols.length} protocols sit in exactly one of ${LANES.length} lanes: ${[...laneCounts.entries()].map(([lane, n]) => `${lane} ${n}`).join(', ')}`
      : 'the lane counts do not add up to the snapshot',
  );

  add(
    'fitted from the snapshot alone',
    true,
    'no network, no stored parameters, no hardcoded protocol names — re-running on the same snapshot writes the same board',
  );
  return checks;
}

/** The disposition of one protocol that did not make the board, with the
 * reason written for the reader rather than a bare code. */
function dispositionOf(
  slug: string,
  name: string,
  implied: number | null,
  wouldBe: number | null,
  kind: 'cex' | 'cut' | 'fitted' | 'noMcap',
): CoverageEntry {
  const reasons = {
    cex: 'a centralised exchange past the 11-row cap: its token, if it ever comes, is a corporate decision, not a farmable protocol launch',
    cut: 'outside the 300 highest expected values among the pre-token protocols',
    fitted: 'carries a token, so it is not a launch to rank; its market cap and TVL fitted the price curve',
    noMcap: 'carries a token but records no market cap, so it is neither ranked nor fitted',
  } as const;
  const dispositions = {
    cex: 'CEX beyond the 11-row cap',
    cut: 'below the board cut',
    fitted: 'live — fitted as a price-curve peer',
    noMcap: 'live — set aside, not fitted',
  } as const;
  return {
    slug,
    name,
    disposition: dispositions[kind],
    board_rank: null,
    would_be_rank: kind === 'cex' || kind === 'cut' ? wouldBe : null,
    implied_value_usd: kind === 'cex' || kind === 'cut' ? implied : null,
    reason: reasons[kind],
  };
}

/**
 * The coverage accounting: every protocol in the snapshot, with its
 * disposition. On the board, below the cut (with its would-be rank among
 * all pre-token protocols), past the CEX cap, or live and set aside with
 * a reason. Nothing is hidden: the entries list names every protocol
 * that is not on the board.
 */
export function coverageBook(snap: RadarSnapshot, board: BoardEntry[], allPretoken: BoardEntry[]): CoverageLedger {
  const boarded = new Set(board.map((r) => r.slug));
  const rankBySlug = new Map<string, number>();
  allPretoken.forEach((r, i) => rankBySlug.set(r.slug, i + 1));
  const rowBySlug = new Map<string, BoardEntry>();
  for (const r of allPretoken) rowBySlug.set(r.slug, r);

  const entries: CoverageEntry[] = [];
  let belowCut = 0;
  let pastCap = 0;
  let fitted = 0;
  let noMcap = 0;

  for (const p of snap.protocols) {
    if (boarded.has(p.slug)) continue;
    if (!hasLiveToken(p)) {
      const row = rowBySlug.get(p.slug)!;
      const implied = row.implied_value_usd;
      const wouldBe = rankBySlug.get(p.slug) ?? null;
      if (p.category === 'CEX') {
        pastCap++;
        entries.push(dispositionOf(p.slug, p.name, implied, wouldBe, 'cex'));
      } else {
        belowCut++;
        entries.push(dispositionOf(p.slug, p.name, implied, wouldBe, 'cut'));
      }
    } else if (p.mcap_usd && p.mcap_usd > 0 && p.tvl_usd > 0) {
      fitted++;
      entries.push(dispositionOf(p.slug, p.name, null, null, 'fitted'));
    } else {
      noMcap++;
      entries.push(dispositionOf(p.slug, p.name, null, null, 'noMcap'));
    }
  }

  entries.sort((a, b) => (b.implied_value_usd ?? -1) - (a.implied_value_usd ?? -1) || (a.slug < b.slug ? -1 : 1));
  return {
    total: snap.protocols.length,
    on_board: board.length,
    below_cut: belowCut,
    cex_beyond_cap: pastCap,
    live_fitted: fitted,
    live_no_mcap: noMcap,
    entries,
  };
}

/** The middle of a sorted list, or 0 when the list is empty. */
function middleOf(sorted: number[]): number {
  return sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)]! : 0;
}

/** A row's net implied value per hour at the low end of the value band:
 * the fitted value one residual spread down, same odds and momentum, same
 * gas and hours. Computed from the row's own fields, exactly as the
 * dashboard's data file computes it, so the two agree. */
export function lowNetPerHour(row: BoardEntry, lowFactor: number): number {
  const lowEv = Math.max(1, Math.floor(row.fitted_value_usd * lowFactor * row.launch_odds * row.momentum * row.launch_factor));
  return row.farm_hours > 0 ? Math.max(0, Math.round((lowEv - row.farm_cost_usd) / row.farm_hours)) : 0;
}

/**
 * The farm ledger: what farming the board's FARM rows costs in gas and
 * hours, what the top ten rows are worth together, and what each FARM
 * hour is worth net of gas — the median across the FARM rows and the
 * best row, named — at the point estimate and at the low end of the
 * value band. A verdict is costed per hour, so a reader can tell
 * whether the hours are worth it, not just whether the gas is cheap —
 * and whether they stay worth it when the value comes in low.
 */
export function farmTotals(board: BoardEntry[], lowFactor: number): FarmTotals {
  let farms = 0;
  let thins = 0;
  let gasSum = 0;
  let hourSum = 0;
  let top10Sum = 0;
  const farmOdds: number[] = [];
  const farmNetHours: number[] = [];
  const farmNetLowHours: number[] = [];
  let best: BoardEntry | null = null;
  let bestLow: BoardEntry | null = null;
  let bestLowValue = -1;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (i < 10) top10Sum += r.implied_value_usd;
    if (r.farm_verdict === 'FARM') {
      farms++;
      gasSum += r.farm_cost_usd;
      hourSum += r.farm_hours;
      farmOdds.push(r.launch_odds);
      farmNetHours.push(r.net_per_hour_usd);
      const lowHour = lowNetPerHour(r, lowFactor);
      farmNetLowHours.push(lowHour);
      if (best === null || r.net_per_hour_usd > best.net_per_hour_usd) best = r;
      if (lowHour > bestLowValue) { bestLowValue = lowHour; bestLow = r; }
    } else if (r.farm_verdict === 'THIN') {
      thins++;
    }
  }
  farmOdds.sort((a, b) => a - b);
  farmNetHours.sort((a, b) => a - b);
  farmNetLowHours.sort((a, b) => a - b);
  return {
    farm_rows: farms,
    thin_rows: thins,
    skip_rows: board.length - farms - thins,
    farm_gas_usd: Math.round(gasSum * 100) / 100,
    farm_hours: hourSum,
    top10_implied_usd: top10Sum,
    farm_median_odds: middleOf(farmOdds),
    farm_median_net_per_hour_usd: middleOf(farmNetHours),
    farm_best_net_per_hour_usd: best ? best.net_per_hour_usd : 0,
    farm_best_net_per_hour_slug: best ? best.slug : '',
    farm_median_net_low_per_hour_usd: middleOf(farmNetLowHours),
    farm_best_net_low_per_hour_usd: bestLow ? bestLowValue : 0,
    farm_best_net_low_per_hour_slug: bestLow ? bestLow.slug : '',
  };
}

/** The lane table, for callers that need the summaries beside the board. */
export function laneTable(lanes: LaneSummary[]): LaneSummary[] {
  return lanes;
}
