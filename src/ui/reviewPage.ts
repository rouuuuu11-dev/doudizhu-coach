import { moveKey, moveLabel, POSITIONS } from '../engine/cards';
import type { Move, Pos, Rank } from '../engine/cards';
import { Game, posAt } from '../engine/game';
import type { GameRecord } from '../engine/game';
import { GRADE_INFO, PHASE_LABEL, relName, gradeFor } from '../engine/review';
import type { Review, StepReview, Grade, Phase } from '../engine/review';
import { moveType, TYPE_NAME } from '../engine/rules';
import { cardHTML, backHTML, suitsFor } from './card';
import { renderRiver } from './river';
import { counterHTML } from './play';
import { engine, modelState } from './engine';
import type { Progress } from './engine';
import { session, restoreLast } from './session';
import { demo, pct, reduced, sleep, countUp, esc, toast } from './util';

type Face = { rank: number; suit: number };

/** Physical faces per move index (state before move t) */
function buildFaces(rec: GameRecord) {
  const used = new Map<Rank, number>();
  const init: Record<Pos, Face[]> = { landlord: [], landlord_down: [], landlord_up: [] };
  if (rec.suits) for (const s of rec.suits.initial) init[s.pos] = s.cards.slice();
  else for (const p of POSITIONS) init[p] = suitsFor(rec.deal[p], used);
  const handsAt: Record<Pos, Face[]>[] = []; const moves: Face[][] = [];
  const cur: Record<Pos, Face[]> = { landlord: init.landlord.slice(), landlord_down: init.landlord_down.slice(), landlord_up: init.landlord_up.slice() };
  rec.moves.forEach((m, t) => {
    handsAt.push({ landlord: cur.landlord.slice(), landlord_down: cur.landlord_down.slice(), landlord_up: cur.landlord_up.slice() });
    const p = posAt(t); const out: Face[] = [];
    m.forEach((r, i) => {
      const suit = rec.suits?.moves[t]?.[i];
      let idx = cur[p].findIndex((c) => c.rank === r && (suit === undefined || c.suit === suit));
      if (idx < 0) idx = cur[p].findIndex((c) => c.rank === r);
      out.push(cur[p][idx]); cur[p].splice(idx, 1);
    });
    moves.push(out);
  });
  handsAt.push({ landlord: cur.landlord.slice(), landlord_down: cur.landlord_down.slice(), landlord_up: cur.landlord_up.slice() });
  return { handsAt, moves };
}

const SEAT_OF = (user: Pos, p: Pos): 'me' | 'right' | 'left' => (p === user ? 'me' : relName(user, p) === '下家' ? 'right' : 'left');
const sortDesc = (a: Face[]) => a.slice().sort((x, y) => y.rank - x.rank || x.suit - y.suit);
const sortAsc = (a: Face[]) => a.slice().sort((x, y) => x.rank - y.rank || x.suit - y.suit);
const clamp01 = (p: number) => Math.min(1, Math.max(0, p));
// the WP head is a regression output and can stray slightly outside [-1,1]; display as a probability
const fmt = (p: number) => (Number.isNaN(p) ? '—' : `${(clamp01(p) * 100).toFixed(1).replace(/\.0$/, '')}%`);

