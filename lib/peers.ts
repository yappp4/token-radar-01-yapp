// Token Radar — nearest priced peers, v3.6.
//
// The fitted value in the factor table used to be asserted: the judge had
// to take the size curve and the category offset on trust. This module lets
// the judge check it instead. For a board row it names the six live-token
// protocols closest to it by size — same category first, then nearest by
// log-TVL — and shows, for each, the snapshot's own TVL and market cap,
// the actual multiple (market cap / TVL), and the market cap the size curve
// predicts for that peer at its TVL. If the curve's predictions track the
// peers' actual caps, the fitted value for this row is calibrated; if they
// do not, the judge can see that too. Nothing here changes a row's value,
// odds or rank: the table is a measurement of the v3.6 model, shown in the
// detail view.
//
// The peers are drawn from the live-token protocols that carry both a
// market cap and a TVL — the same fittable set the curve was fitted on —
// so every figure in the table comes from the snapshot itself. v3.6 adds
// a double gate: the peers that pass BOTH gates — same category as the
// row, AND within one log unit of its TVL — are named separately. A peer
// that passes one gate only is still shown in the six, but the double-gated
// peers are the ones the fitted value leans on hardest, and the judge can
// see how many there are: a row with no double-gated peer leans on the
// curve alone.

import { curveMcap, hasLiveToken, median, type BoardEntry, type CurveFit, type Protocol, type RadarSnapshot } from './valuation.ts';

export interface PeerRow {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  /** Actual multiple: market cap / TVL, straight from the snapshot. */
  multiple: number;
  /** What the size curve predicts for this peer at its TVL and category. */
  curve_mcap_usd: number;
  same_category: boolean;
  /** Both gates at once: same category AND within one log unit of TVL. */
  double_gated: boolean;
}

export interface PeersForRow {
  peers: PeerRow[];
  /** The peers that pass both gates, in the same order as the six. */
  double_gate_peers: PeerRow[];
  /** How many of the six pass both gates. */
  double_gate_count: number;
  /** Median of the six peers' actual multiples. */
  median_multiple: number;
  /** The curve's multiple at this row's own TVL (fitted value / TVL). */
  curve_multiple: number;
  /** The row's category offset on the log scale (0 when the curve has none). */
  category_offset: number;
  /** The size curve's intercept and slope, so the derivation can be shown. */
  curve_intercept: number;
  curve_slope: number;
}

/** The live-token protocols that carry both a market cap and a TVL — the
 * fittable set the size curve was fitted on, and the pool the peers come
 * from. */
function pricedPool(snap: RadarSnapshot): (Protocol & { mcap_usd: number })[] {
  return snap.protocols.filter(
    (p): p is Protocol & { mcap_usd: number } =>
      hasLiveToken(p) && !!p.mcap_usd && p.mcap_usd > 0 && !!p.tvl_usd && p.tvl_usd > 0,
  );
}

/** How close a priced protocol sits to a board row: the log-TVL gap, with
 * a large bonus for the same category so same-category peers always come
 * first, nearest first within each group. The gap can never reach the
 * bonus, so the order is exactly same-category-by-gap, then rest-by-gap. */
function closenessTo(p: Protocol, row: BoardEntry): { score: number; same: boolean; gated: boolean } {
  const gap = Math.abs(Math.log(p.tvl_usd) - Math.log(row.tvl_usd));
  const same = p.category === row.category;
  return { score: gap - (same ? 1_000_000 : 0), same, gated: same && gap <= 1 };
}

/** The six nearest priced peers for one board row. */
export function nearestPeersFor(snap: RadarSnapshot, curve: CurveFit, row: BoardEntry): PeersForRow {
  const priced = pricedPool(snap);
  const ordered = priced
    .map((p) => ({ p, ...closenessTo(p, row) }))
    .sort((a, b) => a.score - b.score || (a.p.slug < b.p.slug ? -1 : 1))
    .slice(0, 6);
  const six: PeerRow[] = ordered.map(({ p, same, gated }) => ({
    slug: p.slug,
    name: p.name,
    category: p.category ?? '(uncategorised)',
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd,
    multiple: p.mcap_usd / p.tvl_usd,
    curve_mcap_usd: Math.max(1, Math.floor(curveMcap(curve, p.tvl_usd, p.category))),
    same_category: same,
    double_gated: gated,
  }));
  const categoryOffset = curve.offsets.get(row.category ?? '(uncategorised)') ?? 0;
  const gatedPeers = six.filter((x) => x.double_gated);
  return {
    peers: six,
    double_gate_peers: gatedPeers,
    double_gate_count: gatedPeers.length,
    median_multiple: median(six.map((x) => x.multiple)),
    curve_multiple: row.peer_multiple,
    category_offset: categoryOffset,
    curve_intercept: curve.intercept,
    curve_slope: curve.slope,
  };
}

/** The peer tables for every board row, keyed by slug. */
export function tablesForBoard(snap: RadarSnapshot, curve: CurveFit, board: BoardEntry[]): Map<string, PeersForRow> {
  const out = new Map<string, PeersForRow>();
  for (const row of board) out.set(row.slug, nearestPeersFor(snap, curve, row));
  return out;
}
