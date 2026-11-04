import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import * as ort from 'onnxruntime-web';
import { legalActions } from '../src/engine/rules';
import { xNoAction, zFeature } from '../src/engine/features';
import { Game, posAt } from '../src/engine/game';
import type { GameRecord } from '../src/engine/game';
import { parseMove, moveLabel, rng } from '../src/engine/cards';
import type { Pos } from '../src/engine/cards';
import { makeQFn } from '../src/engine/ortq';
import { computeReview, gradeFor, isConfirmed, computeRounds, verifyKeyMoments } from '../src/engine/review';
import { minHands } from '../src/engine/minhands';
import { estimateLandlord, rolloutOnce } from '../src/engine/ai';
import type { QFn } from '../src/engine/ai';

const FIX = path.join(__dirname, 'fixtures');
const ms = (a: number[][]) => a.map((m) => m.join(',')).sort().join('|'); // multiset of actions (Python set order is hash-based)
const bits = (a: ArrayLike<number>) => Array.from(a, (v) => (v ? '1' : '0')).join('');

describe('rules + features parity vs Python DouZero', () => {
  const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(FIX, 'parity_states.json.gz'))).toString());
  it(`replays ${data.deals.length} games / ${data.states.length} states with 0 diffs`, () => {
    let nStates = 0, legalDiff = 0, xDiff = 0, zDiff = 0;
    for (const d of data.deals) {
      const g = new Game({ landlord: d.landlord, landlord_up: d.landlord_up, landlord_down: d.landlord_down, bottom: d.three_landlord_cards });
      const [s0, s1] = d.states;
      for (let i = s0; i < s1; i++) {
        const st = data.states[i];
        expect(g.acting).toBe(st.pos);
        const la = legalActions(g.hands[g.acting], g.seq);
        if (ms(la) !== ms(st.legal)) legalDiff++;
        const info = g.infoset();
        if (bits(xNoAction(info)) !== st.x) xDiff++;
        if (bits(zFeature(info.seq)) !== st.z) zDiff++;
        expect(info.bombNum).toBe(st.bomb);
        g.step(d.moves[i - s0]);
        nStates++;
      }
      expect(g.over).toBe(true);
    }
    expect(nStates).toBe(data.states.length);
    expect({ legalDiff, xDiff, zDiff }).toEqual({ legalDiff: 0, xDiff: 0, zDiff: 0 });
  });
});

let q: QFn;
const stats = { calls: 0, ms: 0 };
const R80 = JSON.parse(fs.readFileSync(path.join(FIX, 'review_80.json'), 'utf8'));
const EX80 = JSON.parse(fs.readFileSync(path.join(FIX, 'example_review_seed80.json'), 'utf8'));
export function record80(): GameRecord {
  return {
    v: 1, ruleset: 'classic-douzero', user: 'landlord',
    deal: { landlord: parseMove(R80.deal.landlord), landlord_up: parseMove(R80.deal.landlord_up), landlord_down: parseMove(R80.deal.landlord_down), bottom: parseMove(R80.deal.three_landlord_cards) },
    moves: R80.log.map((s: { chosen: number[] }) => s.chosen), winner: R80.winner, meta: { source: 'demo', seed: 80 },
  };
}

