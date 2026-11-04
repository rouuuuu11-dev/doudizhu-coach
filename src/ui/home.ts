import { demo, navHTML, pct, reduced } from './util';
import { renderRiver, riverGeometry, riverPoints } from './river';
import { cardHTML, suitsFor } from './card';
import { GRADE_INFO } from '../engine/review';
import { moveLabel } from '../engine/cards';

export function renderHome(app: HTMLElement) {
  const rv = demo.review;
  const keys = rv.steps.filter((s) => s.key && s.verdict === 'confirmed');
  const hand = rv.record.deal.landlord.slice().sort((a, b) => b - a);
  const faces = suitsFor(hand);
  app.innerHTML = `
  <div class="page home">
    <section class="hero lacquer ${reduced() ? '' : 'enter'}">
      <div class="lamp"></div>
      ${navHTML('home')}
      <div class="hero-copy wrap">
        <p class="eyebrow">DouZero · 赛后 AI 复盘</p>
        <h1>每一手，<br class="m">都有<em>答案</em>。</h1>
        <p class="sub">和两位 AI 打一局斗地主，结束后逐手评估：胜率曲线、AI 前三选择、失误分级，<br class="d">关键手用这副牌的真实回放再验证一遍。</p>
        <div class="ctas">
          <a class="btn gold big" href="#/play">开一局</a>
          <a class="btn big outline-gold" href="#/review/demo">看一局示范复盘</a>
        </div>
      </div>
      <figure class="hero-river" aria-label="示范局的真实胜率曲线">
        <figcaption><span class="dotk"></span>示范局 · 地主视角 AI 估计胜率（真实数据）</figcaption>
        <div class="rv-host" id="heroRiver"></div>
        <div id="callouts"></div>
      </figure>
      <div class="hero-fan" aria-hidden="true">${faces.map((c, i) => `<div class="fan-slot" style="--i:${i};--n:${faces.length}">${cardHTML(c)}</div>`).join('')}</div>
    </section>

    <section class="features wrap">
      <article class="feat glass">
        <div class="feat-ic">◐</div>
        <h3>逐手评估</h3>
        <p>用 DouZero（ICML 2021）的胜率模型，在你自己的每一个出牌点给出 AI 前三选择与胜率差，按 2 / 5 / 15 个百分点分级。</p>
        <div class="legend">${(['best', 'equal', 'inaccuracy', 'mistake', 'blunder'] as const).map((g) => `<span><i class="gb ${g}">${GRADE_INFO[g].sym}</i>${GRADE_INFO[g].label}</span>`).join('')}</div>
      </article>
      <article class="feat glass">
        <div class="feat-ic gold">✦</div>
        <h3>关键手，真牌回放验证</h3>
        <p>只看模型分差会误报。每个关键手都在浏览器里用这副牌的真实手牌各回放 60 局；站不住的失误会降级为「AI 倾向」。</p>
        <p class="muted small">示范局里，4 个分差 ≥5 的出法有 2 个被回放证实。</p>
      </article>
      <article class="feat glass">
        <div class="feat-ic">⇄</div>
        <h3>复式：同一副牌看 AI 怎么打</h3>
        <p>竞技斗地主用复式赛去除运气。复盘里一键让 AI 代你重打这副牌，或在任何一手「重打这一手」，看平行宇宙的结局。</p>
      </article>
    </section>

    <section class="how wrap">
      <div class="how-l">
        <p class="eyebrow">怎么算的</p>
        <h2>诚实的教练，<br>先说清自己的局限。</h2>
      </div>
      <ul class="how-r">
        <li><b>胜率是 AI 的估计。</b>它假设之后所有人都按 DouZero 的方式出牌，只对 AI 自对弈校准过，没有对真人校准。</li>
        <li><b>只用你座位的网络画曲线。</b>三个座位的网络彼此并不一致，拼在一起会来回跳。</li>
        <li><b>失误不能相加。</b>所以这里不会告诉你「本局一共丢了多少胜率」。</li>
        <li><b>只做赛后复盘。</b>不读屏、不实时，不涉及任何计分或兑换。全部计算在你的浏览器里完成。</li>
      </ul>
    </section>
    <footer class="foot wrap"><span>基于快手 <a href="https://github.com/kwai/DouZero" rel="noopener">DouZero</a>（Apache-2.0）· WP 权重来自 Hugging Face palemoky/douzero-baselines</span><a href="#/about">关于与引用 →</a></footer>
  </div>`;

  const host = app.querySelector('#heroRiver') as HTMLElement;
  const callouts = app.querySelector('#callouts') as HTMLElement;
  const draw = (animate: boolean) => {
    const g = renderRiver(host, rv, { mode: 'hero', animate });
    const geo = riverGeometry(rv, host.clientWidth, host.clientHeight, 'hero');
    const { marks } = riverPoints(rv, geo);
    callouts.innerHTML = keys.map((k, i) => {
      const m = marks.find((mm) => mm.s.t === k.t)!;
      const left = (m.x / host.clientWidth) * 100;
      const up = host.clientWidth < 560 ? i % 2 === 0 : m.y > host.clientHeight * 0.78;
      const gi = GRADE_INFO[k.grade];
      const what = k.played.length ? (k.leading ? `首出 ${moveLabel(k.played)}` : `出 ${moveLabel(k.played)}`) : `放过 ${moveLabel(k.toBeat)}`;
      const ver = k.verdict === 'confirmed' ? '回放证实' : 'AI 倾向';
      return `<a class="callout ${up ? 'up' : 'down'} ${k.verdict} ${left > 55 ? 'flip' : ''}" href="#/review/demo?t=${k.t}" style="left:${left}%;top:${m.y}px;--d:${1300 + i * 140}ms"><span class="cl-line"></span><span class="cl-box"><i class="gb ${k.grade}">${gi.sym}</i><b>第 ${k.turn} 手</b> ${what}<span class="num"> ${pct(k.pBest)}→${pct(k.pPlayed)}</span><em>${ver}</em></span></a>`;
    }).join('');
    void g;
  };
  draw(!reduced());
  let to = 0;
  const onR = () => { clearTimeout(to); to = window.setTimeout(() => draw(false), 120); };
  window.addEventListener('resize', onR);
  return () => window.removeEventListener('resize', onR);
}
