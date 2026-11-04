// Faithful TS port of DouZero move_generator / move_detector / move_selector
// (from the parity-verified research prototype nodetest/dz.mjs; 19,182 states, 0 diffs).
// Python quirks are intentionally preserved (positional combinations, consecutive-only dedupe,
// filter_type_14_4_22 my_rank not reset) because the network was trained on this exact action list.
import type { Move, Rank } from './cards';

const MIN_SINGLE = 5, MIN_PAIRS = 3, MIN_TRIPLES = 2;
export const T = { PASS: 0, SINGLE: 1, PAIR: 2, TRIPLE: 3, BOMB: 4, KING: 5, T31: 6, T32: 7, S1: 8, S2: 9, S3: 10, S31: 11, S32: 12, F42: 13, F422: 14, WRONG: 15 } as const;
export type MoveTypeId = (typeof T)[keyof typeof T];
export interface MoveType { type: MoveTypeId; rank?: number; len?: number }

export const TYPE_NAME: Record<number, string> = {
  0: '不出', 1: '单张', 2: '对子', 3: '三张', 4: '炸弹', 5: '王炸', 6: '三带一', 7: '三带二', 8: '顺子', 9: '连对', 10: '飞机', 11: '飞机带单', 12: '飞机带对', 13: '四带二', 14: '四带两对', 15: '不成牌型',
};

const counter = (a: number[]) => { const m = new Map<number, number>(); for (const c of a) m.set(c, (m.get(c) || 0) + 1); return m; };
const uniq = (a: number[]) => [...new Set(a)];
const isSeq = (a: number[]) => { for (let i = 0; i < a.length - 1; i++) if (a[i + 1] - a[i] !== 1) return false; return true; };
const sortN = (a: number[]) => a.sort((x, y) => x - y);
function combos<X>(arr: X[], k: number): X[][] {
  const out: X[][] = [], cur: X[] = [];
  const rec = (s: number) => { if (cur.length === k) { out.push(cur.slice()); return; } for (let i = s; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1); cur.pop(); } };
  rec(0);
  return out;
}
const groupby = (ms: number[][]) => ms.filter((m, i) => i === 0 || m.join() !== ms[i - 1].join());

function serial(cards: number[], minSerial: number, repeat: number, repeatNum: number): number[][] {
  if (repeatNum < minSerial) repeatNum = 0;
  const s = sortN(uniq(cards)); const recs: [number, number][] = []; let start = 0, i = 0, longest = 1;
  while (i < s.length) { if (i + 1 < s.length && s[i + 1] - s[i] === 1) { longest++; i++; } else { recs.push([start, longest]); i++; start = i; longest = 1; } }
  const moves: number[][] = [];
  const rep = (seg: number[]) => sortN(seg.flatMap((c) => Array(repeat).fill(c)));
  for (const [st, lg] of recs) {
    if (lg < minSerial) continue; const L = s.slice(st, st + lg);
    if (repeatNum === 0) { for (let steps = minSerial; steps <= lg; steps++) for (let idx = 0; steps + idx <= lg; idx++) moves.push(rep(L.slice(idx, idx + steps))); }
    else { if (lg < repeatNum) continue; for (let idx = 0; idx + repeatNum <= lg; idx++) moves.push(rep(L.slice(idx, idx + repeatNum))); }
  }
  return moves;
}

