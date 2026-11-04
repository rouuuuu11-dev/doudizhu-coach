// Minimal DouZero GameEnv replica (card-play phase only: no bidding / doubling / spring).
import { POSITIONS, removeCards, sortRanks, fullDeckRanks, shuffle, rng } from './cards';
import type { Move, Pos, Rank } from './cards';
import { legalActions, isBomb, rivalMove } from './rules';
import type { InfoSet } from './features';

export interface Deal { landlord: Rank[]; landlord_down: Rank[]; landlord_up: Rank[]; bottom: Rank[] }
export type Side = 'landlord' | 'farmer';
export const sideOf = (p: Pos): Side => (p === 'landlord' ? 'landlord' : 'farmer');
export const nextPos = (p: Pos): Pos => POSITIONS[(POSITIONS.indexOf(p) + 1) % 3];

export interface GameRecord {
  v: 1;
  ruleset: 'classic-douzero';
  user: Pos;
  deal: Deal;
  moves: Move[];
  winner: Side;
  hints?: number[]; // indices of moves where the user asked for a hint
  meta?: { source: 'vs_ai' | 'demo'; seed?: number; bid?: { userEstimate?: number } };
  /** display-only: physical suits so the review shows the same cards the user saw */
  suits?: { initial: { pos: Pos; cards: { rank: number; suit: number }[] }[]; moves: number[][] };
}

export class Game {
  hands: Record<Pos, Rank[]>;
  seq: Move[] = [];
  played: Record<Pos, Rank[]> = { landlord: [], landlord_down: [], landlord_up: [] };
  lastMoveDict: Record<Pos, Move> = { landlord: [], landlord_down: [], landlord_up: [] };
  bombNum = 0;
  acting: Pos = 'landlord';
  winner: Side | null = null;
  readonly deal: Deal;

  constructor(deal: Deal) {
    this.deal = { landlord: sortRanks(deal.landlord), landlord_down: sortRanks(deal.landlord_down), landlord_up: sortRanks(deal.landlord_up), bottom: sortRanks(deal.bottom) };
    this.hands = { landlord: this.deal.landlord.slice(), landlord_down: this.deal.landlord_down.slice(), landlord_up: this.deal.landlord_up.slice() };
  }
  static fromMoves(deal: Deal, moves: Move[]): Game { const g = new Game(deal); for (const m of moves) g.step(m); return g; }
  get over() { return this.winner !== null; }
  clone(): Game {
    const g = new Game(this.deal);
    g.hands = { landlord: this.hands.landlord.slice(), landlord_down: this.hands.landlord_down.slice(), landlord_up: this.hands.landlord_up.slice() };
    g.seq = this.seq.map((m) => m.slice());
    g.played = { landlord: this.played.landlord.slice(), landlord_down: this.played.landlord_down.slice(), landlord_up: this.played.landlord_up.slice() };
    g.lastMoveDict = { ...this.lastMoveDict };
    g.bombNum = this.bombNum; g.acting = this.acting; g.winner = this.winner;
    return g;
  }
  legal(): Move[] { return legalActions(this.hands[this.acting], this.seq); }
  toBeat(): Move { return rivalMove(this.seq); }
  /** who played the move that must be beaten (null on free lead) */
  toBeatBy(): Pos | null {
    const n = this.seq.length;
    if (!n) return null;
    if (this.seq[n - 1].length) return posAt(n - 1);
    if (n >= 2 && this.seq[n - 2].length) return posAt(n - 2);
    return null;
  }
  numLeft(): Record<Pos, number> { return { landlord: this.hands.landlord.length, landlord_down: this.hands.landlord_down.length, landlord_up: this.hands.landlord_up.length }; }
  infoset(pos: Pos = this.acting): InfoSet {
    const others: Rank[] = [];
    for (const p of POSITIONS) if (p !== pos) others.push(...this.hands[p]);
    return {
      pos, hand: this.hands[pos].slice(), others, seq: this.seq, lastMove: rivalMove(this.seq),
      lastMoveDict: { ...this.lastMoveDict }, played: this.played, numLeft: this.numLeft(), bombNum: this.bombNum,
    };
  }
  step(move: Move) {
    if (this.over) throw new Error('game over');
    const m = sortRanks(move);
    const p = this.acting;
    this.hands[p] = removeCards(this.hands[p], m);
    if (m.length && isBomb(m)) this.bombNum++;
    this.lastMoveDict[p] = m.slice();
    this.seq.push(m);
    this.played[p] = [...this.played[p], ...m];
    if (this.hands[p].length === 0) this.winner = sideOf(p);
    else this.acting = nextPos(p);
  }
}

export const posAt = (t: number): Pos => POSITIONS[t % 3];

/** unseen cards from pos's perspective (54 - own hand - everything played) */
export function unseenFor(g: Game, pos: Pos): Rank[] {
  let rest = fullDeckRanks();
  rest = removeCards(rest, g.hands[pos]);
  for (const p of POSITIONS) rest = removeCards(rest, g.played[p]);
  return rest;
}

/** Deal 17/17/17 + 3 bottom. Players are seats A,B,C clockwise from the user; returned raw. */
export function dealRaw(seed: number): { hands: Rank[][]; bottom: Rank[] } {
  const d = shuffle(fullDeckRanks(), rng(seed));
  return { hands: [sortRanks(d.slice(0, 17)), sortRanks(d.slice(17, 34)), sortRanks(d.slice(34, 51))], bottom: sortRanks(d.slice(51)) };
}
