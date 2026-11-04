import { physicalDeck, shuffle, rng, POSITIONS, moveKey, moveLabel, RANK_LABEL } from '../engine/cards';
import type { Card, Move, Pos, Rank } from '../engine/cards';
import { Game } from '../engine/game';
import type { GameRecord } from '../engine/game';
import { moveType, T, TYPE_NAME, isBomb } from '../engine/rules';
import { uniqueActions } from '../engine/ai';
import { GRADE_INFO } from '../engine/review';
import { cardEl, cardHTML, backHTML } from './card';
import { engine, modelState } from './engine';
import type { Progress } from './engine';
import { session, startReview } from './session';
import { renderRiver } from './river';
import { reduced, sleep, pct, countUp } from './util';

// seat 0 = you (bottom), 1 = right (your 下家), 2 = left (your 上家)
const SEAT_CLASS = ['me', 'right', 'left'];
const AI_NAME = ['你', '梅', '竹'];
const SPEED: Record<string, number> = { slow: 1150, mid: 720, fast: 300 };

export function renderPlay(app: HTMLElement, params: URLSearchParams) {
  const seed = Number(params.get('seed')) || (Date.now() % 2147483647);
  const deck = shuffle(physicalDeck(), rng(seed));
  const sortDesc = (a: Card[]) => a.slice().sort((x, y) => y.rank - x.rank || x.suit - y.suit);
  const hands: Card[][] = [sortDesc(deck.slice(0, 17)), sortDesc(deck.slice(17, 34)), sortDesc(deck.slice(34, 51))];
  const bottom = deck.slice(51).sort((x, y) => x.rank - y.rank);
  let L = -1; // landlord seat
  let game: Game | null = null;
  const moveCards: Card[][] = [];
  const hints: number[] = [];
  let hintUsedThisTurn = false;
  const sel = new Set<number>();
  let hintIdx = -1;
  let alive = true;
  let busy = false;
  let speed = localStorage.getItem('dz-speed') || 'mid';
  let showCounter = localStorage.getItem('dz-counter') !== '0';
  let bidEst: { mean: number; p10: number; p90: number } | null = null;

  const posOf = (seat: number): Pos => POSITIONS[(seat - L + 3) % 3];
  const seatOf = (pos: Pos): number => (POSITIONS.indexOf(pos) + L) % 3;

  app.innerHTML = `
  <div class="page play lacquer" id="playRoot">
    <header class="pbar">
      <a class="btn sm ghost" href="#/" aria-label="返回首页">← 首页</a>
      <div class="ptitle"><span class="seal sm">局</span><span id="ptitle">发牌</span></div>
      <div class="pbar-r">
        <div class="mload" id="mload" hidden><span>AI 模型</span><div class="bar"><i></i></div><span class="num" id="mloadPct">0%</span></div>
        <button class="btn sm" id="btnCounter" aria-pressed="${showCounter}">记牌器</button>
        <label class="speed"><span class="sr-only">AI 出牌速度</span><select id="speed"><option value="slow">慢速</option><option value="mid">中速</option><option value="fast">快速</option></select></label>
      </div>
    </header>
    <div class="counter" id="counter" ${showCounter ? '' : 'hidden'} aria-label="记牌器：外面剩余张数"></div>
    <main class="table" id="table">
      <div class="emblem" aria-hidden="true"><span>斗</span></div>
      <div class="deck" id="deck">${backHTML()}${backHTML()}${backHTML()}</div>
      ${[1, 2].map((s) => `<div class="seat ${SEAT_CLASS[s]}" id="seat${s}"><div class="avatar"><span>${AI_NAME[s]}</span></div><div class="sinfo"><div class="sname">${AI_NAME[s]} <span class="rel">${s === 1 ? '下家' : '上家'}</span></div><div class="srole" id="role${s}"></div></div><div class="scount"><span class="num" id="cnt${s}">17</span><small>张</small></div><div class="think" id="think${s}" hidden><i></i><i></i><i></i></div></div>`).join('')}
      <div class="bottom3" id="bottom3">${bottom.map(() => backHTML('b3')).join('')}</div>
      <div class="zone z-right" id="zone1"></div>
      <div class="zone z-left" id="zone2"></div>
      <div class="zone z-me" id="zone0"></div>
      <div class="banner" id="banner" role="status" aria-live="polite"></div>
      <div class="myrole" id="role0"></div>
      <div class="actions" id="actions"></div>
      <div class="selinfo" id="selinfo" aria-live="polite"></div>
      <div class="hand" id="hand" aria-label="你的手牌"></div>
      <div class="fx" id="fx"></div>
    </main>
    <div class="overlay" id="overlay" hidden></div>
  </div>`;
  const $ = <E extends HTMLElement = HTMLElement>(s: string) => app.querySelector(s) as E;
  const table = $('#table'), handEl = $('#hand'), actionsEl = $('#actions'), selinfo = $('#selinfo'), banner = $('#banner');
  ($('#speed') as HTMLSelectElement).value = speed;
  $('#speed').addEventListener('change', (e) => { speed = (e.target as HTMLSelectElement).value; localStorage.setItem('dz-speed', speed); });
  $('#btnCounter').addEventListener('click', () => { showCounter = !showCounter; localStorage.setItem('dz-counter', showCounter ? '1' : '0'); $('#btnCounter').setAttribute('aria-pressed', String(showCounter)); $('#counter').hidden = !showCounter; layoutHand(false); });

  // ---------- model loading indicator ----------
  const mload = $('#mload');
  const onModel = (p: Progress | null) => {
    if (!p) { if (modelState.loaded.size >= 3) mload.hidden = true; return; }
    mload.hidden = false; const k = p.total ? p.done / p.total : 1;
    (mload.querySelector('i') as HTMLElement).style.width = `${k * 100}%`; $('#mloadPct').textContent = `${Math.round(k * 100)}%`;
  };
  modelState.listeners.add(onModel);
  const allModels = engine.load(['landlord', 'landlord_down', 'landlord_up']).catch((e) => { banner.textContent = '模型加载失败：' + e.message; throw e; });

  // ---------- hand rendering ----------
  const cardEls = new Map<number, HTMLElement>();
  function myCards(): Card[] { return hands[0]; }
  function cw(): number { return parseFloat(getComputedStyle(handEl).getPropertyValue('--cw')) || 72; }
  function layoutHand(animate = true, dealFrom?: DOMRect) {
    const cards = myCards();
    const W = handEl.clientWidth; const w = cw(); const h = w * 1.4;
    const narrow = W < 600;
    const rows: Card[][] = narrow && cards.length > 10 ? [cards.slice(0, Math.ceil(cards.length / 2)), cards.slice(Math.ceil(cards.length / 2))] : [cards];
    const keep = new Set(cards.map((c) => c.id));
    for (const [id, el] of cardEls) if (!keep.has(id)) { el.remove(); cardEls.delete(id); }
    const H = handEl.clientHeight;
    rows.forEach((row, ri) => {
      const n = row.length;
      const maxStep = narrow ? w * 0.62 : w * 0.56;
      const step = n > 1 ? Math.min(maxStep, (W - w - 8) / (n - 1)) : 0;
      const total = w + step * (n - 1);
      const x0 = (W - total) / 2;
      const coef = rows.length === 2 ? 0.5 : 0.42;
      const maxDrop = ((n - 1) / 2) ** 2 * coef;
      const rowY = (rows.length === 2 ? (ri === 0 ? H - h * 1.62 : H - h - 2) : H - h - 6) - maxDrop;
      row.forEach((c, i) => {
        let el = cardEls.get(c.id);
        const fresh = !el;
        if (!el) { el = cardEl(c); el.tabIndex = 0; cardEls.set(c.id, el); handEl.appendChild(el); }
        const k = i - (n - 1) / 2;
        const rot = rows.length === 2 ? k * 0.8 : k * 1.15;
        const yy = rowY + k * k * coef;
        el.style.zIndex = String(ri * 100 + i + 1);
        el.style.setProperty('--x', `${x0 + step * i}px`);
        el.style.setProperty('--y', `${yy}px`);
        el.style.setProperty('--a', `${rot}deg`);
        el.classList.toggle('sel', sel.has(c.id));
        el.setAttribute('aria-pressed', String(sel.has(c.id)));
        if (fresh && dealFrom && !reduced()) {
          const hr = handEl.getBoundingClientRect();
          const dx = dealFrom.left + dealFrom.width / 2 - (hr.left + x0 + step * i + w / 2), dy = dealFrom.top + dealFrom.height / 2 - (hr.top + yy + h / 2);
          el.animate([{ transform: `translate(${x0 + step * i + dx}px, ${yy + dy}px) rotate(0deg) scale(.7)`, opacity: 0.0 }, { opacity: 1, offset: 0.25 }, { transform: `translate(${x0 + step * i}px, ${yy}px) rotate(${rot}deg)`, opacity: 1 }], { duration: 220, delay: i * 24 * 3 + ri * 24 * 3 * row.length, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
        } else if (!animate) {
          el.style.transition = 'none'; void el.offsetWidth; el.style.transition = '';
        }
      });
    });
  }

  // drag / tap selection
  let dragMode: boolean | null = null; const touched = new Set<number>();
  const idAt = (x: number, y: number): number | null => { const el = document.elementFromPoint(x, y)?.closest('.hand .card') as HTMLElement | null; return el ? Number(el.dataset.id) : null; };
  handEl.addEventListener('pointerdown', (e) => {
    if (!canSelect()) return;
    const id = idAt(e.clientX, e.clientY); if (id === null) return;
    dragMode = !sel.has(id); touched.clear(); touched.add(id); toggle(id, dragMode);
    handEl.setPointerCapture(e.pointerId); e.preventDefault();
  });
  handEl.addEventListener('pointermove', (e) => {
    if (dragMode === null) return;
    const id = idAt(e.clientX, e.clientY); if (id === null || touched.has(id)) return;
    touched.add(id); toggle(id, dragMode);
  });
  const endDrag = () => { dragMode = null; };
  handEl.addEventListener('pointerup', endDrag); handEl.addEventListener('pointercancel', endDrag);
  handEl.addEventListener('keydown', (e) => { const el = (e.target as HTMLElement).closest('.card') as HTMLElement | null; if (el && (e.key === 'Enter' || e.key === ' ') && canSelect()) { e.preventDefault(); toggle(Number(el.dataset.id), !sel.has(Number(el.dataset.id))); } });
  table.addEventListener('dblclick', (e) => { if (!(e.target as HTMLElement).closest('.hand,.actions')) { sel.clear(); refreshSel(); } });
  function toggle(id: number, on: boolean) { if (on) sel.add(id); else sel.delete(id); hintIdx = -1; refreshSel(); }
  function canSelect() { return !!game && !game.over && posOf(0) === game.acting && !busy; }

  function selectedMove(): Move { return myCards().filter((c) => sel.has(c.id)).map((c) => c.rank).sort((a, b) => a - b); }
  function legalMap(): Map<string, Move> { const m = new Map<string, Move>(); if (!game) return m; for (const a of uniqueActions(game.legal())) m.set(moveKey(a), a); return m; }
  function refreshSel() {
    for (const [id, el] of cardEls) { el.classList.toggle('sel', sel.has(id)); el.setAttribute('aria-pressed', String(sel.has(id))); }
    if (!canSelect()) { selinfo.textContent = ''; return; }
    const m = selectedMove();
    const ok = m.length > 0 && legalMap().has(moveKey(m));
    const play = actionsEl.querySelector('#bPlay') as HTMLButtonElement | null;
    if (play) play.disabled = !ok;
    if (!m.length) { selinfo.textContent = ''; selinfo.className = 'selinfo'; return; }
    const t = moveType(m);
    if (ok) { selinfo.textContent = `${TYPE_NAME[t.type]} · 可以出`; selinfo.className = 'selinfo ok'; }
    else if (t.type === T.WRONG) { selinfo.textContent = '不成牌型'; selinfo.className = 'selinfo bad'; }
    else { selinfo.textContent = `${TYPE_NAME[t.type]} · 管不上`; selinfo.className = 'selinfo bad'; }
  }

  // ---------- seats / zones / counter ----------
  function renderCounter() {
    const el = $('#counter');
    if (!game) { el.innerHTML = ''; return; }
    const seen: Rank[] = [...game.hands[posOf(0)], ...game.played.landlord, ...game.played.landlord_down, ...game.played.landlord_up];
    el.innerHTML = counterHTML(seen);
  }
  function renderSeats() {
    for (const s of [1, 2]) {
      const n = game ? game.hands[posOf(s)].length : 17;
      const c = $(`#cnt${s}`); c.textContent = String(n);
      const seatEl = $(`#seat${s}`); seatEl.classList.toggle('alert', n <= 2 && !!game && !game.over);
      seatEl.classList.toggle('active', !!game && !game.over && game.acting === posOf(s));
      if (L >= 0) $(`#role${s}`).innerHTML = posOf(s) === 'landlord' ? '<span class="chip ll">地主</span>' : '<span class="chip pe">农民</span>';
    }
    if (L >= 0) $('#role0').innerHTML = posOf(0) === 'landlord' ? '<span class="chip ll">你是地主</span>' : `<span class="chip pe">你是农民 · ${posOf(0) === 'landlord_down' ? '地主下家' : '地主上家'}</span>`;
    $('#playRoot').classList.toggle('myturn', !!game && !game.over && game.acting === posOf(0));
  }
  function zoneCardsHTML(cards: Card[], small = false) { return `<div class="zcards ${small ? 'small' : ''}">${cards.map((c) => cardHTML(c)).join('')}</div>`; }
  function clearZones() {
    for (const s of [0, 1, 2]) { const z = $(`#zone${s}`); if (z.firstElementChild) { const old = z.firstElementChild as HTMLElement; if (reduced()) old.remove(); else old.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px)' }], { duration: 150 }).onfinish = () => old.remove(); } }
  }
  async function showMove(seat: number, cards: Card[], fromRects?: Map<number, DOMRect>) {
    const z = $(`#zone${seat}`);
    z.innerHTML = '';
    if (!cards.length) { z.innerHTML = '<div class="pass">不出</div>'; if (!reduced()) (z.firstElementChild as HTMLElement).animate([{ opacity: 0, transform: 'scale(.85)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'ease-out' }); return; }
    z.innerHTML = zoneCardsHTML(cards.slice().sort((a, b) => a.rank - b.rank));
    const wrap = z.firstElementChild as HTMLElement;
    const tilt = (Math.random() * 6 - 3).toFixed(1);
    wrap.style.transform = `rotate(${tilt}deg)`;
    if (reduced()) return;
    const els = [...wrap.children] as HTMLElement[];
    const sorted = cards.slice().sort((a, b) => a.rank - b.rank);
    const seatRect = seat === 0 ? null : $(`#seat${seat} .avatar`).getBoundingClientRect();
    els.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const from = fromRects?.get(sorted[i].id) || seatRect!;
      const dx = from.left + from.width / 2 - (r.left + r.width / 2), dy = from.top + from.height / 2 - (r.top + r.height / 2);
      const sc = fromRects ? 1 : 0.45;
      el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${sc})` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)', delay: i * 12 });
    });
    await sleep(260 + els.length * 12);
    const t = moveType(cards.map((c) => c.rank)).type;
    if (t === T.BOMB || t === T.KING) bombFx(t === T.KING);
  }
  function bombFx(rocket: boolean) {
    if (reduced()) return;
    const a = rocket ? 10 : 6;
    table.animate([{ transform: 'none' }, { transform: `translate(${a}px, ${-a / 2}px)` }, { transform: `translate(${-a * 0.7}px, ${a / 3}px)` }, { transform: `translate(${a * 0.4}px, 0)` }, { transform: 'none' }], { duration: 140 * 2, easing: 'ease-out' });
    const fx = $('#fx'); const w = document.createElement('div'); w.className = 'wave' + (rocket ? ' gold' : ''); fx.appendChild(w); setTimeout(() => w.remove(), 900);
    showBanner(rocket ? '王炸！' : '炸弹！', 900, 'fxb');
  }
  let bannerTo = 0;
  function showBanner(text: string, ms = 1600, cls = '') { banner.textContent = text; banner.className = 'banner show ' + cls; clearTimeout(bannerTo); bannerTo = window.setTimeout(() => { banner.className = 'banner'; }, ms); }

  // ---------- actions ----------
  function renderActions() {
    actionsEl.innerHTML = '';
    if (!game || game.over || game.acting !== posOf(0)) return;
    const legal = uniqueActions(game.legal());
    const canPass = game.toBeat().length > 0;
    const nonPass = legal.filter((m) => m.length);
    if (canPass && nonPass.length === 0) {
      actionsEl.innerHTML = `<button class="btn big gold" id="bPass">要不起</button>`;
    } else {
      actionsEl.innerHTML = `<button class="btn" id="bPass" ${canPass ? '' : 'disabled'}>不出</button><button class="btn" id="bHint">提示</button><button class="btn gold" id="bPlay" disabled>出牌</button>`;
    }
    actionsEl.querySelector('#bPass')?.addEventListener('click', () => userPlay([]));
    actionsEl.querySelector('#bHint')?.addEventListener('click', hint);
    actionsEl.querySelector('#bPlay')?.addEventListener('click', () => { const m = selectedMove(); if (legalMap().has(moveKey(m))) userPlay(m); });
    if (!reduced()) actionsEl.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'ease-out' });
    refreshSel();
  }
  function hintCandidates(): Move[] {
    const legal = uniqueActions(game!.legal()).filter((m) => m.length);
    const score = (m: Move) => { const t = moveType(m); return (isBomb(m) ? 1000 : 0) + (t.rank || 0) + (game!.toBeat().length ? 0 : -m.length * 0.01); };
    return legal.sort((a, b) => score(a) - score(b));
  }
  function hint() {
    const c = hintCandidates(); if (!c.length) return;
    hintUsedThisTurn = true;
    hintIdx = (hintIdx + 1) % c.length;
    const m = c[hintIdx];
    sel.clear();
    const pool = myCards().slice().sort((a, b) => a.rank - b.rank);
    for (const r of m) { const card = pool.find((x) => x.rank === r && !sel.has(x.id)); if (card) sel.add(card.id); }
    const keep = hintIdx; refreshSel(); hintIdx = keep;
    selinfo.textContent += ' · 提示已用，复盘里会标注';
  }
  window.addEventListener('keydown', onKey);
  function onKey(e: KeyboardEvent) {
    if (!canSelect() || (e.target as HTMLElement).tagName === 'SELECT') return;
    if (e.key === 'Enter') { const m = selectedMove(); if (m.length && legalMap().has(moveKey(m))) userPlay(m); }
    else if (e.key.toLowerCase() === 'p' && game!.toBeat().length) userPlay([]);
    else if (e.key.toLowerCase() === 'h') hint();
  }

  async function userPlay(m: Move) {
    if (!game || busy) return;
    busy = true;
    const cards: Card[] = [];
    const rects = new Map<number, DOMRect>();
    if (m.length) {
      const pool = myCards().filter((c) => sel.has(c.id));
      const use = pool.length && moveKey(pool.map((c) => c.rank).sort((a, b) => a - b)) === moveKey(m) ? pool : [];
      for (const r of m) { const c = (use.length ? use : myCards()).find((x) => x.rank === r && !cards.includes(x))!; cards.push(c); }
      for (const c of cards) { const el = cardEls.get(c.id); if (el) rects.set(c.id, el.getBoundingClientRect()); }
    }
    if (hintUsedThisTurn) hints.push(game.seq.length);
    hintUsedThisTurn = false; hintIdx = -1;
    sel.clear();
    actionsEl.innerHTML = ''; selinfo.textContent = '';
    await applyMove(0, m, cards, rects);
    busy = false;
    loop();
  }

  async function applyMove(seat: number, m: Move, cards: Card[], rects?: Map<number, DOMRect>) {
    const g = game!;
    const free = g.toBeat().length === 0;
    if (free) clearZones();
    g.step(m);
    moveCards.push(cards);
    if (cards.length) hands[seat] = hands[seat].filter((c) => !cards.includes(c));
    if (seat === 0) layoutHand();
    renderSeats(); renderCounter();
    await showMove(seat, cards, rects);
    if (!g.over) {
      const n = g.hands[posOf(seat)].length;
      if (seat !== 0 && n <= 2 && n > 0) showBanner(`${AI_NAME[seat]}（${seat === 1 ? '下家' : '上家'}）只剩 ${n} 张`, 1800, 'warn');
    }
  }

  async function loop() {
    if (!alive || !game) return;
    if (game.over) return finish();
    renderSeats();
    const seat = seatOf(game.acting);
    const role = posOf(0) === 'landlord' ? '地主' : '农民';
    if (seat === 0) { renderActions(); $('#ptitle').textContent = `你是${role} · ${game.toBeat().length ? '轮到你，要压吗？' : '轮到你出牌'}`; return; }
    $('#ptitle').textContent = `你是${role} · ${AI_NAME[seat]}思考中`;
    const think = $(`#think${seat}`); think.hidden = false;
    const t0 = performance.now();
    try {
      await allModels;
      const res = await engine.act(game.deal, game.seq);
      const wait = SPEED[speed] - (performance.now() - t0);
      if (wait > 0) await sleep(wait);
      if (!alive) return;
      think.hidden = true;
      const pool = hands[seat].slice().sort((a, b) => a.rank - b.rank); const cards: Card[] = [];
      for (const r of res.move) { const c = pool.find((x) => x.rank === r && !cards.includes(x))!; cards.push(c); }
      await applyMove(seat, res.move, cards);
      await sleep(reduced() ? 60 : 140);
      loop();
    } catch (e) {
      think.hidden = true;
      showBanner('AI 出错：' + (e as Error).message, 4000, 'warn');
    }
  }

  // ---------- bidding ----------
  async function bidPhase() {
    $('#ptitle').textContent = '叫地主';
    const ov = $('#overlay');
    ov.hidden = false; ov.className = 'overlay bidwrap';
    ov.innerHTML = `<div class="bidcard glass" role="dialog" aria-label="叫地主">
      <p class="eyebrow">叫地主</p>
      <h2>这手牌，要当地主吗？</h2>
      <div class="bidest" id="bidest"><div class="loader"><span>AI 正在估算</span><div class="bar"><i id="bidbar"></i></div></div></div>
      <div class="bidbtns"><button class="btn gold big" id="bYes">叫地主</button><button class="btn big" id="bNo">不叫</button></div>
      <p class="fine">简化规则：只叫一次，不叫分、不抢、不加倍。你不叫时，由 AI 估计胜率更高的一家当地主。</p>
    </div>`;
    const bar = $('#bidbar');
    const onP = (p: Progress | null) => { if (p && bar) bar.style.width = `${(p.done / p.total) * 100}%`; };
    modelState.listeners.add(onP);
    const choose = new Promise<boolean>((res) => { $('#bYes').onclick = () => res(true); $('#bNo').onclick = () => res(false); });
    engine.bid(hands[0].map((c) => c.rank), seed, 60).then((e) => {
      bidEst = e; modelState.listeners.delete(onP);
      const el = app.querySelector('#bidest'); if (!el) return;
      el.innerHTML = `<div class="bidnum"><span class="num" id="bidPct">0</span><small>%</small></div><div class="bidtxt">AI 估计你当地主的胜率<br><span class="muted">60 次随机抽底牌的近似 · 10–90 分位 ${pct(e.p10)}–${pct(e.p90)}</span></div>`;
      countUp(app.querySelector('#bidPct') as HTMLElement, Math.round(e.mean * 100));
    }).catch(() => { const el = app.querySelector('#bidest'); if (el) el.innerHTML = '<p class="muted">估算暂不可用，可以直接选择。</p>'; });
    const yes = await choose;
    modelState.listeners.delete(onP);
    if (yes) L = 0;
    else {
      ov.querySelector('.bidbtns')!.innerHTML = '<div class="loader"><span>两位 AI 在掂量手牌…</span></div>';
      const [e1, e2] = await Promise.all([engine.bid(hands[1].map((c) => c.rank), seed + 1, 30), engine.bid(hands[2].map((c) => c.rank), seed + 2, 30)]);
      L = e1.mean >= e2.mean ? 1 : 2;
    }
    if (!alive) return;
    ov.hidden = true; ov.innerHTML = '';
    // reveal bottom cards
    const b3 = $('#bottom3');
    b3.innerHTML = bottom.map((c) => cardHTML(c, 'b3')).join('');
    if (!reduced()) [...b3.children].forEach((el, i) => (el as HTMLElement).animate([{ transform: 'rotateY(90deg)' }, { transform: 'none' }], { duration: 260, delay: i * 90, easing: 'ease-out', fill: 'backwards' }));
    await sleep(reduced() ? 100 : 520);
    showBanner(L === 0 ? '你当地主，底牌归你' : `${AI_NAME[L]}（${L === 1 ? '下家' : '上家'}）当地主`, 1800);
    hands[L] = sortDesc([...hands[L], ...bottom]);
    game = new Game({ [posOf(0)]: hands[0].map((c) => c.rank), [posOf(1)]: hands[1].map((c) => c.rank), [posOf(2)]: hands[2].map((c) => c.rank), bottom: bottom.map((c) => c.rank) } as never);
    if (L === 0) { layoutHand(); for (const c of bottom) { const el = cardEls.get(c.id); if (el) { el.classList.add('fresh'); setTimeout(() => el.classList.remove('fresh'), 1600); } } }
    renderSeats(); renderCounter();
    await sleep(reduced() ? 100 : 600);
    loop();
  }

  // ---------- finish ----------
  async function finish() {
    const g = game!;
    $('#ptitle').textContent = '本局结束';
    actionsEl.innerHTML = ''; renderSeats();
    for (const s of [1, 2]) { if (hands[s].length) { const z = $(`#zone${s}`); z.innerHTML = `<div class="remain"><small>剩余</small>${zoneCardsHTML(hands[s].slice().sort((a, b) => a.rank - b.rank), true)}</div>`; } }
    const youWin = (posOf(0) === 'landlord') === (g.winner === 'landlord');
    const rec: GameRecord = {
      v: 1, ruleset: 'classic-douzero', user: posOf(0),
      deal: { ...g.deal }, moves: g.seq.map((m) => m.slice()), winner: g.winner!, hints,
      meta: { source: 'vs_ai', seed, bid: { userEstimate: bidEst?.mean } },
    };
    rec.suits = { initial: [0, 1, 2].map((s) => ({ pos: posOf(s), cards: initialHands[s] })), moves: moveCards.map((cs) => cs.map((c) => c.suit)) };
    startReview(rec);
    await sleep(reduced() ? 200 : 1100);
    if (!alive) return;
    const ov = $('#overlay'); ov.hidden = false; ov.className = 'overlay settle';
    const bombs = g.bombNum;
    ov.innerHTML = `<div class="settlecard glass ${youWin ? 'win' : 'lose'}" role="dialog" aria-label="本局结算">
      <div class="st-top"><span class="chip ${g.winner === 'landlord' ? 'll' : 'pe'}">${g.winner === 'landlord' ? '地主胜' : '农民胜'}</span>${bombs ? `<span class="chip">炸弹 ×${bombs}</span>` : ''}<span class="chip">共 ${g.seq.length} 手</span></div>
      <h2 class="st-title">${youWin ? '赢了' : '惜败'}</h2>
      <p class="st-sub">你是${posOf(0) === 'landlord' ? '地主' : '农民'}${youWin ? '，漂亮地走完了这局。' : '，看看哪一手可以更好。'}</p>
      <div class="st-river"><div class="rv-host" id="stRiver"></div><div class="st-wait" id="stWait"><div class="loader"><span id="stStage">AI 复盘中</span><div class="bar"><i id="stBar"></i></div></div></div></div>
      <div class="st-stats" id="stStats"></div>
      <p class="st-head serif" id="stHead"></p>
      <div class="st-btns"><a class="btn gold big" href="#/review/last" id="goReview">复盘这局</a><a class="btn big" href="#/play?seed=${(seed * 7 + 13) % 2147483647}" id="again">再来一局</a></div>
      <p class="fine">复式：在复盘页里可以一键看 AI 代你重打这副牌。</p>
    </div>`;
    const upd = () => {
      if (!app.querySelector('#stRiver')) return;
      const p = session.evalProgress;
      if (!session.review) { if (p) { (app.querySelector('#stBar') as HTMLElement).style.width = `${(p.done / p.total) * 100}%`; app.querySelector('#stStage')!.textContent = `AI 复盘中 · 第 ${p.done}/${p.total} 手`; } if (session.error) app.querySelector('#stStage')!.textContent = '复盘失败：' + session.error; return; }
      const rv = session.review;
      const w = app.querySelector('#stWait') as HTMLElement | null; if (w) w.remove();
      const host = app.querySelector('#stRiver') as HTMLElement;
      if (!host.firstChild || host.dataset.v !== String(rv.steps.filter((s) => s.verdict && s.verdict !== 'pending').length)) {
        renderRiver(host, rv, { mode: 'mini', animate: !host.firstChild && !reduced() });
        host.dataset.v = String(rv.steps.filter((s) => s.verdict && s.verdict !== 'pending').length);
      }
      const c = rv.summary.counts;
      const stats = app.querySelector('#stStats') as HTMLElement;
      if (!stats.dataset.done) {
        stats.dataset.done = '1';
        stats.innerHTML = `<div class="st-acc"><span class="num" id="stAcc">0</span><small>%</small><em>AI 一致率</em></div><div class="st-g">${(['blunder', 'mistake', 'inaccuracy'] as const).map((k) => `<span><i class="gb ${k}">${GRADE_INFO[k].sym}</i><b class="num">${c[k]}</b>${GRADE_INFO[k].label}</span>`).join('')}</div>`;
        countUp(app.querySelector('#stAcc') as HTMLElement, Math.round(rv.summary.agreement * 100));
      }
      const v = session.verifying && session.verifyProgress ? `<br><span class="muted small">关键手真实牌回放验证中 ${Math.round((session.verifyProgress.done / session.verifyProgress.total) * 100)}%</span>` : '';
      (app.querySelector('#stHead') as HTMLElement).innerHTML = `「${rv.summary.headline}」${v}`;
    };
    session.listeners.add(upd); upd();
    cleanups.push(() => session.listeners.delete(upd));
  }

  // ---------- start ----------
  const initialHands: { rank: number; suit: number }[][] = [];
  const cleanups: (() => void)[] = [];
  (async () => {
    renderSeats(); renderCounter();
    await sleep(reduced() ? 50 : 250);
    const deckRect = $('#deck').getBoundingClientRect();
    layoutHand(true, deckRect);
    for (const s of [1, 2]) { if (!reduced()) $(`#seat${s} .avatar`).animate([{ boxShadow: '0 0 0 0 rgba(230,190,106,.0)' }, { boxShadow: '0 0 0 6px rgba(230,190,106,.25)' }, { boxShadow: '0 0 0 0 rgba(230,190,106,0)' }], { duration: 900, delay: 300 * s }); }
    await sleep(reduced() ? 100 : 17 * 72 + 400);
    $('#deck').classList.add('gone');
    for (const s of [0, 1, 2]) initialHands[s] = hands[s].map((c) => ({ rank: c.rank, suit: c.suit }));
    if (!alive) return;
    await bidPhase();
    // after bid, record initial (20-card) hands with suits for the review
    for (const s of [0, 1, 2]) initialHands[s] = hands[s].map((c) => ({ rank: c.rank, suit: c.suit }));
  })();

  const onResize = () => layoutHand(false);
  window.addEventListener('resize', onResize);
  return () => {
    alive = false; window.removeEventListener('resize', onResize); window.removeEventListener('keydown', onKey);
    modelState.listeners.delete(onModel); cleanups.forEach((f) => f());
  };
}

export function counterHTML(seen: Rank[]): string {
  const cnt = new Map<number, number>(); for (const r of seen) cnt.set(r, (cnt.get(r) || 0) + 1);
  const order = [30, 20, 17, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3];
  const left = (r: number) => (r >= 20 ? 1 : 4) - (cnt.get(r) || 0);
  const rocket = left(20) === 1 && left(30) === 1;
  return order.map((r) => {
    const n = left(r);
    const cls = n === 0 ? 'zero' : r < 20 && n === 4 ? 'quad' : '';
    const lab = r === 30 ? '大' : r === 20 ? '小' : RANK_LABEL[r];
    return `<div class="cc-cell ${cls} ${r >= 20 && rocket ? 'rocket' : ''}" title="${RANK_LABEL[r]} 外面还剩 ${n} 张${cls === 'quad' ? '（可能是炸弹）' : ''}"><span class="cc-r ${r >= 20 ? 'cj' : ''}">${lab}</span><span class="cc-n num">${n}</span></div>`;
  }).join('') + `<div class="cc-note">${rocket ? '<span class="chip gold">王炸在外</span>' : ''}</div>`;
}
export { moveLabel };
