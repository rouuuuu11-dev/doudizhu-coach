// Review engine (craft §5): Q-gap grading + rule tags + real-deal rollout verification + template text.
import { moveKey, moveLabel, RANK_LABEL, countRanks, removeCards } from './cards';
import type { Move, Pos, Rank } from './cards';
import { Game, posAt, unseenFor, sideOf } from './game';
import type { GameRecord } from './game';
import { moveType, T, TYPE_NAME, isBomb, CHAIN_TYPES } from './rules';
import { minHands } from './minhands';
import { scoreActions, rolloutOnce } from './ai';
import type { QFn } from './ai';

export type Grade = 'best' | 'equal' | 'inaccuracy' | 'mistake' | 'blunder' | 'decided' | 'forced';
export const GRADE_INFO: Record<Grade, { label: string; sym: string; color: string; short: string }> = {
  best: { label: '最佳', sym: '★', color: '#5DBB63', short: '与 AI 首选一致' },
  equal: { label: '等价', sym: '✓', color: '#9CC08A', short: '与 AI 首选几乎等价' },
  inaccuracy: { label: '小失误', sym: '?!', color: '#F2C14E', short: '能走，但有更稳的出法' },
  mistake: { label: '失误', sym: '?', color: '#F08B3B', short: '这一手让局面明显变差' },
  blunder: { label: '严重失误', sym: '??', color: '#E5484D', short: '这一手大幅改变了胜负走向' },
  decided: { label: '不定级', sym: '·', color: '#9AA59F', short: '胜负已基本确定，不定级' },
  forced: { label: '唯一选择', sym: '·', color: '#9AA59F', short: '只有一种出法' },
};

export type TagCode = 'R1' | 'R2' | 'R3' | 'R4' | 'S1' | 'S2' | 'S3' | 'M1' | 'M2' | 'E1' | 'C1';
export const TAG_NAME: Record<TagCode, string> = {
  R1: '该管不管', R2: '压了队友', R3: '控制牌用早了', R4: '炸弹时机', S1: '拆牌', S2: '首出选择', S3: '带牌选择',
  M1: '送上门', M2: '忽略炸弹可能', E1: '报牌应对', C1: '没送队友',
};
export interface Tag { code: TagCode; name: string; text: string }

export interface Choice { move: Move; p: number }
export interface Verification { n: number; tau: number; played: number; best: number; confirmed: boolean }
export interface StepReview {
  t: number; turn: number; pos: Pos;
  hand: Rank[]; toBeat: Move; toBeatBy: Pos | null; leading: boolean;
  played: Move; best: Move; pPlayed: number; pBest: number;
  choices: Choice[]; // all unique legal moves, sorted by p desc (NaN when forced)
  delta: number; // percentage points, >= 0
  grade: Grade; tags: Tag[];
  minHandsPlayed?: number; minHandsBest?: number;
  key: boolean; verification?: Verification; verdict?: 'confirmed' | 'lean' | 'pending';
  hinted?: boolean;
  round: number; phase: Phase;
  text: string; // generated explanation
}
export type Phase = 'open' | 'mid' | 'end';
export const PHASE_LABEL: Record<Phase, string> = { open: '开局', mid: '中盘', end: '残局' };

export interface Review {
  record: GameRecord;
  steps: StepReview[];
  rounds: number[]; // round number for every move index
  phases: Phase[]; // phase for every move index
  summary: {
    decisions: number; agreement: number; counts: Record<Grade, number>;
    keyMoments: number[]; // t values, ordered by t
    worst?: number; // t of biggest confirmed (or Q) loss
    startP: number; resultWin: boolean;
    headline: string;
  };
}

export const ROLE_NAME = (p: Pos) => (p === 'landlord' ? '地主' : '农民');
/** relative seat name from the user's seat: 下家 acts right after the user */
export function relName(user: Pos, other: Pos): string {
  if (user === other) return '你';
  const order: Pos[] = ['landlord', 'landlord_down', 'landlord_up'];
  const ui = order.indexOf(user), oi = order.indexOf(other);
  return (ui + 1) % 3 === oi ? '下家' : '上家';
}