export class MovesGen {
  cards: number[]; cnt: Map<number, number>;
  constructor(cards: number[]) { this.cards = cards; this.cnt = counter(cards); }
  single() { return uniq(this.cards).map((c) => [c]); }
  pair() { return [...this.cnt].filter(([, v]) => v >= 2).map(([k]) => [k, k]); }
  triple() { return [...this.cnt].filter(([, v]) => v >= 3).map(([k]) => [k, k, k]); }
  bomb() { return [...this.cnt].filter(([, v]) => v === 4).map(([k]) => [k, k, k, k]); }
  king() { return this.cards.includes(20) && this.cards.includes(30) ? [[20, 30]] : []; }
  t31() { const r: number[][] = []; for (const t of this.single()) for (const i of this.triple()) if (t[0] !== i[0]) r.push([...t, ...i]); return r; }
  t32() { const r: number[][] = []; for (const t of this.pair()) for (const i of this.triple()) if (t[0] !== i[0]) r.push([...t, ...i]); return r; }
  s1(n = 0) { return serial(this.cards, MIN_SINGLE, 1, n); }
  s2(n = 0) { return serial([...this.cnt].filter(([, v]) => v >= 2).map(([k]) => k), MIN_PAIRS, 2, n); }
  s3(n = 0) { return serial([...this.cnt].filter(([, v]) => v >= 3).map(([k]) => k), MIN_TRIPLES, 3, n); }
  s31(n = 0) { const r: number[][] = []; for (const s3 of this.s3(n)) { const set = new Set(s3); const rest = this.cards.filter((c) => !set.has(c)); for (const k of combos(rest, set.size)) r.push([...s3, ...k]); } return groupby(r); }
  s32(n = 0) { const r: number[][] = []; const ps = sortN([...this.cnt].filter(([, v]) => v >= 2).map(([k]) => k)); for (const s3 of this.s3(n)) { const set = new Set(s3); const pc = ps.filter((c) => !set.has(c)); for (const k of combos(pc, set.size)) r.push(sortN([...s3, ...k, ...k])); } return r; }
  f42() { const r: number[][] = []; for (const [fc, v] of this.cnt) if (v === 4) { for (const k of combos(this.cards.filter((c) => c !== fc), 2)) r.push([fc, fc, fc, fc, ...k]); } return groupby(r); }
  f422() { const r: number[][] = []; for (const [fc, v] of this.cnt) if (v === 4) { const cl = [...this.cnt].filter(([k, vv]) => k !== fc && vv >= 2).map(([k]) => k); for (const [a, b] of combos(cl, 2)) r.push([fc, fc, fc, fc, a, a, b, b]); } return r; }
  all() { return [...this.single(), ...this.pair(), ...this.triple(), ...this.bomb(), ...this.king(), ...this.t31(), ...this.t32(), ...this.s1(), ...this.s2(), ...this.s3(), ...this.s31(), ...this.s32(), ...this.f42(), ...this.f422()]; }
}

export function moveType(move: number[]): MoveType {
  const n = move.length, md = counter(move);
  if (n === 0) return { type: T.PASS };
  if (n === 1) return { type: T.SINGLE, rank: move[0] };
  if (n === 2) { if (move[0] === move[1]) return { type: T.PAIR, rank: move[0] }; if (move[0] === 20 && move[1] === 30) return { type: T.KING }; return { type: T.WRONG }; }
  if (n === 3) return md.size === 1 ? { type: T.TRIPLE, rank: move[0] } : { type: T.WRONG };
  if (n === 4) { if (md.size === 1) return { type: T.BOMB, rank: move[0] }; if (md.size === 2 && ((move[0] === move[1] && move[1] === move[2]) || (move[1] === move[2] && move[2] === move[3]))) return { type: T.T31, rank: move[1] }; return { type: T.WRONG }; }
  if (isSeq(move)) return { type: T.S1, rank: move[0], len: n };
  if (n === 5) return md.size === 2 ? { type: T.T32, rank: move[2] } : { type: T.WRONG };
  const cd = counter([...md.values()]);
  if (n === 6 && (md.size === 2 || md.size === 3) && cd.get(4) === 1 && (cd.get(2) === 1 || cd.get(1) === 2)) return { type: T.F42, rank: move[2] };
  if (n === 8 && (((md.size === 3 || md.size === 2) && cd.get(4) === 1 && cd.get(2) === 2) || cd.get(4) === 2)) return { type: T.F422, rank: Math.max(...[...md].filter(([, v]) => v === 4).map(([k]) => k)) };
  const keys = sortN([...md.keys()]);
  if (md.size === cd.get(2) && isSeq(keys)) return { type: T.S2, rank: keys[0], len: keys.length };
  if (md.size === cd.get(3) && isSeq(keys)) return { type: T.S3, rank: keys[0], len: keys.length };
  if ((cd.get(3) || 0) >= MIN_TRIPLES) {
    const s3: number[] = [], single: number[] = [], pair: number[] = [];
    for (const [k, v] of md) { if (v === 3) s3.push(k); else if (v === 1) single.push(k); else if (v === 2) pair.push(k); else return { type: T.WRONG }; }
    sortN(s3);
    if (isSeq(s3)) { if (s3.length === single.length + pair.length * 2) return { type: T.S31, rank: s3[0], len: s3.length }; if (s3.length === pair.length && md.size === s3.length * 2) return { type: T.S32, rank: s3[0], len: s3.length }; }
    if (s3.length === 4) { if (isSeq(s3.slice(1))) return { type: T.S31, rank: s3[1], len: 3 }; if (isSeq(s3.slice(0, -1))) return { type: T.S31, rank: s3[0], len: 3 }; }
  }
  return { type: T.WRONG };
}

