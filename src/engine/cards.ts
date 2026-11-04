// Card model. Ranks use DouZero ints: 3..14 (3..A), 17 (2), 20 (小王 X), 30 (大王 D).
export type Rank = number;
export type Move = Rank[]; // sorted ascending; [] = 不出 (pass)
export type Pos = 'landlord' | 'landlord_down' | 'landlord_up';
export const POSITIONS: Pos[] = ['landlord', 'landlord_down', 'landlord_up']; // play order
export const RANKS: Rank[] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17, 20, 30];

export const RANK_LABEL: Record<number, string> = {
  3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 17: '2', 20: '小王', 30: '大王',
};
// Short text form (DouZero notation) for logs / tests: 3-9 T J Q K A 2 X D
export const RANK_CHAR: Record<number, string> = {
  3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: 'T', 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 17: '2', 20: 'X', 30: 'D',
};
const LABEL_TO_RANK: Record<string, number> = Object.fromEntries(Object.entries(RANK_LABEL).map(([k, v]) => [v, +k]));

export function fullDeckRanks(): Rank[] {
  const d: Rank[] = [];
  for (let r = 3; r <= 14; r++) for (let k = 0; k < 4; k++) d.push(r);
  for (let k = 0; k < 4; k++) d.push(17);
  d.push(20, 30);
  return d;
}

export const sortRanks = (a: Rank[]) => a.slice().sort((x, y) => x - y);
export const moveKey = (m: Move) => m.join(',');

/** "3 4 10 J 小王" -> ranks */
export function parseMove(s: string): Move {
  if (!s || s === '不出') return [];
  return sortRanks(s.trim().split(/\s+/).map((t) => {
    const r = LABEL_TO_RANK[t];
    if (r === undefined) throw new Error('bad card ' + t);
    return r;
  }));
}
export function moveLabel(m: Move): string {
  return m.length ? sortRanks(m).map((r) => RANK_LABEL[r]).join(' ') : '不出';
}

/** remove ranks of `move` from `hand` (multiset); throws if missing */
export function removeCards(hand: Rank[], move: Move): Rank[] {
  const h = hand.slice();
  for (const c of move) {
    const i = h.indexOf(c);
    if (i < 0) throw new Error('card not in hand: ' + c);
    h.splice(i, 1);
  }
  return h;
}

export function countRanks(cards: Rank[]): Map<Rank, number> {
  const m = new Map<Rank, number>();
  for (const c of cards) m.set(c, (m.get(c) || 0) + 1);
  return m;
}

export const SUITS = ['♠', '♥', '♣', '♦'] as const;
export interface Card { id: number; rank: Rank; suit: number } // suit 0..3, jokers use -1

/** Physical cards for a full deck (54) so the UI can show suits. id is stable. */
export function physicalDeck(): Card[] {
  const out: Card[] = [];
  let id = 0;
  for (const r of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17]) for (let s = 0; s < 4; s++) out.push({ id: id++, rank: r, suit: s });
  out.push({ id: id++, rank: 20, suit: -1 });
  out.push({ id: id++, rank: 30, suit: -1 });
  return out;
}

/** Mulberry32 seeded RNG */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