export function gradeFor(delta: number, top1: number, top2: number | undefined, playedIsTop: number): Grade {
  if (top1 < 0.03 || top1 > 0.97) return 'decided';
  if (playedIsTop === 0) return 'best';
  if (delta < 2) return 'equal';
  if (top2 !== undefined && (top1 - top2) * 100 < 2 && playedIsTop === 1) return 'equal';
  if (delta < 5) return 'inaccuracy';
  if (delta < 15) return 'mistake';
  return 'blunder';
}

export function computeRounds(moves: Move[]): number[] {
  const out: number[] = []; let r = 0;
  for (let t = 0; t < moves.length; t++) {
    const free = t === 0 || (t >= 2 && moves[t - 1].length === 0 && moves[t - 2].length === 0);
    if (free) r++;
    out.push(r);
  }
  return out;
}
export function computePhases(rec: GameRecord, rounds: number[]): Phase[] {
  const g = new Game(rec.deal); const out: Phase[] = [];
  for (let t = 0; t < rec.moves.length; t++) {
    const nl = g.numLeft();
    const minLeft = Math.min(nl.landlord, nl.landlord_down, nl.landlord_up);
    out.push(minLeft <= 5 ? 'end' : rounds[t] <= 2 ? 'open' : 'mid');
    g.step(rec.moves[t]);
  }
  // phases are monotone: once 残局 always 残局
  let seenEnd = false;
  for (let i = 0; i < out.length; i++) { if (out[i] === 'end') seenEnd = true; else if (seenEnd) out[i] = 'end'; }
  return out;
}

const isControl = (m: Move) => m.some((c) => c >= 17) || isBomb(m);
const fmtP = (p: number) => (Math.min(1, Math.max(0, p)) * 100).toFixed(1).replace(/\.0$/, '') + '%';
const pct0 = (p: number) => Math.round(Math.min(1, Math.max(0, p)) * 100) + '%';