export function renderReview(app: HTMLElement, which: string, params: URLSearchParams) {
  let rv: Review;
  let aiPlay: { moves: Move[]; winner: string | null } | null = null;
  if (which === 'demo') { rv = demo.review; aiPlay = demo.aiPlay; }
  else {
    if (!restoreLast() || !session.review) { app.innerHTML = `<div class="page empty lacquer"><div class="glass emptycard"><h2>还没有可复盘的牌局</h2><p class="muted">先打一局，或者看看示范复盘。</p><div class="ctas"><a class="btn gold" href="#/play">开一局</a><a class="btn outline-gold" href="#/review/demo">看示范复盘</a></div></div></div>`; return; }
    rv = session.review; aiPlay = session.aiPlay as never;
  }
  const rec = rv.record; const user = rec.user;
  let faces = buildFaces(rec);
  const n = rec.moves.length;
  const stepAt = new Map<number, StepReview>(rv.steps.map((s) => [s.t, s]));
  const keyTs = () => rv.steps.filter((s) => s.key).map((s) => s.t).sort((a, b) => a - b);
  const initT = params.get('t');
  let t = initT !== null ? Math.max(0, Math.min(n - 1, Number(initT))) : -1; // -1 = report view
  let view: 'report' | 'step' = t >= 0 ? 'step' : 'report';
  if (t < 0) t = rv.summary.keyMoments[0] ?? rv.steps[0].t;
  let open = localStorage.getItem('dz-open') !== '0'; // 明牌
  let auto = 0;
  let branch: { fromT: number; points: { t: number; p: number }[]; win: boolean | null } | null = null;
  let ghost: { moves: Move[]; label: string; win: boolean | null; fromT: number } | null = null;
  let retry: { sel: Set<number> } | null = null;
  let alive = true;

  const sideName = user === 'landlord' ? '地主' : '农民';
  app.innerHTML = `
  <div class="page review" id="rvRoot">
    <header class="rbar">
      <a class="btn sm ghost" href="#/" aria-label="返回首页">← 首页</a>
      <div class="rtitle"><span class="seal sm">复</span><div><b>${which === 'demo' ? '示范复盘' : '本局复盘'}</b><span class="muted"> · 你执${sideName} · ${rec.winner === 'landlord' ? '地主胜' : '农民胜'}</span></div></div>
      <div class="rbar-r">
        <div class="seg" role="group" aria-label="看牌方式"><button id="vOpen" aria-pressed="${open}">明牌</button><button id="vThen" aria-pressed="${!open}">当时视角</button></div>
        ${which === 'demo' ? '<a class="btn sm gold" href="#/play">开一局</a>' : '<a class="btn sm" href="#/play">再来一局</a>'}
      </div>
    </header>
    <div class="rgrid">
      <section class="rtable lacquer rim" id="rtable" aria-label="复盘牌桌">
        <div class="counter in" id="rcounter"></div>
        <div class="rseat left" id="rs-left"></div>
        <div class="rseat right" id="rs-right"></div>
        <div class="rb3" id="rb3"></div>
        <div class="zone z-left" id="rz-left"></div>
        <div class="zone z-right" id="rz-right"></div>
        <div class="zone z-me" id="rz-me"></div>
        <div class="rmine" id="rs-me"></div>
        <div class="ghostlabel" id="ghostlabel" hidden></div>
      </section>
      <aside class="rcoach glass" id="rcoach" aria-live="polite"></aside>
      <section class="rriver" aria-label="胜率河">
        <div class="rr-head"><b>胜率河</b><span class="muted">${sideName}方 AI 估计胜率 · 只用你座位的网络 · 点击跳到那一手</span><span class="rr-legend">${(['best', 'equal', 'inaccuracy', 'mistake', 'blunder'] as Grade[]).map((g) => `<i style="background:${GRADE_INFO[g].color}"></i>${GRADE_INFO[g].label}`).join('')}<i class="k"></i>关键手</span></div>
        <div class="rv-host" id="rriver"></div>
      </section>
      <section class="rstrip" id="rstrip" aria-label="出牌记录"></section>
      <nav class="rplay" aria-label="播放控制">
        <button class="btn sm" id="pFirst" aria-label="第一手">⏮</button>
        <button class="btn sm" id="pPrev" aria-label="上一手">◀ <span class="hide-s">上一手</span></button>
        <button class="btn sm" id="pAuto" aria-label="自动播放">▶ <span class="hide-s">自动</span></button>
        <button class="btn sm" id="pNext" aria-label="下一手"><span class="hide-s">下一手</span> ▶</button>
        <button class="btn sm gold" id="pKey">下一个关键时刻 →</button>
        <span class="rpos num" id="rpos"></span>
      </nav>
    </div>
  </div>`;
  const $ = <E extends HTMLElement = HTMLElement>(s: string) => app.querySelector(s) as E;
  const coach = $('#rcoach'), riverHost = $('#rriver');

  // ---------- table ----------
  function zoneAt(t0: number) {
    // zones = current trick before move t0
    const z: Record<Pos, { faces: Face[]; pass: boolean } | null> = { landlord: null, landlord_down: null, landlord_up: null };
    let fadedFrom = false;
    for (let i = 0; i < t0; i++) {
      const free = i === 0 || (rec.moves[i - 1].length === 0 && rec.moves[i - 2]?.length === 0);
      if (free) { z.landlord = z.landlord_down = z.landlord_up = null; }
      z[posAt(i)] = { faces: faces.moves[i], pass: rec.moves[i].length === 0 };
    }
    if (t0 < n && t0 > 0 && rec.moves[t0 - 1].length === 0 && rec.moves[t0 - 2]?.length === 0) fadedFrom = true;
    return { z, faded: fadedFrom };
  }
  function handRow(fs: Face[], pos: Pos, cls = '', mark?: { played: Face[]; best?: Move }) {
    const playedSet = new Set(mark?.played || []);
    const bestLeft = mark?.best ? mark.best.slice() : [];
    const order = pos === user ? sortDesc(fs) : sortAsc(fs);
    return `<div class="hrow ${cls}">${order.map((f) => {
      let c = '';
      if (playedSet.has(f)) c += ' up';
      const bi = bestLeft.indexOf(f.rank);
      if (bi >= 0 && mark?.best) { c += ' bestmark'; bestLeft.splice(bi, 1); }
      return cardHTML(f, c);
    }).join('')}</div>`;
  }
  function renderTable() {
    const showT = Math.min(t, n);
    const hands = faces.handsAt[showT];
    const st = stepAt.get(showT);
    const actor = showT < n ? posAt(showT) : null;
    const g = Game.fromMoves(rec.deal, rec.moves.slice(0, showT));
    const seen: Rank[] = [...g.hands[user], ...g.played.landlord, ...g.played.landlord_down, ...g.played.landlord_up];
    $('#rcounter').innerHTML = counterHTML(seen);
    for (const p of POSITIONS) {
      const seat = SEAT_OF(user, p);
      const role = p === 'landlord' ? '<span class="chip ll">地主</span>' : '<span class="chip pe">农民</span>';
      const isActor = actor === p;
      const mark = isActor && showT < n ? { played: ghost || retry ? [] : faces.moves[showT], best: st && st.grade !== 'forced' && moveKey(st.best) !== moveKey(st.played) && !ghost && !retry ? st.best : undefined } : undefined;
      if (seat === 'me') {
        $('#rs-me').innerHTML = `<div class="rs-tag">${role}<span class="muted">你 · ${hands[p].length} 张</span>${isActor ? '<span class="turn">该你出</span>' : ''}${mark?.best ? '<span class="bm-legend"><i></i>AI 首选</span>' : ''}</div>${handRow(hands[p], p, 'mine' + (retry ? ' retry' : ''), mark)}`;
      } else {
        const body = open ? handRow(hands[p], p, 'opp', mark) : `<div class="hrow opp backs">${backHTML()}<span class="bcount num">× ${hands[p].length}</span></div>`;
        $(`#rs-${seat}`).innerHTML = `<div class="rs-tag ${isActor ? 'act' : ''}">${role}<b>${relName(user, p)}</b><span class="num">${hands[p].length} 张</span>${hands[p].length <= 2 && hands[p].length ? '<span class="chip ll">报' + (hands[p].length === 1 ? '单' : '双') + '</span>' : ''}</div>${body}`;
      }
    }
    // bottom cards
    $('#rb3').innerHTML = `<small>底牌</small>${suitsFor(rec.deal.bottom, new Map()).map((f) => cardHTML(f, 'mini')).join('')}`;
    // zones
    const { z, faded } = zoneAt(showT);
    for (const p of POSITIONS) {
      const seat = SEAT_OF(user, p); const zz = z[p]; const el = $(`#rz-${seat}`);
      el.classList.toggle('faded', faded);
      el.innerHTML = !zz ? '' : zz.pass ? '<div class="pass">不出</div>' : `<div class="zcards">${sortAsc(zz.faces).map((f) => cardHTML(f)).join('')}</div>`;
    }
    // the move being reviewed lands in its owner's zone, stamped with its grade (Balatro-style sequence)
    if (showT < n && !ghost && !retry && view === 'step') {
      const p = posAt(showT); const seat = SEAT_OF(user, p); const el = $(`#rz-${seat}`);
      if (showT > 0 && rec.moves[showT - 1].length === 0 && rec.moves[showT - 2]?.length === 0) for (const s2 of ['me', 'left', 'right']) if (s2 !== seat) $(`#rz-${s2}`).innerHTML = '';
      el.classList.remove('faded');
      const m = rec.moves[showT];
      const badge = st && !['forced', 'decided'].includes(st.grade) ? `<i class="gb ${st.grade} zstamp ${reduced() ? '' : 'stamp'}">${GRADE_INFO[st.grade].sym}</i>` : '';
      el.innerHTML = `<div class="zpend">${m.length ? `<div class="zcards">${sortAsc(faces.moves[showT]).map((f) => cardHTML(f)).join('')}</div>` : '<div class="pass">不出</div>'}${badge}</div>`;
      if (!reduced()) (el.firstElementChild as HTMLElement).animate([{ opacity: 0, transform: seat === 'me' ? 'translateY(26px)' : seat === 'left' ? 'translateX(-26px)' : 'translateX(26px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    $('#rtable').classList.toggle('desat', !!st && st.grade === 'blunder' && view === 'step' && !ghost);
  }

  // ---------- coach ----------
  function verdictChip(s: StepReview) {
    if (!s.key) return '';
    if (s.verdict === 'confirmed') return '<span class="chip gold">✦ 真实牌回放已证实</span>';
    if (s.verdict === 'lean') return '<span class="chip">AI 倾向 · 回放未证实</span>';
    const vp = which !== 'demo' ? session.verifyProgress : null;
    return `<span class="chip">回放验证中${vp ? ` ${Math.round((vp.done / vp.total) * 100)}%` : '…'}</span>`;
  }
  function choiceRow(label: string, m: Move, p: number, best: number, cls: string, showDelta = true) {
    const d = showDelta ? (clamp01(best) - clamp01(p)) * 100 : 0;
    const faces2 = suitsFor(m, new Map());
    return `<div class="crow ${cls}"><div class="cl">${label}</div><div class="cm">${m.length ? faces2.map((f) => cardHTML(f, 'mini')).join('') : '<span class="pass sm">不出</span>'}</div><div class="cp"><span class="num">${fmt(p)}</span>${d > 0.05 ? `<small class="num">−${d.toFixed(1)}</small>` : ''}</div><div class="cbar"><i style="width:${Math.max(2, clamp01(p) * 100)}%"></i></div></div>`;
  }
  function renderCoach(animate = true) {
    if (view === 'report') return renderReport();
    const st = stepAt.get(t);
    if (!st) {
      const p = posAt(t); const m = rec.moves[t];
      coach.innerHTML = `<div class="cc-head"><button class="btn sm ghost" id="toReport">← 报告</button><span class="muted">第 ${t + 1} 步 · 共 ${n} 步</span></div>
        <div class="cc-ai"><span class="chip ${p === 'landlord' ? 'll' : 'pe'}">${relName(user, p)} · ${p === 'landlord' ? '地主' : '农民'}</span><h3>${m.length ? `${relName(user, p)}出 ${moveLabel(m)}` : `${relName(user, p)}不出`}</h3><p class="muted">${m.length ? TYPE_NAME[moveType(m).type] : ''}这是 AI 的出牌。复盘只评估你自己的出法；对手网络的胜率和你的不在同一口径，所以不画进曲线。</p><button class="btn sm" id="nextMine">跳到你的下一手 →</button></div>`;
      bindCoach(); return;
    }
    const gi = GRADE_INFO[st.grade];
    const graded = !['forced', 'decided'].includes(st.grade);
    const top = st.choices.slice(0, 3);
    const playedIdx = st.choices.findIndex((c) => moveKey(c.move) === moveKey(st.played));
    const rows = top.map((c, i) => choiceRow(i === 0 ? 'AI 首选' : `第 ${i + 1} 选`, c.move, c.p, st.pBest, (i === playedIdx ? 'you ' : '') + (i === 0 ? 'best' : ''), graded)).join('') + (playedIdx > 2 ? choiceRow('你出的', st.played, st.pPlayed, st.pBest, 'you', graded) : '');
    coach.innerHTML = `<div class="cc-head"><button class="btn sm ghost" id="toReport">← 报告</button><span class="muted">你的第 ${st.turn} 手 · ${PHASE_LABEL[st.phase]} · 第 ${st.round} 轮</span></div>
      <div class="cc-title"><i class="gb ${st.grade} ${animate ? 'stamp' : ''}" style="${animate ? 'animation-delay:420ms' : ''}">${gi.sym}</i><div><h3>${st.played.length ? moveLabel(st.played) : '不出'} · ${gi.label}</h3><span class="muted">${st.leading ? '你有牌权' : `要压 ${relName(user, st.toBeatBy!)}的 ${moveLabel(st.toBeat)}`}${st.hinted ? ' · <span class="hinted">用过提示</span>' : ''}</span></div>
        ${graded ? `<div class="cc-p"><span class="num" id="pRoll">${pct(st.pBest)}</span><small class="num">${pct(st.pBest)} → ${pct(st.pPlayed)}</small></div>` : ''}</div>
      <div class="cc-chips">${verdictChip(st)}${st.tags.map((tg) => `<span class="chip tag" title="${esc(tg.text)}">${tg.code} ${tg.name}</span>`).join('')}</div>
      <p class="cc-text">${esc(st.text)}</p>
      ${st.grade !== 'forced' ? `<div class="crows" role="table" aria-label="AI 前三选择">${rows}</div>` : ''}
      <div class="cc-btns">
        ${st.grade !== 'forced' ? `<button class="btn sm" id="bGhost">推演后续</button><button class="btn sm" id="bRetry">重打这一手</button>` : ''}
        <button class="btn sm gold" id="bNextKey">下一个关键时刻 →</button>
      </div>
      <div id="ccExtra"></div>`;
    if (graded && animate && !reduced()) setTimeout(() => { const el = coach.querySelector('#pRoll') as HTMLElement | null; if (el) rollPct(el, st.pBest, st.pPlayed); }, 120);
    else if (graded) (coach.querySelector('#pRoll') as HTMLElement).textContent = pct(st.pPlayed);
    bindCoach();
  }
  function rollPct(el: HTMLElement, a: number, b: number) {
    const t0 = performance.now();
    const tick = (now: number) => { const k = Math.min(1, (now - t0) / 300); const e = 1 - Math.pow(1 - k, 3); el.textContent = `${Math.round((a + (b - a) * e) * 100)}%`; if (k < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  function phaseWorst(ph: Phase): Grade | null {
    const order: Grade[] = ['blunder', 'mistake', 'inaccuracy', 'equal', 'best'];
    const gs = rv.steps.filter((s) => s.phase === ph).map((s) => s.grade);
    if (!gs.length) return null;
    return order.find((g) => gs.includes(g)) || 'best';
  }
  function renderReport() {
    const s = rv.summary; const c = s.counts;
    const keys = rv.steps.filter((x) => x.key);
    const vp = which !== 'demo' && session.verifying ? session.verifyProgress : null;
    coach.innerHTML = `<div class="rep">
      <p class="eyebrow">复盘报告</p>
      <p class="rep-head serif">「${esc(s.headline)}」</p>
      <div class="rep-nums">
        <div class="rep-acc"><span class="num" id="repAcc">0</span><small>%</small><em>AI 一致率</em><span class="muted tiny">${s.decisions} 个有选择的出牌点里，与 AI 首选相同或差距 &lt;2 个百分点的比例</span></div>
        <div class="rep-start"><span class="num">${pct(s.startP)}</span><em>开局胜率</em><span class="muted tiny">发牌后 AI 估计你方胜率</span></div>
      </div>
      <div class="rep-g">${(['best', 'equal', 'inaccuracy', 'mistake', 'blunder'] as Grade[]).map((g) => `<span><i class="gb ${g}">${GRADE_INFO[g].sym}</i><b class="num">${c[g]}</b>${GRADE_INFO[g].label}</span>`).join('')}</div>
      <div class="rep-ph">${(['open', 'mid', 'end'] as Phase[]).map((ph) => { const w = phaseWorst(ph); return `<span>${PHASE_LABEL[ph]} ${w ? `<i class="gb ${w}">${GRADE_INFO[w].sym}</i>` : '<i class="muted">—</i>'}</span>`; }).join('')}</div>
      <div class="rep-keys">${keys.length ? keys.sort((a, b) => a.t - b.t).map((k) => `<button class="kbtn" data-t="${k.t}"><i class="gb ${k.grade}">${GRADE_INFO[k.grade].sym}</i><span>第 ${k.turn} 手 · ${k.played.length ? moveLabel(k.played) : '不出'}</span><span class="num">${pct(k.pBest)}→${pct(k.pPlayed)}</span>${k.verdict === 'confirmed' ? '<em class="ok">已证实</em>' : k.verdict === 'lean' ? '<em>AI 倾向</em>' : '<em>验证中</em>'}</button>`).join('') : '<p class="muted">没有 Δ≥5 个百分点的关键手。</p>'}
        ${vp ? `<div class="loader"><span>关键手真实牌回放</span><div class="bar"><i style="width:${(vp.done / vp.total) * 100}%"></i></div></div>` : ''}</div>
      <div class="rep-btns"><button class="btn gold" id="fromKey" ${keys.length ? '' : 'disabled'}>从关键时刻开始</button><button class="btn" id="fromStart">逐手复盘</button></div>
      <div class="rep-dup" id="repDup"><div><b>复式挑战</b><span class="muted">同一副牌，让 AI 坐你的位置从头打一遍</span></div><button class="btn sm outline-gold" id="bDup">看 AI 怎么打</button></div>
      <p class="fine">胜率来自 DouZero WP 模型的估计，只对 AI 自对弈校准过，没有对真人校准；失误不能相加。<a href="#/about">了解局限</a></p>
    </div>`;
    countUp(coach.querySelector('#repAcc') as HTMLElement, Math.round(s.agreement * 100));
    coach.querySelectorAll('.kbtn').forEach((b) => b.addEventListener('click', () => go(Number((b as HTMLElement).dataset.t), true)));
    coach.querySelector('#fromKey')?.addEventListener('click', () => go(keyTs()[0], true));
    coach.querySelector('#fromStart')?.addEventListener('click', () => go(rv.steps[0].t, true));
    coach.querySelector('#bDup')?.addEventListener('click', duplicate);
    if (aiPlay) showDup();
  }
  function showDup() {
    const el = coach.querySelector('#repDup'); if (!el || !aiPlay) return;
    const g = new Game(rec.deal); const mine: string[] = [];
    for (const m of aiPlay.moves) { if (g.acting === user && mine.length < 5) mine.push(m.length ? moveLabel(m) : '不出'); g.step(m); }
    const aiWin = (aiPlay.winner === 'landlord') === (user === 'landlord');
    el.innerHTML = `<div><b>复式挑战 · AI 代你执${sideName}</b><span class="${aiWin ? 'okc' : 'muted'}">${aiWin ? 'AI 赢下了这副牌' : 'AI 也没能赢下这副牌'}（共 ${aiPlay.moves.length} 手；你这局${rv.summary.resultWin ? '赢' : '输'}了）</span><span class="muted tiny">AI 的前几手：${mine.map(esc).join(' · ')}</span></div>`;
  }
  async function duplicate() {
    const b = coach.querySelector('#bDup') as HTMLButtonElement; b.disabled = true; b.textContent = '加载模型…';
    try {
      await loadAll((p) => { b.textContent = `模型 ${Math.round((p.done / p.total) * 100)}%`; });
      b.textContent = 'AI 对局中…';
      const res = await engine.playout(rec.deal, []);
      aiPlay = res; if (which !== 'demo') session.aiPlay = res as never;
      showDup();
    } catch (e) { b.textContent = '失败：' + (e as Error).message; }
  }
  function loadAll(onP: (p: Progress) => void) { return engine.load(['landlord', 'landlord_down', 'landlord_up'], onP); }

  function bindCoach() {
    coach.querySelector('#toReport')?.addEventListener('click', () => { view = 'report'; stopGhost(); renderAll(false); });
    coach.querySelector('#nextMine')?.addEventListener('click', () => { const nx = rv.steps.find((s) => s.t > t); if (nx) go(nx.t); });
    coach.querySelector('#bNextKey')?.addEventListener('click', nextKey);
    coach.querySelector('#bGhost')?.addEventListener('click', () => runGhost(null));
    coach.querySelector('#bRetry')?.addEventListener('click', startRetry);
  }

  // ---------- 推演后续 ----------
  async function runGhost(alt: Move | null) {
    const st = stepAt.get(t); if (!st) return;
    const extra = coach.querySelector('#ccExtra') as HTMLElement;
    const first = alt || st.best;
    extra.innerHTML = `<div class="loader"><span>${modelState.loaded.size < 3 ? '加载三家 AI 模型' : 'AI 推演中'}</span><div class="bar"><i id="gbar"></i></div></div>`;
    try {
      await loadAll((p) => { const b = coach.querySelector('#gbar') as HTMLElement | null; if (b) b.style.width = `${(p.done / p.total) * 100}%`; });
      const res = await engine.playout(rec.deal, [...rec.moves.slice(0, t), first], user);
      const win = res.winner === null ? null : (res.winner === 'landlord') === (user === 'landlord');
      const pts = [{ t, p: st.choices.find((c) => moveKey(c.move) === moveKey(first))?.p ?? st.pBest }, ...res.userP];
      branch = { fromT: t, points: pts, win };
      drawRiver();
      const seq = [first, ...res.moves];
      ghost = { moves: seq, label: alt ? '你重打的这一手' : 'AI 首选', win, fromT: t };
      extra.innerHTML = `<div class="ghostres"><p><b>${alt ? '按你重打的出法' : `按 AI 首选 ${moveLabel(first)}`}</b>，三家都用 AI 打完：<b class="${win ? 'okc' : 'badc'}">${win ? '你方赢' : '你方输'}</b>（再走 ${seq.length} 手）。</p><p class="muted">这是 AI 自对弈的一条线，不代表真人一定会这样应对。</p><button class="btn sm ghost" id="stopGhost">收起推演</button></div>`;
      extra.querySelector('#stopGhost')?.addEventListener('click', () => { stopGhost(); renderAll(false); });
      await playGhost(seq.slice(0, 5));
    } catch (e) { extra.innerHTML = `<p class="badc">推演失败：${esc((e as Error).message)}</p>`; }
  }
  async function playGhost(seq: Move[]) {
    const lab = $('#ghostlabel');
    const g = Game.fromMoves(rec.deal, rec.moves.slice(0, t));
    const cur: Record<Pos, Face[]> = { landlord: faces.handsAt[t].landlord.slice(), landlord_down: faces.handsAt[t].landlord_down.slice(), landlord_up: faces.handsAt[t].landlord_up.slice() };
    renderTable();
    for (let i = 0; i < seq.length && ghost && alive; i++) {
      const p = g.acting; const m = seq[i];
      const free = g.toBeat().length === 0;
      if (free) for (const s of ['me', 'left', 'right']) $(`#rz-${s}`).innerHTML = '';
      const fs: Face[] = []; for (const r of m) { const k = cur[p].findIndex((c) => c.rank === r); fs.push(cur[p][k]); cur[p].splice(k, 1); }
      g.step(m);
      const seat = SEAT_OF(user, p);
      const z = $(`#rz-${seat}`); z.classList.remove('faded');
      z.innerHTML = m.length ? `<div class="zcards ghost">${sortAsc(fs).map((f) => cardHTML(f)).join('')}</div>` : '<div class="pass ghost">不出</div>';
      lab.hidden = false; lab.textContent = `推演 ${i + 1}/${seq.length} · ${relName(user, p)}${m.length ? '出 ' + moveLabel(m) : '不出'}`;
      if (!reduced()) (z.firstElementChild as HTMLElement).animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 0.62, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
      // update hands display while ghosting
      for (const pp of POSITIONS) { const s2 = SEAT_OF(user, pp); const host = s2 === 'me' ? $('#rs-me .hrow') : $(`#rs-${s2} .hrow`); if (host && (s2 === 'me' || open)) host.outerHTML = handRow(cur[pp], pp, s2 === 'me' ? 'mine' : 'opp'); }
      await sleep(reduced() ? 250 : 700);
    }
  }
  function stopGhost() { ghost = null; branch = null; $('#ghostlabel').hidden = true; }

  // ---------- 重打这一手 ----------
  function startRetry() {
    const st = stepAt.get(t); if (!st) return;
    stopGhost(); retry = { sel: new Set() };
    renderTable(); drawRiver();
    const extra = coach.querySelector('#ccExtra') as HTMLElement;
    extra.innerHTML = `<div class="retrybox"><b>重打这一手</b><span class="muted">在下方你的手牌里点选，再按「出这手」。可以无限重试。</span><div class="rb"><span class="selinfo" id="rsel"></span><button class="btn sm" id="rPass" ${st.leading ? 'disabled' : ''}>不出</button><button class="btn sm gold" id="rGo" disabled>出这手</button><button class="btn sm ghost" id="rCancel">取消</button></div><div id="rres"></div></div>`;
    const mine = $('#rs-me');
    const sorted = sortDesc(faces.handsAt[t][user]);
    const upd = () => {
      const m = sorted.filter((_, i) => retry!.sel.has(i)).map((f) => f.rank).sort((a, b) => a - b);
      const hit = st.choices.find((c) => moveKey(c.move) === moveKey(m));
      ($('#rGo') as HTMLButtonElement).disabled = !hit || !m.length;
      const info = $('#rsel'); info.textContent = !m.length ? '' : hit ? `${TYPE_NAME[moveType(m).type]} · 可以出` : moveType(m).type === 15 ? '不成牌型' : '管不上'; info.className = 'selinfo ' + (hit ? 'ok' : 'bad');
      [...mine.querySelectorAll('.hrow .card')].forEach((el, i) => el.classList.toggle('sel', retry!.sel.has(i)));
    };
    mine.querySelectorAll('.hrow .card').forEach((el, i) => { (el as HTMLElement).tabIndex = 0; el.setAttribute('role', 'button'); el.addEventListener('click', () => { if (!retry) return; if (retry.sel.has(i)) retry.sel.delete(i); else retry.sel.add(i); upd(); }); });
    const judge = (m: Move) => {
      const hit = st.choices.find((c) => moveKey(c.move) === moveKey(m)); if (!hit) return;
      const idx = st.choices.indexOf(hit);
      const d = (st.pBest - hit.p) * 100;
      const g = gradeFor(d, st.pBest, st.choices[1]?.p, idx);
      const vsOld = (hit.p - st.pPlayed) * 100;
      const msg = g === 'best' ? '★ 正是 AI 的首选！' : g === 'equal' ? '✓ 与 AI 首选几乎等价' : vsOld > 0.5 ? `${GRADE_INFO[g].sym} 比原来好 ${vsOld.toFixed(1)} 个百分点，但还有更好的` : vsOld < -0.5 ? `${GRADE_INFO[g].sym} 比原来还差 ${(-vsOld).toFixed(1)} 个百分点` : `${GRADE_INFO[g].sym} 和原来差不多`;
      $('#rres').innerHTML = `<div class="rres"><i class="gb ${g} stamp">${GRADE_INFO[g].sym}</i><div><b>${msg}</b><span class="muted num">${m.length ? moveLabel(m) : '不出'} · 胜率 ${fmt(hit.p)}（AI 首选 ${fmt(st.pBest)}）</span></div><button class="btn sm" id="rPlayout">推演这一手</button></div>`;
      $('#rPlayout').addEventListener('click', () => { const keep = m; retry = null; renderTable(); runGhost(keep); });
    };
    $('#rGo').addEventListener('click', () => { const m = sorted.filter((_, i) => retry!.sel.has(i)).map((f) => f.rank).sort((a, b) => a - b); judge(m); });
    $('#rPass').addEventListener('click', () => judge([]));
    $('#rCancel').addEventListener('click', () => { retry = null; renderAll(false); });
  }

  // ---------- river / strip / nav ----------
  function drawRiver() { renderRiver(riverHost, rv, { mode: 'full', selected: view === 'step' ? t : undefined, branch, onSelect: (tt) => go(tt), animate: false }); }
  function renderStrip() {
    const rows: Pos[] = [user, POSITIONS[(POSITIONS.indexOf(user) + 1) % 3], POSITIONS[(POSITIONS.indexOf(user) + 2) % 3]];
    const cols = rec.moves.map((m, i) => {
      const p = posAt(i); const s = stepAt.get(i);
      return `<button class="sc ${i === t && view === 'step' ? 'cur' : ''} ${s?.key ? 'key' : ''}" data-t="${i}" style="grid-row:${rows.indexOf(p) + 2};grid-column:${Math.floor(i / 3) + 2}" aria-label="第 ${i + 1} 步 ${relName(user, p)} ${m.length ? moveLabel(m) : '不出'}">${s && !['forced'].includes(s.grade) ? `<i class="sd" style="background:${GRADE_INFO[s.grade].color}"></i>` : ''}${m.length ? esc(moveLabel(m).replace(/ /g, '')) : '<span class="muted">—</span>'}</button>`;
    }).join('');
    const heads = rows.map((p, r) => `<div class="sh" style="grid-row:${r + 2}">${relName(user, p)}<small>${p === 'landlord' ? '地主' : '农民'}</small></div>`).join('');
    const nums = Array.from({ length: Math.ceil(n / 3) }, (_, i) => `<div class="sn num" style="grid-column:${i + 2}">${i + 1}</div>`).join('');
    const el = $('#rstrip');
    el.innerHTML = `<div class="sgrid" style="grid-template-columns:56px repeat(${Math.ceil(n / 3)}, minmax(64px, max-content))">${heads}${nums}${cols}</div>`;
    el.querySelectorAll('.sc').forEach((b) => b.addEventListener('click', () => go(Number((b as HTMLElement).dataset.t))));
    const cur = el.querySelector('.sc.cur') as HTMLElement | null;
    if (cur) el.scrollTo({ left: cur.offsetLeft - el.clientWidth / 2, behavior: reduced() ? 'auto' : 'smooth' });
  }
  function renderAll(animate = true) {
    renderTable(); renderCoach(animate); drawRiver(); renderStrip();
    $('#rpos').textContent = view === 'step' ? `${t + 1} / ${n}` : '报告';
    ($('#pAuto') as HTMLElement).innerHTML = auto ? '❚❚ <span class="hide-s">暂停</span>' : '▶ <span class="hide-s">自动</span>';
  }
  function go(tt: number, fromReport = false) {
    stopGhost(); retry = null;
    t = Math.max(0, Math.min(n - 1, tt)); view = 'step';
    void fromReport;
    renderAll(true);
    history.replaceState(null, '', `#/review/${which}?t=${t}`);
  }
  function nextKey() {
    const ks = keyTs(); if (!ks.length) { toast('这局没有关键手'); return; }
    const nx = ks.find((k) => k > t) ?? ks[0];
    if (view === 'step' && nx <= t) toast('已回到第一个关键时刻');
    go(nx);
  }
  $('#pFirst').addEventListener('click', () => go(0));
  $('#pPrev').addEventListener('click', () => go(view === 'report' ? 0 : t - 1));
  $('#pNext').addEventListener('click', () => go(view === 'report' ? 0 : t + 1));
  $('#pKey').addEventListener('click', nextKey);
  $('#pAuto').addEventListener('click', () => toggleAuto());
  function toggleAuto() {
    if (auto) { clearInterval(auto); auto = 0; renderAll(false); return; }
    if (view === 'report') go(0);
    auto = window.setInterval(() => { if (t >= n - 1) { clearInterval(auto); auto = 0; renderAll(false); return; } go(t + 1); }, 1100);
    renderAll(false);
  }
  $('#vOpen').addEventListener('click', () => { open = true; localStorage.setItem('dz-open', '1'); $('#vOpen').setAttribute('aria-pressed', 'true'); $('#vThen').setAttribute('aria-pressed', 'false'); renderTable(); });
  $('#vThen').addEventListener('click', () => { open = false; localStorage.setItem('dz-open', '0'); $('#vOpen').setAttribute('aria-pressed', 'false'); $('#vThen').setAttribute('aria-pressed', 'true'); renderTable(); });
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input,select,textarea') || retry) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(view === 'report' ? 0 : t + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(t - 1); }
    else if (e.key.toLowerCase() === 'n') nextKey();
  };
  window.addEventListener('keydown', onKey);
  let rto = 0;
  const onResize = () => { clearTimeout(rto); rto = window.setTimeout(() => drawRiver(), 100); };
  window.addEventListener('resize', onResize);
  // live updates while verification runs (own games)
  const onSession = () => {
    if (which === 'demo' || !session.review || !alive) return;
    if (session.review !== rv) { rv = session.review; stepAt.clear(); rv.steps.forEach((s) => stepAt.set(s.t, s)); faces = buildFaces(rv.record); }
    if (!ghost && !retry) { renderCoach(false); drawRiver(); }
  };
  session.listeners.add(onSession);
  renderAll(true);
  if (view === 'report' && !reduced()) renderRiver(riverHost, rv, { mode: 'full', onSelect: (tt) => go(tt), animate: true });
  return () => { alive = false; clearInterval(auto); window.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize); session.listeners.delete(onSession); };
}
