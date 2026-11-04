// DouZero feature encoding (env.py get_obs), parity-verified against Python in the research phase.
import type { Move, Pos, Rank } from './cards';

const COL: Record<number, number> = { 3: 0, 4: 1, 5: 2, 6: 3, 7: 4, 8: 5, 9: 6, 10: 7, 11: 8, 12: 9, 13: 10, 14: 11, 17: 12 };

export interface InfoSet {
  pos: Pos;
  hand: Rank[];
  others: Rank[]; // union of the other two hands (= 54 - own hand - all played)
  seq: Move[];
  lastMove: Move;
  lastMoveDict: Record<Pos, Move>;
  played: Record<Pos, Rank[]>;
  numLeft: Record<Pos, number>;
  bombNum: number;
}

/** 54-dim, column-major 4x13 staircase one-hot + 2 jokers; writes into out at offset */
export function cards2arrayInto(cards: Rank[], out: Float32Array | number[], off: number) {
  if (!cards.length) return;
  const cnt = new Map<number, number>();
  for (const c of cards) cnt.set(c, (cnt.get(c) || 0) + 1);
  for (const [c, n] of cnt) {
    if (c < 20) { for (let r = 0; r < n; r++) out[off + COL[c] * 4 + r] = 1; }
    else if (c === 20) out[off + 52] = 1;
    else if (c === 30) out[off + 53] = 1;
  }
}
export function cards2array(cards: Rank[]): number[] {
  const a = new Array(54).fill(0); cards2arrayInto(cards, a, 0); return a;
}

/** last 15 actions -> [1,5,162] flat (810) */
export function zFeature(seq: Move[]): Float32Array {
  const out = new Float32Array(810);
  const s = seq.slice(-15);
  const pad = 15 - s.length;
  s.forEach((m, i) => cards2arrayInto(m, out, (pad + i) * 54));
  return out;
}

export const xDim = (pos: Pos) => (pos === 'landlord' ? 373 : 484);

export function xNoAction(st: InfoSet): Float32Array {
  const nl = st.numLeft;
  if (st.pos === 'landlord') {
    const o = new Float32Array(319); let k = 0;
    for (const c of [st.hand, st.others, st.lastMove, st.played.landlord_up, st.played.landlord_down]) { cards2arrayInto(c, o, k); k += 54; }
    o[k + nl.landlord_up - 1] = 1; k += 17;
    o[k + nl.landlord_down - 1] = 1; k += 17;
    o[k + Math.min(st.bombNum, 14)] = 1; k += 15;
    return o;
  }
  const mate: Pos = st.pos === 'landlord_up' ? 'landlord_down' : 'landlord_up';
  const o = new Float32Array(430); let k = 0;
  for (const c of [st.hand, st.others, st.played.landlord, st.played[mate], st.lastMove, st.lastMoveDict.landlord, st.lastMoveDict[mate]]) { cards2arrayInto(c, o, k); k += 54; }
  o[k + nl.landlord - 1] = 1; k += 20;
  o[k + nl[mate] - 1] = 1; k += 17;
  o[k + Math.min(st.bombNum, 14)] = 1; k += 15;
  return o;
}

/** n x D batch (state features + action one-hot) */
export function xBatch(st: InfoSet, actions: Move[]): Float32Array {
  const base = xNoAction(st); const D = base.length + 54;
  const out = new Float32Array(actions.length * D);
  actions.forEach((a, i) => { out.set(base, i * D); cards2arrayInto(a, out, i * D + base.length); });
  return out;
}