/** Rule tags: only public information + Q values (craft §3.3). */
export function computeTags(g: Game, user: Pos, played: Move, best: Move, delta: number, mhP?: number, mhB?: number): Tag[] {
  const tags: Tag[] = [];
  const add = (code: TagCode, text: string) => tags.push({ code, name: TAG_NAME[code], text });
  const toBeat = g.toBeat(); const by = g.toBeatBy();
  const leading = toBeat.length === 0;
  const pt = moveType(played), bt = moveType(best);
  const nl = g.numLeft();
  const unseen = unseenFor(g, user);
  const uc = countRanks(unseen);
  const mate: Pos | null = user === 'landlord' ? null : user === 'landlord_up' ? 'landlord_down' : 'landlord_up';
  const opps: Pos[] = user === 'landlord' ? ['landlord_down', 'landlord_up'] : ['landlord'];
  const bl = moveLabel(best), pl = moveLabel(played);

  if (played.length === 0 && best.length > 0 && delta >= 5 && by) {
    const who = relName(user, by);
    add('R1', `${who}出 ${moveLabel(toBeat)}，你有 ${bl} 可以压却选择不出${nl[by] <= 8 ? `；${who}只剩 ${nl[by]} 张，放过就是把牌权交给他` : '，牌权落到了对方手里'}`);
  }
  if (mate && by === mate && played.length > 0 && best.length === 0) {
    add('R2', `这手 ${moveLabel(toBeat)} 是队友出的，AI 倾向让队友继续掌握牌权，而不是压他`);
  }
  if (played.length && isControl(played) && !isControl(best) && delta >= 5 && !isBomb(played)) {
    const ctrl = played.filter((c) => c >= 17).map((c) => RANK_LABEL[c]);
    add('R3', `你动用了 ${[...new Set(ctrl)].join('、') || pl} 这样的控制牌，AI 更想${best.length ? `用 ${bl}` : '先不出'}，把大牌留到后面夺回牌权`);
  }
  if (isBomb(played) && !isBomb(best) && delta >= 5) add('R4', `这时用${pt.type === T.KING ? '王炸' : '炸弹'}换不来足够的牌权优势，AI 更想${best.length ? `出 ${bl}` : '先不出'}，把炸弹留在手里`);
  if (!isBomb(played) && isBomb(best) && delta >= 5) add('R4', `AI 认为这里该用 ${bl} ${bt.type === T.KING ? '（王炸）' : '（炸弹）'}夺回牌权`);
  if (mhP !== undefined && mhB !== undefined && mhP > mhB && played.length) add('S1', `打完这手你最少还要 ${mhP} 手才能走完，按 AI 的出法只要 ${mhB} 手`);
  if (leading && (pt.type === T.SINGLE || pt.type === T.PAIR) && CHAIN_TYPES.includes(bt.type) && delta >= 5) {
    add('S2', `有牌权时你先走了小${pt.type === T.SINGLE ? '单张' : '对子'}，AI 更想先清掉${TYPE_NAME[bt.type]} ${bl}，让手牌更快成型，小牌可以等夺回牌权后再走`);
  }
  if (played.length && best.length && pt.type === bt.type && pt.rank === bt.rank && moveKey(played) !== moveKey(best) && [T.T31, T.T32, T.S31, T.S32, T.F42, T.F422].includes(pt.type as never)) {
    const kick = (m: Move) => { const c = countRanks(m); return m.filter((r) => (c.get(r) || 0) < 3); };
    add('S3', `同样是${TYPE_NAME[pt.type]}，AI 会带 ${moveLabel(kick(best))}，而不是 ${moveLabel(kick(played))}`);
  }
  if ((pt.type === T.SINGLE || pt.type === T.PAIR) && delta >= 5) {
    const need = pt.type === T.SINGLE ? 1 : 2;
    const higher = [...uc].filter(([r, n]) => r > (pt.rank || 0) && n >= need).map(([r]) => r);
    const bestSafe = best.length === 0 || bt.type !== pt.type || higher.filter((r) => r > (bt.rank || 0)).length < higher.length;
    if (higher.length && bestSafe && !tags.some((t) => t.code === 'S2') && (pt.rank || 0) >= 11) add('M1', `外面还有 ${higher.map((r) => RANK_LABEL[r]).slice(-3).join('、')} 等更大的${TYPE_NAME[pt.type]}，这手大概率会被压住`);
  }
  {
    const quads = [...uc].filter(([, n]) => n === 4).map(([r]) => r);
    const rocket = (uc.get(20) || 0) + (uc.get(30) || 0) === 2;
    if ((quads.length || rocket) && delta >= 5 && mhP !== undefined && mhP <= 2 && played.length) {
      add('M2', `外面还可能有${rocket ? '王炸' : ''}${rocket && quads.length ? '或' : ''}${quads.length ? `炸弹（${quads.map((r) => RANK_LABEL[r]).join('、')} 四张都没出现）` : ''}，这手把胜负押在了不被炸上`);
    }
  }
  for (const o of opps) {
    if (nl[o] <= 2 && played.length && delta >= 2) {
      const sameType = (nl[o] === 1 && pt.type === T.SINGLE) || (nl[o] === 2 && pt.type === T.PAIR);
      if (!sameType) continue;
      const need = nl[o];
      const top = [...uc].some(([r, n]) => r > (pt.rank || 0) && n >= need);
      if (top) { add('E1', `${relName(user, o)}只剩 ${nl[o]} 张，你却出了${TYPE_NAME[pt.type]} ${pl}，外面还有更大的能顶住`); break; }
    }
  }
  if (mate && nl[mate] === 1 && leading && !(pt.type === T.SINGLE && (pt.rank || 99) <= 10) && bt.type === T.SINGLE) {
    add('C1', `队友只剩 1 张，你有牌权时没有出小单张送他走（AI 推荐 ${bl}）`);
  }
  return tags;
}

function describeAction(st: { played: Move; toBeat: Move; leading: boolean }): string {
  if (!st.played.length) return '选择不出';
  if (st.leading) return `首出 ${moveLabel(st.played)}`;
  return `用 ${moveLabel(st.played)} 压 ${moveLabel(st.toBeat)}`;
}

