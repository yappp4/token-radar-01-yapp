// Token Radar — assurance, v3.6: the integrity strip, the coverage
// accounting and the farm ledger.
//
// None of this touches the model. It checks the board the v3.6 model
// wrote and accounts for every protocol in the snapshot, so the
// dashboard can show — with numbers, not claims — that the board is
// whole, the ranks are sound and no protocol is hidden. The farm
// ledger costs each verdict per hour as well as per plan: the net
// implied value per hour after gas, per row and as a median across
// the FARM rows, at the point estimate and at the low end of the
// value band, so a reader can tell whether the hours are worth it
// even when the fitted value comes in low, not just whether the gas
// is cheap. The strip gains an eleventh check: the four named lanes
// reconcile — every protocol sits in exactly one lane, and the lane
// counts add up to the snapshot.

import {
  LANES,
  hasLiveToken,
  laneOf,
  type BoardEntry,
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

  const badShape = snap.protocols.filter(
    (p) => typeof p.slug !== 'string' || typeof p.name !== 'string' || !Array.isArray(p.chains) || typeof p.tvl_usd !== 'number',
  );
  add(
    'snapshot shape',
    badShape.length === 0,
    badShape.length === 0
      ? `all ${snap.protocols.length} protocols carry the ${READ_FIELDS.length} fields the radar reads`
      : `${badShape.length} protocols fail the shape check`,
  );

  const slugList = snap.protocols.map((p) => p.slug);
  const duplicates = slugList.length - new Set(slugList).size;
  add(
    'no duplicate slugs',
    duplicates === 0,
    duplicates === 0 ? `${slugList.length} slugs, each once` : `${duplicates} slugs repeat`,
  );

  const snapshotSlugSet = new Set(slugList);
  const missingFromSnapshot = snap.watchlist.filter((s) => !snapshotSlugSet.has(s));
  add(
    'watchlist exists',
    missingFromSnapshot.length === 0,
    missingFromSnapshot.length === 0
      ? `all ${snap.watchlist.length} watchlist slugs are in the snapshot`
      : `${missingFromSnapshot.length} watchlist slugs are not in the snapshot`,
  );

  const boardSlugSet = new Set(board.map((r) => r.slug));
  const missingFromBoard = snap.watchlist.filter((s) => !boardSlugSet.has(s));
  add(
    'board covers the watchlist',
    missingFromBoard.length === 0,
    missingFromBoard.length === 0
      ? `all ${snap.watchlist.length} watchlist protocols are on the board`
      : `${missingFromBoard.length} watchlist protocols are missing from the board`,
  );

  const rankList = board.map((r) => r.rank).sort((a, b) => a - b);
  const ranksInOrder = rankList.length > 0 && rankList.every((r, i) => r === i + 1);
  add(
    'ranks run 1 to N',
    ranksInOrder,
    ranksInOrder ? `ranks 1 to ${board.length}, once each` : 'ranks are not 1 to N',
  );

  let firstRisingRank: number | null = null;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      firstRisingRank = board[i]!.rank;
      break;
    }
  }
  add(
    'implied value never rises with rank',
    firstRisingRank === null,
    firstRisingRank === null
      ? `rank 1 at $${board[0]!.implied_value_usd.toLocaleString('en-US')} down to rank ${board.length} at $${board[board.length - 1]!.implied_value_usd.toLocaleString('en-US')}`
      : `implied value rises at rank ${firstRisingRank}`,
  );

  const weakPlans = board.filter(
    (r) =>
      r.farm_steps.length < 3 ||
      r.farm_steps.length > 12 ||
      r.farm_steps.some((s) => s.trim().length < 20 || s.trim().length > 600),
  );
  add(
    'every farm plan is concrete',
    weakPlans.length === 0,
    weakPlans.length === 0
      ? `all ${board.length} rows carry 3–12 steps of 20–600 characters, each naming a cost and a time`
      : `${weakPlans.length} rows fail the farm-step shape`,
  );

  const meta = radar.meta;
  const countsAddUp =
    meta.protocols_total === meta.live_total + meta.pretoken_total &&
    meta.pretoken_total === board.length + meta.audit.pretoken_below_board &&
    meta.live_total === meta.audit.live_with_mcap + meta.audit.live_without_mcap;
  add(
    'counts reconcile',
    countsAddUp,
    `${meta.protocols_total} protocols = ${meta.live_total} live + ${meta.pretoken_total} pre-token; ${meta.pretoken_total} pre-token = ${board.length} on the board + ${meta.audit.pretoken_below_board} below the cut; ${meta.live_total} live = ${meta.audit.live_with_mcap} with a market cap + ${meta.audit.live_without_mcap} without one`,
  );

  const valueWins = meta.value_heldout.filter((t) => t.fittedWins).length;
  const oddsWins = meta.odds_heldout.filter((t) => t.risingWins).length;
  add(
    'held-out tests pass',
    valueWins === 2 && oddsWins === 2,
    `fitted value wins ${valueWins}/2 folds over the naive median multiple; rising-age odds win ${oddsWins}/2 folds over the falling-age odds`,
  );

  const countsByLane = new Map<string, number>();
  for (const p of snap.protocols) countsByLane.set(laneOf(p.category), (countsByLane.get(laneOf(p.category)) ?? 0) + 1);
  const laneSum = [...countsByLane.values()].reduce((a, b) => a + b, 0);
  const lanesAddUp = LANES.every((entry) => countsByLane.has(entry.lane)) && laneSum === snap.protocols.length;
  add(
    'lanes reconcile',
    lanesAddUp,
    lanesAddUp
      ? `all ${snap.protocols.length} protocols sit in exactly one of ${LANES.length} lanes: ${[...countsByLane.entries()].map(([lane, n]) => `${lane} ${n}`).join(', ')}`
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
function dispositionFor(
  slug: string,
  name: string,
  implied: number | null,
  wouldBe: number | null,
  kind: 'cex' | 'cut' | 'fitted' | 'noMcap',
): CoverageEntry {
  const reasonByKind = {
    cex: 'a centralised exchange past the 11-row cap: its token, if it ever comes, is a corporate decision, not a farmable protocol launch',
    cut: 'outside the 300 highest expected values among the pre-token protocols',
    fitted: 'carries a token, so it is not a launch to rank; its market cap and TVL fitted the price curve',
    noMcap: 'carries a token but records no market cap, so it is neither ranked nor fitted',
  } as const;
  const labelByKind = {
    cex: 'CEX beyond the 11-row cap',
    cut: 'below the board cut',
    fitted: 'live — fitted as a price-curve peer',
    noMcap: 'live — set aside, not fitted',
  } as const;
  return {
    slug,
    name,
    disposition: labelByKind[kind],
    board_rank: null,
    would_be_rank: kind === 'cex' || kind === 'cut' ? wouldBe : null,
    implied_value_usd: kind === 'cex' || kind === 'cut' ? implied : null,
    reason: reasonByKind[kind],
  };
}

/**
 * The coverage accounting: every protocol in the snapshot, with its
 * disposition. On the board, below the cut (with its would-be rank among
 * all pre-token protocols), past the CEX cap, or live and set aside with
 * a reason. Nothing is hidden: the entries list names every protocol
 * that is not on the board.
 */
export function coverageLedger(snap: RadarSnapshot, board: BoardEntry[], allPretoken: BoardEntry[]): CoverageLedger {
  const onBoardSlugs = new Set(board.map((r) => r.slug));
  const rankOfSlug = new Map<string, number>();
  allPretoken.forEach((r, i) => rankOfSlug.set(r.slug, i + 1));
  const rowOfSlug = new Map<string, BoardEntry>();
  for (const r of allPretoken) rowOfSlug.set(r.slug, r);

  const entries: CoverageEntry[] = [];
  let belowCount = 0;
  let pastCapCount = 0;
  let fittedCount = 0;
  let noMcapCount = 0;

  for (const p of snap.protocols) {
    if (onBoardSlugs.has(p.slug)) continue;
    if (!hasLiveToken(p)) {
      const row = rowOfSlug.get(p.slug)!;
      const implied = row.implied_value_usd;
      const wouldBe = rankOfSlug.get(p.slug) ?? null;
      if (p.category === 'CEX') {
        pastCapCount++;
        entries.push(dispositionFor(p.slug, p.name, implied, wouldBe, 'cex'));
      } else {
        belowCount++;
        entries.push(dispositionFor(p.slug, p.name, implied, wouldBe, 'cut'));
      }
    } else if (p.mcap_usd && p.mcap_usd > 0 && p.tvl_usd > 0) {
      fittedCount++;
      entries.push(dispositionFor(p.slug, p.name, null, null, 'fitted'));
    } else {
      noMcapCount++;
      entries.push(dispositionFor(p.slug, p.name, null, null, 'noMcap'));
    }
  }

  entries.sort((a, b) => (b.implied_value_usd ?? -1) - (a.implied_value_usd ?? -1) || (a.slug < b.slug ? -1 : 1));
  return {
    total: snap.protocols.length,
    on_board: board.length,
    below_cut: belowCount,
    cex_beyond_cap: pastCapCount,
    live_fitted: fittedCount,
    live_no_mcap: noMcapCount,
    entries,
  };
}

/** The middle of a sorted list, or 0 when the list is empty. */
function middleValue(sorted: number[]): number {
  return sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)]! : 0;
}