describe('ONNX inference (onnxruntime-web wasm, as in the browser)', () => {
  beforeAll(async () => {
    ort.env.wasm.numThreads = 1;
    const sessions: Partial<Record<Pos, ort.InferenceSession>> = {};
    for (const p of ['landlord', 'landlord_up', 'landlord_down'] as Pos[]) {
      sessions[p] = await ort.InferenceSession.create(fs.readFileSync(path.join(__dirname, `../public/models/wp/${p}_fast.onnx`)), { executionProviders: ['wasm'] });
    }
    q = makeQFn(ort, sessions, stats);
  }, 60000);

  it('matches PyTorch Q for every step of seed 80 (all seats)', async () => {
    const rec = record80();
    const g = new Game(rec.deal);
    let md = 0;
    for (const st of R80.log) {
      expect(g.acting).toBe(st.pos);
      const acts = legalActions(g.hands[g.acting], g.seq);
      expect(ms(acts)).toBe(ms(st.legal));
      const out = await q(g.acting, g.infoset(), st.legal);
      out.forEach((v, i) => { md = Math.max(md, Math.abs(v - st.q_wp[i])); });
      g.step(st.chosen);
    }
    expect(md).toBeLessThan(1e-4);
    expect(g.winner).toBe('farmer');
  });

  it('review of seed 80 reproduces the craft top-3 choices and grades', async () => {
    const rv = await computeReview(record80(), q);
    const exSteps = EX80.steps.filter((s: { pos: string; n_legal: number }) => s.pos === 'landlord');
    for (const ex of exSteps) {
      const st = rv.steps.find((s) => s.t === ex.t)!;
      expect(moveLabel(st.played)).toBe(ex.played);
      if (ex.n_legal === 1) continue;
      ex.top3.forEach((c: { move: string; p_win: number }, i: number) => {
        expect(moveLabel(st.choices[i].move)).toBe(c.move);
        expect(Math.abs(st.choices[i].p - c.p_win)).toBeLessThan(6e-4);
      });
      if (ex.delta_pp !== undefined) expect(Math.abs(st.delta - ex.delta_pp)).toBeLessThan(0.15);
      if (ex.min_hands_after_played !== undefined && st.minHandsPlayed !== undefined) {
        expect(st.minHandsPlayed).toBe(ex.min_hands_after_played);
        expect(st.minHandsBest).toBe(ex.min_hands_after_best);
      }
    }
    const byT = Object.fromEntries(rv.steps.map((s) => [s.t, s]));
    expect(byT[0].grade).toBe('blunder');
    expect(byT[24].grade).toBe('blunder');
    expect(byT[3].grade).toBe('mistake');
    expect(byT[9].grade).toBe('mistake');
    expect(byT[27].grade).toBe('decided');
    expect(rv.summary.keyMoments).toEqual([0, 3, 24]); // top-3 by Δ (22.6, 19.5, 8.5)
    expect(byT[0].tags.map((t) => t.code)).toContain('S2');
    expect(byT[24].tags.map((t) => t.code)).toContain('R1');
    expect(byT[3].tags.map((t) => t.code)).toContain('R3');
  }, 60000);

  it('real-deal rollout verification is reproducible and confirms the opening blunder', async () => {
    const rec = record80();
    const a: boolean[] = [], b: boolean[] = [];
    let r1 = rng(5), r2 = rng(5);
    for (let i = 0; i < 4; i++) { a.push(await rolloutOnce(rec.deal, [], [3], q, r1)); }
    for (let i = 0; i < 4; i++) { b.push(await rolloutOnce(rec.deal, [], [3], q, r2)); }
    expect(a).toEqual(b);
    const rv = await computeReview(rec, q);
    rv.steps.forEach((s) => { if (s.t !== 0) s.key = false; });
    r1 = rng(11);
    await verifyKeyMoments(rv, q, r1, 40);
    const k0 = rv.steps.find((s) => s.t === 0)!;
    expect(k0.verification!.n).toBe(40);
    expect(k0.verification!.best).toBeGreaterThan(k0.verification!.played); // python: 47% -> 93%
    expect(k0.verdict).toBe('confirmed');
  }, 120000);

  it('bid estimate (60 bottom-card samples) runs and ranks the real landlord hand highest', async () => {
    const rec = record80();
    const ll17 = rec.deal.landlord.slice();
    for (const c of rec.deal.bottom) ll17.splice(ll17.indexOf(c), 1);
    const e1 = await estimateLandlord(ll17, q, rng(1), 60);
    const e3 = await estimateLandlord(rec.deal.landlord_down, q, rng(1), 60);
    expect(e1.mean).toBeGreaterThan(0.6); // python: 76.4%
    expect(e3.mean).toBeLessThan(0.3); // python: 11.6%
  }, 60000);
});

describe('grading, rounds, verification rule', () => {
  it('grades with craft thresholds', () => {
    expect(gradeFor(0, 0.5, 0.4, 0)).toBe('best');
    expect(gradeFor(1.9, 0.5, 0.45, 2)).toBe('equal');
    expect(gradeFor(3, 0.5, 0.49, 1)).toBe('equal'); // top1-top2 < 2pp and played is top2
    expect(gradeFor(3, 0.5, 0.47, 1)).toBe('inaccuracy');
    expect(gradeFor(5, 0.5, 0.3, 3)).toBe('mistake');
    expect(gradeFor(15.1, 0.5, 0.3, 3)).toBe('blunder');
    expect(gradeFor(20, 0.98, 0.5, 3)).toBe('decided');
    expect(gradeFor(1, 0.02, 0.01, 3)).toBe('decided');
  });
  it('confirmation needs same sign and >= half of the Q gap', () => {
    expect(isConfirmed(22.6, 45.4)).toBe(true);
    expect(isConfirmed(19.5, 14)).toBe(true);
    expect(isConfirmed(8.5, -4)).toBe(false);
    expect(isConfirmed(10, 4.9)).toBe(false);
  });
  it('rounds start on free leads', () => {
    expect(computeRounds([[3], [5], [], [], [4], [], []]).slice(0, 5)).toEqual([1, 1, 1, 1, 2]);
  });
  it('min hands DP', () => {
    expect(minHands(parseMove('3 4 5 6 7'))).toBe(1);
    expect(minHands(parseMove('3 3 3 4'))).toBe(1);
    expect(minHands(parseMove('3 5 7'))).toBe(3);
    expect(posAt(4)).toBe('landlord_down');
  });
});
