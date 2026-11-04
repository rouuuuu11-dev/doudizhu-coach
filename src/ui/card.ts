import { RANK_LABEL } from '../engine/cards';
import type { Card, Rank } from '../engine/cards';

const SUIT_PATHS = [
  'M12 2C9 6 4 9 4 13.2c0 2.6 2 4.3 4.3 4.3 1.3 0 2.4-.5 3.1-1.3-.3 2-1 3.6-2.4 4.8h6c-1.4-1.2-2.1-2.8-2.4-4.8.7.8 1.8 1.3 3.1 1.3 2.3 0 4.3-1.7 4.3-4.3C20 9 15 6 12 2z',
  'M12 21s-8-5.2-8-11.2C4 6.6 6.3 4.5 8.9 4.5c1.4 0 2.5.6 3.1 1.7.6-1.1 1.7-1.7 3.1-1.7 2.6 0 4.9 2.1 4.9 5.3C20 15.8 12 21 12 21z',
  'M12 2.5a4 4 0 0 0-3.6 5.8A4 4 0 1 0 9.6 16c.5 0 1-.1 1.4-.3-.3 2-1 3.5-2.3 4.8h6.6c-1.3-1.3-2-2.8-2.3-4.8.4.2.9.3 1.4.3a4 4 0 1 0 1.2-7.7A4 4 0 0 0 12 2.5z',
  'M12 2l7 10-7 10-7-10z',
];
const petals = [0, 72, 144, 216, 288].map((a) => { const r = (a - 90) * Math.PI / 180; return `<circle cx="${(22 + Math.cos(r) * 6.5).toFixed(1)}" cy="${(18 + Math.sin(r) * 6.5).toFixed(1)}" r="4.6"/>`; }).join('');
const FACES: Record<number, string> = {
  13: '<path d="M8 31 6 14l8 8 6-12 6 12 8-8-2 17z"/><path d="M8 35h24M12 40h16"/><circle cx="20" cy="8" r="1.8"/><circle cx="6" cy="12.5" r="1.5"/><circle cx="34" cy="12.5" r="1.5"/><path d="M15 26.5h10"/>',
  12: `${petals}<circle cx="22" cy="18" r="2.2"/><path d="M6 46c5-7 9-12 12-20M12 39c-3-1-5-3-6-6M15 33c2-2 5-3 8-3"/>`,
  11: '<path d="M4 36a18 18 0 0 1 32 0L20 46z"/><path d="M20 46 9.5 22.5M20 46l-3.6-26M20 46l3.6-26M20 46l10.5-23.5M20 46 5 31M20 46l15-15"/><circle cx="20" cy="45" r="1.4"/>',
};

export function injectSprite() {
  if (document.getElementById('dz-sprite')) return;
  const div = document.createElement('div');
  div.innerHTML = `<svg id="dz-sprite" width="0" height="0" style="position:absolute" aria-hidden="true">${SUIT_PATHS.map((d, i) => `<symbol id="suit-${i}" viewBox="0 0 24 24"><path d="${d}"/></symbol>`).join('')}${Object.entries(FACES).map(([k, v]) => `<symbol id="face-${k}" viewBox="0 0 40 48">${v}</symbol>`).join('')}</svg>`;
  document.body.prepend(div.firstElementChild!);
}

export const SUIT_NAME = ['黑桃', '红桃', '梅花', '方块'];

export function cardHTML(c: { rank: Rank; suit: number }, extra = ''): string {
  if (c.rank === 20 || c.rank === 30) {
    const big = c.rank === 30;
    return `<div class="card ${big ? 'jbig' : 'jsmall'} ${extra}" role="img" aria-label="${big ? '大王' : '小王'}"><span class="jk">${big ? '大王' : '小王'}</span><span class="jseal">王</span></div>`;
  }
  const red = c.suit === 1 || c.suit === 3;
  const label = RANK_LABEL[c.rank];
  const center = FACES[c.rank] ? `<svg class="face"><use href="#face-${c.rank}"/></svg>` : `<svg class="pip"><use href="#suit-${c.suit}"/></svg>`;
  return `<div class="card ${red ? 'red' : ''} ${extra}" role="img" aria-label="${SUIT_NAME[c.suit]}${label}"><div class="cc"><span class="r${label === '10' ? ' ten' : ''}">${label}</span><svg class="s"><use href="#suit-${c.suit}"/></svg></div>${center}</div>`;
}
export function cardEl(c: Card | { rank: Rank; suit: number }, extra = ''): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = cardHTML(c, extra);
  const el = t.content.firstElementChild as HTMLElement;
  if ('id' in c) el.dataset.id = String(c.id);
  return el;
}
export const backHTML = (extra = '') => `<div class="card back ${extra}" aria-hidden="true"></div>`;

/** Assign display suits to a rank multiset deterministically (for review / demo where suits are unknown). */
export function suitsFor(ranks: Rank[], used?: Map<Rank, number>): { rank: Rank; suit: number }[] {
  const u = used || new Map<Rank, number>();
  return ranks.map((r) => { const k = u.get(r) || 0; u.set(r, k + 1); return { rank: r, suit: r >= 20 ? -1 : [0, 1, 2, 3][k % 4] }; });
}
