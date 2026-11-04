// 胜率河: the user-seat win-rate river (craft §5.5: only the user's own network, at the user's decisions).
import type { Review, StepReview } from '../engine/review';
import { GRADE_INFO, PHASE_LABEL } from '../engine/review';
import { moveLabel } from '../engine/cards';

export interface RiverOpts {
  mode: 'hero' | 'mini' | 'full';
  selected?: number;
  branch?: { fromT: number; points: { t: number; p: number }[]; win: boolean | null } | null;
  onSelect?: (t: number) => void;
  animate?: boolean;
}

const COLORS = { ll: '#E25A3F', pe: '#3DB39A' };

export function riverGeometry(rv: Review, w: number, h: number, mode: RiverOpts['mode']) {
  const n = rv.record.moves.length;
  const padL = mode === 'full' ? 40 : mode === 'hero' ? 0 : 6;
  const padR = mode === 'full' ? 34 : mode === 'hero' ? 0 : 18;
  const padT = mode === 'full' ? 26 : mode === 'hero' ? 28 : 8;
  const padB = mode === 'full' ? 22 : mode === 'hero' ? 26 : 8;
  const x = (t: number) => padL + (t / Math.max(1, n)) * (w - padL - padR);
  // hero is an illustration: zoom the y-domain to the data (the 50% line stays labelled); other modes are 0–100%
  let top = 1;
  if (mode === 'hero') { const mx = Math.max(...rv.steps.map((s) => Math.max(s.pBest, s.pPlayed))); top = Math.min(1, Math.max(0.62, mx + 0.1)); }
  const y = (p: number) => padT + (1 - Math.min(top, Math.max(0, p)) / top) * (h - padT - padB);
  return { n, x, y, padL, padR, padT, padB };
}

function curvePath(pts: [number, number][], cliffs: Set<number>): string {
  if (!pts.length) return '';
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    if (cliffs.has(i)) d += `L${x1.toFixed(1)},${y1.toFixed(1)}`;
    else { const mx = (x0 + x1) / 2; d += `C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`; }
  }
  return d;
}

export function riverPoints(rv: Review, g: ReturnType<typeof riverGeometry>) {
  const pts: [number, number][] = []; const cliffs = new Set<number>(); const marks: { s: StepReview; x: number; y: number; xa: number; ya: number }[] = [];
  for (const s of rv.steps) {
    const a: [number, number] = [g.x(s.t), g.y(s.pBest)];
    const b: [number, number] = [g.x(s.t + 0.62), g.y(s.pPlayed)];
    pts.push(a); pts.push(b); cliffs.add(pts.length - 1);
    marks.push({ s, x: b[0], y: b[1], xa: a[0], ya: a[1] });
  }
  return { pts, cliffs, marks };
}