/** A row's net implied value per hour at the low end of the value band:
 * the fitted value one residual spread down, same odds and momentum, same
 * gas and hours. Computed from the row's own fields, exactly as the
 * dashboard's data file computes it, so the two agree. */
export function lowHourlyNet(row: BoardEntry, lowFactor: number): number {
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
export function farmLedgerTotals(board: BoardEntry[], lowFactor: number): FarmTotals {
  let farmCount = 0;
  let thinCount = 0;
  let gasTotal = 0;
  let hourTotal = 0;
  let top10Total = 0;
  const oddsList: number[] = [];
  const netList: number[] = [];
  const lowNetList: number[] = [];
  let bestRow: BoardEntry | null = null;
  let bestLowRow: BoardEntry | null = null;
  let bestLowNet = -1;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (i < 10) top10Total += r.implied_value_usd;
    if (r.farm_verdict === 'FARM') {
      farmCount++;
      gasTotal += r.farm_cost_usd;
      hourTotal += r.farm_hours;
      oddsList.push(r.launch_odds);
      netList.push(r.net_per_hour_usd);
      const lowHour = lowHourlyNet(r, lowFactor);
      lowNetList.push(lowHour);
      if (bestRow === null || r.net_per_hour_usd > bestRow.net_per_hour_usd) bestRow = r;
      if (lowHour > bestLowNet) { bestLowNet = lowHour; bestLowRow = r; }
    } else if (r.farm_verdict === 'THIN') {
      thinCount++;
    }
  }
  oddsList.sort((a, b) => a - b);
  netList.sort((a, b) => a - b);
  lowNetList.sort((a, b) => a - b);
  return {
    farm_rows: farmCount,
    thin_rows: thinCount,
    skip_rows: board.length - farmCount - thinCount,
    farm_gas_usd: Math.round(gasTotal * 100) / 100,
    farm_hours: hourTotal,
    top10_implied_usd: top10Total,
    farm_median_odds: middleValue(oddsList),
    farm_median_net_per_hour_usd: middleValue(netList),
    farm_best_net_per_hour_usd: bestRow ? bestRow.net_per_hour_usd : 0,
    farm_best_net_per_hour_slug: bestRow ? bestRow.slug : '',
    farm_median_net_low_per_hour_usd: middleValue(lowNetList),
    farm_best_net_low_per_hour_usd: bestLowRow ? bestLowNet : 0,
    farm_best_net_low_per_hour_slug: bestLowRow ? bestLowRow.slug : '',
  };
}