export function explain(st: StepReview, user: Pos): string {
  const g = GRADE_INFO[st.grade];
  if (st.grade === 'forced') return `第 ${st.turn} 手你${describeAction(st)}，这里只有一种出法。`;
  const head = `第 ${st.turn} 手你${describeAction(st)}。`;
  if (st.grade === 'decided') return head + `此时 AI 估计${user === 'landlord' ? '地主' : '农民'}方胜率 ${fmtP(st.pBest)}，胜负已基本确定，这一手不定级。`;
  if (st.grade === 'best') return head + `和 AI 首选一致（胜率 ${fmtP(st.pBest)}）。` + (st.choices.length > 1 ? `次选 ${moveLabel(st.choices[1].move)} 为 ${fmtP(st.choices[1].p)}。` : '');
  let s = head + `AI 首选 ${moveLabel(st.best)}（胜率 ${fmtP(st.pBest)}），你的选择 ${fmtP(st.pPlayed)}，少了 ${st.delta.toFixed(1)} 个百分点（${g.label}）。`;
  if (st.grade === 'equal') s = head + `AI 首选 ${moveLabel(st.best)}（${fmtP(st.pBest)}），你的选择 ${fmtP(st.pPlayed)}，差距在 2 个百分点以内，可视为等价。`;
  if (st.tags.length) s += st.tags.map((t) => t.text).join('；') + '。';
  if (st.verification) {
    const v = st.verification;
    if (v.confirmed) s += `事后看：用本局真实牌各回放 ${v.n} 局，你的选择赢 ${pct0(v.played)}，AI 首选赢 ${pct0(v.best)}，这个失误站得住。`;
    else s += `不过用本局真实牌各回放 ${v.n} 局，两者差别不明显（你的选择 ${pct0(v.played)}，AI 首选 ${pct0(v.best)}），只能算「AI 倾向」，实战未必更好。`;
  }
  return s;
}

export interface ReviewProgress { done: number; total: number; stage: 'eval' | 'verify' }

/** Evaluate every user decision with the user seat network. Verification is a separate pass. */
export async function computeReview(rec: GameRecord, q: QFn, onProgress?: (p: ReviewProgress) => void): Promise<Review> {
  const rounds = computeRounds(rec.moves);
  const phases = computePhases(rec, rounds);
  const g = new Game(rec.deal);
  const steps: StepReview[] = [];
  const userTs = rec.moves.map((_, t) => t).filter((t) => posAt(t) === rec.user);
  let turn = 0;
  for (let t = 0; t < rec.moves.length; t++) {
    const played = rec.moves[t];
    if (posAt(t) === rec.user) {
      turn++;
      const scored = await scoreActions(g, q, rec.user, true);
      const toBeat = g.toBeat(), by = g.toBeatBy();
      const base = { t, turn, pos: rec.user, hand: g.hands[rec.user].slice(), toBeat, toBeatBy: by, leading: toBeat.length === 0, played, round: rounds[t], phase: phases[t], hinted: rec.hints?.includes(t) };
      let st: StepReview;
      if (scored.length === 1) {
        const p = scored[0].p;
        st = { ...base, best: played, pPlayed: p, pBest: p, choices: [{ move: played, p }], delta: 0, grade: 'forced', tags: [], key: false, text: '' };
      } else {
        const sorted = scored.slice().sort((a, b) => b.q - a.q);
        const choices = sorted.map((s) => ({ move: s.move, p: s.p }));
        const idx = choices.findIndex((c) => moveKey(c.move) === moveKey(played));
        const pPlayed = choices[idx].p, pBest = choices[0].p;
        const delta = Math.max(0, (pBest - pPlayed) * 100);
        const grade = gradeFor(delta, pBest, choices[1]?.p, idx);
        let mhP: number | undefined, mhB: number | undefined;
        if (idx !== 0 && grade !== 'decided') {
          const hand = g.hands[rec.user];
          mhP = minHands(removeCards(hand, played)); mhB = minHands(removeCards(hand, choices[0].move));
        }
        const tags = grade === 'decided' || grade === 'best' || grade === 'equal' ? [] : computeTags(g, rec.user, played, choices[0].move, delta, mhP, mhB);
        st = { ...base, best: choices[0].move, pPlayed, pBest, choices, delta, grade, tags, minHandsPlayed: mhP, minHandsBest: mhB, key: false, text: '' };
      }
      steps.push(st);
      onProgress?.({ done: turn, total: userTs.length, stage: 'eval' });
    }
    g.step(played);
  }
  // key moments: top-3 by Δ with Δ >= 5pp among graded steps (craft §5.1)
  const graded = steps.filter((s) => !['forced', 'decided'].includes(s.grade));
  const keys = graded.filter((s) => s.delta >= 5).sort((a, b) => b.delta - a.delta).slice(0, 3);
  for (const k of keys) { k.key = true; k.verdict = 'pending'; }
  for (const s of steps) s.text = explain(s, rec.user);
  const counts = Object.fromEntries(Object.keys(GRADE_INFO).map((k) => [k, 0])) as Record<Grade, number>;
  for (const s of steps) counts[s.grade]++;
  const nonForced = steps.filter((s) => s.grade !== 'forced');
  const agree = nonForced.filter((s) => s.grade === 'best' || s.grade === 'equal').length;
  const firstP = steps[0]?.pBest ?? 0.5;
  const review: Review = {
    record: rec, steps, rounds, phases,
    summary: {
      decisions: nonForced.length, agreement: nonForced.length ? agree / nonForced.length : 1, counts,
      keyMoments: keys.map((k) => k.t).sort((a, b) => a - b), worst: keys[0]?.t,
      startP: firstP, resultWin: sideOf(rec.user) === rec.winner, headline: '',
    },
  };
  review.summary.headline = headline(review);
  return review;
}

