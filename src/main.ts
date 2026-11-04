import './ui/fonts.css';
import './ui/styles.css';
import './ui/pages.css';
import { injectSprite } from './ui/card';
import { renderHome } from './ui/home';
import { renderPlay } from './ui/play';
import { renderReview } from './ui/reviewPage';
import { renderAbout } from './ui/about';

injectSprite();
const app = document.getElementById('app')!;
let cleanup: (() => void) | void;

function route() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, query] = h.split('?');
  const params = new URLSearchParams(query || '');
  if (cleanup) { try { cleanup(); } catch { /* noop */ } cleanup = undefined; }
  app.innerHTML = '';
  window.scrollTo(0, 0);
  if (path.startsWith('/play')) cleanup = renderPlay(app, params);
  else if (path.startsWith('/review')) cleanup = renderReview(app, path.split('/')[2] || 'demo', params);
  else if (path.startsWith('/about')) cleanup = renderAbout(app);
  else cleanup = renderHome(app);
  document.title = path.startsWith('/play') ? '对局 · 斗地主复盘教练' : path.startsWith('/review') ? '复盘 · 斗地主复盘教练' : path.startsWith('/about') ? '关于 · 斗地主复盘教练' : '斗地主复盘教练 · 每一手，都有答案';
}
window.addEventListener('hashchange', route);
if (localStorage.getItem('dz-reduce-motion') === '1') document.documentElement.classList.add('reduce-motion');
route();