const tripleRank = (m: number[]) => Math.max(...[...counter(m)].filter(([, v]) => v === 3).map(([k]) => k));

/** The move a player must beat given the action sequence ([] = free lead). */
export function rivalMove(seq: Move[]): Move {
  if (!seq.length) return [];
  return seq[seq.length - 1].length === 0 ? (seq[seq.length - 2] || []) : seq[seq.length - 1];
}

/** DouZero GameEnv.get_legal_card_play_actions — keeps duplicates exactly like Python. */
export function legalActions(hand: Rank[], seq: Move[]): Move[] {
  const mg = new MovesGen(hand);
  const rival = sortN(rivalMove(seq).slice());
  const rt = moveType(rival), len = rt.len || 1; let moves: number[][] = [];
  const gt0 = (ms: number[][], r: number[]) => ms.filter((m) => m[0] > r[0]);
  switch (rt.type) {
    case T.PASS: moves = mg.all(); break;
    case T.SINGLE: moves = gt0(mg.single(), rival); break;
    case T.PAIR: moves = gt0(mg.pair(), rival); break;
    case T.TRIPLE: moves = gt0(mg.triple(), rival); break;
    case T.BOMB: moves = gt0([...mg.bomb(), ...mg.king()], rival); break;
    case T.KING: moves = []; break;
    case T.T31: moves = mg.t31().map(sortN).filter((m) => m[1] > rival[1]); break;
    case T.T32: moves = mg.t32().map(sortN).filter((m) => m[2] > rival[2]); break;
    case T.S1: moves = gt0(mg.s1(len), rival); break;
    case T.S2: moves = gt0(mg.s2(len), rival); break;
    case T.S3: moves = gt0(mg.s3(len), rival); break;
    case T.S31: moves = mg.s31(len).filter((m) => tripleRank(m) > tripleRank(rival)); break;
    case T.S32: moves = mg.s32(len).filter((m) => tripleRank(m) > tripleRank(rival)); break;
    case T.F42: moves = mg.f42().map(sortN).filter((m) => m[2] > rival[2]); break;
    case T.F422: {
      let my = 0; const rr = Math.max(0, ...[...counter(rival)].filter(([, v]) => v === 4).map(([k]) => k));
      moves = mg.f422().filter((m) => { for (const [k, v] of counter(m)) if (v === 4) my = k; return my > rr; }); break;
    }
  }
  if (!([T.PASS, T.BOMB, T.KING] as number[]).includes(rt.type)) moves = [...moves, ...mg.bomb(), ...mg.king()];
  if (rival.length) moves.push([]);
  return moves.map((m) => sortN(m.slice()));
}

export const isBomb = (m: Move) => { const t = moveType(m).type; return t === T.BOMB || t === T.KING; };
export const CHAIN_TYPES: number[] = [T.S1, T.S2, T.S3, T.S31, T.S32];

/** Human-readable move type name, e.g. "顺子 3–7" */
export function describeType(m: Move): string {
  return TYPE_NAME[moveType(m).type];
}