/** Real-deal rollout verification of key moments (craft §5.3). Mutates review steps. */
export async function verifyKeyMoments(rv: Review, q: QFn, rand: () => number, n = 60, tau = 0.1, onProgress?: (p: ReviewProgress) => void): Promise<void> {
  const keys = rv.steps.filter((s) => s.key);
  const total = keys.length * n * 2; let done = 0;
  for (const k of keys) {
    const prefix = rv.record.moves.slice(0, k.t);
    let wp = 0, wb = 0;
    for (let i = 0; i < n; i++) {
      if (await rolloutOnce(rv.record.deal, prefix, k.played, q, rand, tau)) wp++;
      done++; if (done % 6 === 0) onProgress?.({ done, total, stage: 'verify' });
      if (await rolloutOnce(rv.record.deal, prefix, k.best, q, rand, tau)) wb++;
      done++; if (done % 6 === 0) onProgress?.({ done, total, stage: 'verify' });
    }
    const userIsLL = rv.record.user === 'landlord';
    const played = userIsLL ? wp / n : 1 - wp / n, best = userIsLL ? wb / n : 1 - wb / n;
    k.verification = { n, tau, played, best, confirmed: isConfirmed(k.delta, (best - played) * 100) };
    k.verdict = k.verification.confirmed ? 'confirmed' : 'lean';
    k.text = explain(k, rv.record.user);
  }
  onProgress?.({ done: total, total, stage: 'verify' });
  rv.summary.headline = headline(rv);
}

/** same sign as the Q gap and at least half of it (craft §5.3) */
export const isConfirmed = (qDeltaPP: number, rolloutDeltaPP: number) => rolloutDeltaPP > 0 && rolloutDeltaPP >= qDeltaPP / 2;

export function headline(rv: Review): string {
  const { record } = rv;
  const keys = rv.steps.filter((s) => s.key);
  const confirmed = keys.filter((k) => k.verdict === 'confirmed').sort((a, b) => b.delta - a.delta);
  const worst = confirmed[0] || keys.sort((a, b) => b.delta - a.delta)[0];
  const side = record.user === 'landlord' ? '地主' : '农民';
  const win = sideOf(record.user) === record.winner;
  if (!worst) {
    return win ? `这局你作为${side}打得很稳，没有出现 5 个百分点以上的失误。` : `这局你作为${side}没有明显失误，输在牌面本身：开局 AI 估计你方胜率只有 ${pct0(rv.summary.startP)}。`;
  }
  const act = describeAction(worst);
  const tail = worst.verdict === 'confirmed' ? '，真实牌回放也证实了这一点' : worst.verdict === 'lean' ? '（回放未证实，属于 AI 倾向）' : '';
  return `第 ${worst.turn} 手你${act}，AI 估计胜率从 ${pct0(worst.pBest)} 降到 ${pct0(worst.pPlayed)}${tail}。`;
}
