import demoData from '../data/demo-review.json';
import type { Review } from '../engine/review';
import type { Move } from '../engine/cards';

export const demo = demoData as unknown as { review: Review; aiPlay: { moves: Move[]; winner: 'landlord' | 'farmer' } };

export const reduced = () => document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const pct = (p: number) => `${Math.round(Math.min(1, Math.max(0, p)) * 100)}%`;
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function navHTML(active: 'home' | 'demo' | 'play' | 'about' | '') {
  const a = (k: string) => (k === active ? 'aria-current="page"' : '');
  return `<nav class="nav"><a class="brand" href="#/"><span class="seal">复盘</span><b>斗地主复盘教练</b></a><div class="links"><a href="#/review/demo" ${a('demo')}>示范复盘</a><a href="#/play" ${a('play')}>开一局</a><a href="#/about" ${a('about')}>关于</a></div></nav>`;
}

export function toast(msg: string, ms = 2200) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), ms);
}

export function countUp(el: HTMLElement, to: number, ms = 600, suffix = '') {
  if (reduced()) { el.textContent = to + suffix; return; }
  const t0 = performance.now();
  const tick = (now: number) => {
    const k = Math.min(1, (now - t0) / ms); const e = 1 - Math.pow(1 - k, 3);
    el.textContent = Math.round(to * e) + suffix;
    if (k < 1) requestAnimationFrame(tick); else { el.animate([{ transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 180, easing: 'ease-out' }); }
  };
  requestAnimationFrame(tick);
}

export function saveLast(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* quota */ } }
export function loadLast<T>(key: string): T | null { try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : null; } catch { return null; } }
