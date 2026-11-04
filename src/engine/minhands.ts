// Minimum number of plays needed to empty a hand (craft §3.2 "拆牌"), memoised DP that only
// branches on moves containing the lowest card (same as research review_lib.min_hands).
import { MovesGen } from './rules';
import type { Rank } from './cards';

const memo = new Map<string, number>();

export function minHands(cards: Rank[]): number {
  const s = cards.slice().sort((a, b) => a - b);
  return mh(s);
}
function mh(s: Rank[]): number {
  if (!s.length) return 0;
  const key = s.join(',');
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const lo = s[0];
  let best = 99;
  const seen = new Set<string>();
  for (const m of new MovesGen(s).all()) {
    if (!m.includes(lo)) continue;
    const mk = m.slice().sort((a, b) => a - b).join(',');
    if (seen.has(mk)) continue;
    seen.add(mk);
    const rest = s.slice();
    for (const c of m) rest.splice(rest.indexOf(c), 1);
    const v = 1 + mh(rest);
    if (v < best) best = v;
    if (best === 1) break;
  }
  if (memo.size > 200000) memo.clear();
  memo.set(key, best);
  return best;
}