let uid = 0;
export function renderRiver(host: HTMLElement, rv: Review, opts: RiverOpts) {
  const w = Math.max(200, host.clientWidth), h = Math.max(48, host.clientHeight);
  const g = riverGeometry(rv, w, h, opts.mode);
  const { pts, cliffs, marks } = riverPoints(rv, g);
  const id = 'rv' + uid++;
  const me = rv.record.user === 'landlord' ? COLORS.ll : COLORS.pe;
  const opp = rv.record.user === 'landlord' ? COLORS.pe : COLORS.ll;
  const y50 = g.y(0.5);
  const line = curvePath(pts, cliffs);
  const last = pts[pts.length - 1];
  const x0 = pts[0][0];
  const area = `${line}L${last[0].toFixed(1)},${y50}L${x0.toFixed(1)},${y50}Z`;
  const endX = g.x(g.n), endY = g.y(rv.summary.resultWin ? 1 : 0);
  const full = opts.mode === 'full', hero = opts.mode === 'hero', mini = opts.mode === 'mini';

  // phase bands + round ticks
  let bands = '', ticks = '';
  if (full || hero) {
    const ph = rv.phases; let start = 0;
    for (let t = 1; t <= ph.length; t++) {
      if (t === ph.length || ph[t] !== ph[start]) {
        const xa = g.x(start), xb = g.x(t);
        const odd = ph[start] === 'mid';
        bands += `<rect x="${xa.toFixed(1)}" y="${g.padT - (full ? 18 : 0)}" width="${(xb - xa).toFixed(1)}" height="${(h - g.padB - g.padT + (full ? 18 : 0)).toFixed(1)}" fill="${odd ? 'rgba(236,230,216,.035)' : 'transparent'}"/>`;
        if (full && xb - xa > 34) bands += `<text x="${(xa + 6).toFixed(1)}" y="${g.padT - 6}" class="rv-phase">${PHASE_LABEL[ph[start]]}</text>`;
        if (start > 0) bands += `<line x1="${xa.toFixed(1)}" x2="${xa.toFixed(1)}" y1="${g.padT - (full ? 18 : 0)}" y2="${h - g.padB}" stroke="rgba(230,190,106,.35)" stroke-width="1"/>`;
        start = t;
      }
    }
    if (full) {
      let prev = 0;
      rv.rounds.forEach((r, t) => {
        if (r !== prev) {
          prev = r; const xx = g.x(t);
          ticks += `<line x1="${xx.toFixed(1)}" x2="${xx.toFixed(1)}" y1="${h - g.padB}" y2="${h - g.padB + 4}" stroke="rgba(236,230,216,.35)"/>`;
          if (w > 700 || r % 2 === 1) ticks += `<text x="${(xx + 2).toFixed(1)}" y="${h - 6}" class="rv-round">${r}</text>`;
        }
      });
    }
  }
  const heroAx = hero ? `<text x="${w - 4}" y="${y50 - 6}" text-anchor="end" class="rv-ax">50%</text>` : '';
  const axis = full ? `<text x="4" y="${g.y(1) + 4}" class="rv-ax">100%</text><text x="4" y="${y50 + 4}" class="rv-ax">50%</text><text x="4" y="${g.y(0) + 4}" class="rv-ax">0%</text>` : '';

  // markers
  const dots = marks.map((m, i) => {
    const s = m.s; const gi = GRADE_INFO[s.grade];
    const r = mini ? (s.key ? 3.6 : 2.2) : hero ? (s.key ? 6 : 3.2) : s.grade === 'forced' || s.grade === 'decided' ? 3 : 4.6;
    const sel = opts.selected === s.t;
    const halo = s.key ? `<circle cx="${m.x.toFixed(1)}" cy="${m.y.toFixed(1)}" r="${(r + (mini ? 4 : 8)).toFixed(1)}" fill="url(#${id}-glow)" class="rv-halo"/><circle cx="${m.x.toFixed(1)}" cy="${m.y.toFixed(1)}" r="${(r + (mini ? 2.2 : 4)).toFixed(1)}" fill="none" stroke="#E6BE6A" stroke-width="${mini ? 1.2 : 1.6}" ${s.verdict === 'lean' ? 'stroke-dasharray="3 3"' : ''}/>` : '';
    const delay = opts.animate ? `style="animation-delay:${(700 + i * 40 + (s.key ? 200 : 0))}ms"` : '';
    return `<g class="rv-dot ${s.key ? 'key' : ''} ${sel ? 'sel' : ''}" ${delay} data-t="${s.t}">${halo}<circle cx="${m.x.toFixed(1)}" cy="${m.y.toFixed(1)}" r="${r}" fill="${s.key ? '#E6BE6A' : gi.color}" stroke="#0D1311" stroke-width="${mini ? 1 : 1.6}"/></g>`;
  }).join('');

  // selection cursor
  let cursor = '';
  if (opts.selected !== undefined && !hero) {
    const cx = g.x(opts.selected + 0.31);
    cursor = `<line x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${g.padT - (full ? 18 : 2)}" y2="${h - g.padB}" stroke="#E6BE6A" stroke-width="1.5" stroke-dasharray="2 3" opacity=".9"/>`;
  }
  // alternative-line branch (推演后续)
  let branch = '';
  if (opts.branch && opts.branch.points.length) {
    const st = rv.steps.find((s) => s.t === opts.branch!.fromT);
    const bp: [number, number][] = [];
    const f0 = opts.branch.fromT; const lastT = opts.branch.points[opts.branch.points.length - 1].t + 1;
    const k = Math.min(1, (g.n - f0) / Math.max(1, lastT - f0)); // squeeze a longer alternative line into the plot
    const bx = (t: number) => g.x(f0 + (t - f0) * k);
    if (st) bp.push([g.x(st.t), g.y(st.pBest)]);
    for (const p of opts.branch.points) bp.push([bx(p.t + 0.62), g.y(p.p)]);
    const bl = curvePath(bp, new Set());
    const lastB = bp[bp.length - 1];
    branch = `<path d="${bl}" fill="none" stroke="#E6BE6A" stroke-width="2" stroke-dasharray="5 5" class="rv-branch"/>` + bp.slice(1).map(([bx, by]) => `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="3" fill="#0D1311" stroke="#E6BE6A" stroke-width="1.5"/>`).join('') +
      (opts.branch.win !== null ? `<text x="${(lastB[0] > w - 120 ? lastB[0] - 6 : lastB[0] + 8).toFixed(1)}" y="${(lastB[1] - 8).toFixed(1)}" text-anchor="${lastB[0] > w - 120 ? 'end' : 'start'}" class="rv-blabel">${opts.branch.win ? '平行宇宙：赢' : '平行宇宙：输'}</text>` : '');
  }

  const svg = `<svg class="river rv-${opts.mode} ${opts.animate ? 'anim' : ''}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="胜率曲线：${rv.record.user === 'landlord' ? '地主' : '农民'}方 AI 估计胜率，共 ${rv.steps.length} 个决策点">
    <defs>
      <linearGradient id="${id}-me" x1="0" y1="${g.padT}" x2="0" y2="${y50}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${me}" stop-opacity=".8"/><stop offset="1" stop-color="${me}" stop-opacity=".32"/></linearGradient>
      <linearGradient id="${id}-op" x1="0" y1="${y50}" x2="0" y2="${h - g.padB}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${opp}" stop-opacity=".32"/><stop offset="1" stop-color="${opp}" stop-opacity=".8"/></linearGradient>
      <radialGradient id="${id}-glow"><stop offset="0" stop-color="#E6BE6A" stop-opacity=".55"/><stop offset="1" stop-color="#E6BE6A" stop-opacity="0"/></radialGradient>
      <clipPath id="${id}-top"><rect x="0" y="0" width="${w}" height="${y50}"/></clipPath>
      <clipPath id="${id}-bot"><rect x="0" y="${y50}" width="${w}" height="${h - y50}"/></clipPath>
      <filter id="${id}-blur" x="-10%" y="-50%" width="120%" height="200%"><feGaussianBlur stdDeviation="3"/></filter>
    </defs>
    ${bands}
    <line x1="${g.padL}" x2="${w - g.padR}" y1="${y50}" y2="${y50}" stroke="rgba(236,230,216,.28)" stroke-dasharray="3 5"/>
    ${axis}${heroAx}
    <g class="rv-area"><path d="${area}" fill="url(#${id}-me)" clip-path="url(#${id}-top)"/><path d="${area}" fill="url(#${id}-op)" clip-path="url(#${id}-bot)"/></g>
    ${hero || full ? `<path d="${line}" fill="none" stroke="#F5E3B5" stroke-width="${hero ? 9 : 6}" stroke-linecap="round" stroke-linejoin="round" opacity=".12" class="rv-line rv-glow"/>` : ''}
    <path d="${line}" fill="none" stroke="#F3E6C8" stroke-width="${mini ? 1.6 : hero ? 2.4 : 2}" stroke-linejoin="round" class="rv-line" pathLength="1"/>
    <path d="M${last[0].toFixed(1)},${last[1].toFixed(1)} L${endX.toFixed(1)},${endY.toFixed(1)}" stroke="rgba(243,230,200,.45)" stroke-width="1.4" stroke-dasharray="2 4" fill="none" class="rv-end"/>
    ${mini ? '' : `<g class="rv-endseal" transform="translate(${endX.toFixed(1)},${endY.toFixed(1)})"><circle r="${hero ? 13 : 10}" fill="${rv.summary.resultWin ? me : '#2a3330'}" stroke="#E6BE6A" stroke-width="1.2"/><text text-anchor="middle" dy="${hero ? 5 : 4}" class="rv-seal">${rv.summary.resultWin ? '胜' : '负'}</text></g>`}
    ${cursor}${branch}${dots}
    ${opts.onSelect ? `<rect class="rv-hit" x="0" y="0" width="${w}" height="${h}" fill="transparent"/>` : ''}
  </svg>`;
  host.innerHTML = svg;
  if (opts.onSelect) {
    const svgEl = host.querySelector('svg')!;
    const pick = (ev: PointerEvent) => {
      const r = svgEl.getBoundingClientRect();
      const px = ev.clientX - r.left;
      // nearest user decision
      let best = rv.steps[0], bd = Infinity;
      for (const s of rv.steps) { const d = Math.abs(g.x(s.t + 0.31) - px); if (d < bd) { bd = d; best = s; } }
      return best.t;
    };
    let down = false;
    svgEl.addEventListener('pointerdown', (ev) => { down = true; svgEl.setPointerCapture(ev.pointerId); opts.onSelect!(pick(ev)); });
    svgEl.addEventListener('pointermove', (ev) => {
      const t = pick(ev);
      if (down) opts.onSelect!(t);
      showTip(host, rv, t, g);
    });
    svgEl.addEventListener('pointerup', () => { down = false; });
    svgEl.addEventListener('pointerleave', () => { host.querySelector('.rv-tip')?.remove(); });
  }
  return g;
}

function showTip(host: HTMLElement, rv: Review, t: number, g: ReturnType<typeof riverGeometry>) {
  const s = rv.steps.find((x) => x.t === t); if (!s) return;
  let tip = host.querySelector('.rv-tip') as HTMLElement | null;
  if (!tip) { tip = document.createElement('div'); tip.className = 'rv-tip'; host.appendChild(tip); }
  const gi = GRADE_INFO[s.grade];
  const pp = (p: number) => Math.round(Math.min(1, Math.max(0, p)) * 100) + '%';
  tip.innerHTML = `<b>第 ${s.turn} 手</b> · 你出 ${moveLabel(s.played)}<br><span class="num">${pp(s.pBest)} → ${pp(s.pPlayed)}</span> <span style="color:${gi.color}">${gi.sym} ${gi.label}</span>`;
  const x = g.x(s.t + 0.62);
  tip.style.left = Math.min(host.clientWidth - 170, Math.max(4, x - 80)) + 'px';
}
