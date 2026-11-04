// Model-driven helpers shared by the Web Worker and Node tests.
import { fullDeckRanks, removeCards, moveKey, sortRanks } from './cards';
import type { Move, Pos, Rank } from './cards';
import type { InfoSet } from './features';
import { Game } from './game';
import type { Deal } from './game';

/** Runs the seat network on all actions; returns Q in [-1,1] per action. */
export type QFn = (pos: Pos, info: InfoSet, actions: Move[]) => Promise<Float32Array>;

export const qToP = (q: number) => (q + 1) / 2;

/** Dedupe actions keeping first occurrence (duplicates have identical Q). */
export function uniqueActions(acts: Move[]): Move[] {
  const seen = new Set<string>(); const out: Move[] = [];
  for (const a of acts) { const k = moveKey(a); if (!seen.has(k)) { seen.add(k); out.push(a); } }
  return out;
}

export interface Scored { move: Move; q: number; p: number }

export async function scoreActions(g: Game, q: QFn, pos: Pos = g.acting, scoreForced = false): Promise<Scored[]> {
  const acts = uniqueActions(g.legal());
  if (acts.length === 1 && !scoreForced) return [{ move: acts[0], q: NaN, p: NaN }];
  const out = await q(pos, g.infoset(pos), acts);
  return acts.map((m, i) => ({ move: m, q: out[i], p: qToP(out[i]) }));
}

/** argmax action (first max wins, like numpy.argmax) */
export async function bestAction(g: Game, q: QFn): Promise<{ move: Move; scored: Scored[] }> {
  const s = await scoreActions(g, q);
  if (s.length === 1) return { move: s[0].move, scored: s };
  let bi = 0; s.forEach((x, i) => { if (x.q > s[bi].q) bi = i; });
  return { move: s[bi].move, scored: s };
}

/** softmax(Q/τ) sample, τ=0.1 (craft §5.3) */
export async function sampleAction(g: Game, q: QFn, rand: () => number, tau = 0.1): Promise<Move> {
  const acts = uniqueActions(g.legal());
  if (acts.length === 1) return acts[0];
  const out = await q(g.acting, g.infoset(), acts);
  let mx = -Infinity; for (const v of out) mx = Math.max(mx, v);
  const w = Array.from(out, (v) => Math.exp((v - mx) / tau));
  const sum = w.reduce((a, b) => a + b, 0);
  let r = rand() * sum;
  for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return acts[i]; }
  return acts[acts.length - 1];
}

/** Real-deal rollout from `prefix` + `branch`, everyone continues with WP softmax. Returns landlord win. */
export async function rolloutOnce(deal: Deal, prefix: Move[], branch: Move, q: QFn, rand: () => number, tau = 0.1): Promise<boolean> {
  const g = Game.fromMoves(deal, prefix);
  g.step(branch);
  while (!g.over) g.step(await sampleAction(g, q, rand, tau));
  return g.winner === 'landlord';
}

/** Deterministic continuation (argmax for everyone) — used by "推演后续" and 复式挑战. */
export async function playout(deal: Deal, prefix: Move[], q: QFn, maxMoves = 999): Promise<{ moves: Move[]; winner: 'landlord' | 'farmer' | null }> {
  const g = Game.fromMoves(deal, prefix);
  const moves: Move[] = [];
  while (!g.over && moves.length < maxMoves) { const { move } = await bestAction(g, q); g.step(move); moves.push(move); }
  return { moves, winner: g.winner };
}

/** 叫地主近似（craft §2.4）：对 17 张随机抽 3 张底牌，取地主模型开局最大 Q，抽样 n 次。 */
export async function estimateLandlord(hand17: Rank[], q: QFn, rand: () => number, n = 60): Promise<{ mean: number; p10: number; p90: number; samples: number[] }> {
  const unseen = removeCards(fullDeckRanks(), hand17);
  const ps: number[] = [];
  for (let i = 0; i < n; i++) {
    const pool = unseen.slice(); const extra: Rank[] = [];
    for (let k = 0; k < 3; k++) extra.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
    const h20 = sortRanks([...hand17, ...extra]);
    const rest = removeCards(fullDeckRanks(), h20);
    const g = new Game({ landlord: h20, landlord_up: rest.slice(0, 17), landlord_down: rest.slice(17), bottom: [] });
    const s = await scoreActions(g, q);
    ps.push(Math.max(...s.map((x) => x.p)));
  }
  const sorted = ps.slice().sort((a, b) => a - b);
  const pct = (f: number) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
  return { mean: ps.reduce((a, b) => a + b, 0) / ps.length, p10: pct(0.1), p90: pct(0.9), samples: ps };
}
