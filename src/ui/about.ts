import { navHTML } from './util';

export function renderAbout(app: HTMLElement) {
  app.innerHTML = `
  <div class="page about lacquer">
    ${navHTML('about')}
    <article class="wrap prose">
      <p class="eyebrow">关于</p>
      <h1>一个诚实的 AI 复盘教练</h1>
      <p class="lead">斗地主复盘教练让你和两位 AI 打一局经典斗地主，结束后在浏览器里逐手评估你的每一次出牌。全部计算都在你的设备上完成，没有服务器，也不上传任何牌局。</p>

      <section>
        <h2>AI 从哪里来</h2>
        <p>评估与对手都使用 <b>DouZero</b> 的 WP（胜负）模型。DouZero 由快手 AI 平台部提出，代码以 Apache-2.0 许可开源；本站使用的权重来自 Hugging Face 镜像 <code>palemoky/douzero-baselines</code>，与第三方仓库中的 WP 副本 SHA256 一致，并导出为 ONNX、用 onnxruntime-web（WebAssembly）运行。</p>
        <ul>
          <li>论文：Daochen Zha, Jingru Xie, Wenye Ma, Sheng Zhang, Xiangru Lian, Xia Hu, Ji Liu. <i>DouZero: Mastering DouDizhu with Self-Play Deep Reinforcement Learning.</i> ICML 2021（arXiv:2106.06135）。</li>
          <li>代码：<a href="https://github.com/kwai/DouZero" rel="noopener">github.com/kwai/DouZero</a>（Apache-2.0，<a href="./DouZero-LICENSE.txt">许可证全文</a>）。</li>
          <li>本站与快手及 DouZero 作者无关联，模型仅用于赛后复盘展示。</li>
        </ul>
        <pre class="bib">@InProceedings{pmlr-v139-zha21a,
  title     = {DouZero: Mastering DouDizhu with Self-Play Deep Reinforcement Learning},
  author    = {Zha, Daochen and Xie, Jingru and Ma, Wenye and Zhang, Sheng and Lian, Xiangru and Hu, Xia and Liu, Ji},
  booktitle = {Proceedings of the 38th International Conference on Machine Learning},
  pages     = {12333--12344},
  year      = {2021},
  volume    = {139},
  series    = {Proceedings of Machine Learning Research},
  publisher = {PMLR}
}</pre>
      </section>

      <section>
        <h2>「胜率」到底是什么</h2>
        <p>WP 模型给每个合法出法打一个 Q 值，这里把它换算成 <b>AI 估计胜率 = (Q+1)/2</b>。它的意思是：在你只看得到自己手牌和公开出牌记录的情况下，出这一手之后、所有人都按 DouZero 的方式打完，你方赢的可能性。</p>
        <ul>
          <li><b>没有对真人校准。</b>在 AI 自对弈的 12,413 个决策上它校准良好（各分桶偏差在 4 个百分点以内），但面对真人对手的偏差没有测过。</li>
          <li><b>假设之后都按 AI 的方式打。</b>「冒险等对手犯错」这类价值它评估不到。</li>
          <li><b>三个座位的网络并不一致。</b>同一局面里，地主网络和农民网络给出的胜率加起来远不到 100%，所以胜率河只用<b>你座位的网络</b>、只在<b>你的出牌点</b>上画。</li>
          <li><b>很多局面有几手几乎等价。</b>所以每手都展示前三选择和差距，差距小于 2 个百分点视为等价。</li>
        </ul>
      </section>

      <section>
        <h2>失误怎么定级</h2>
        <table class="gtable">
          <tr><th>级别</th><th>条件（Δ = AI 首选胜率 − 你的选择）</th></tr>
          <tr><td><i class="gb best">★</i> 最佳 / <i class="gb equal">✓</i> 等价</td><td>与首选相同；或 Δ &lt; 2 个百分点；或首选与次选相差不到 2 个百分点且你出的是其中之一</td></tr>
          <tr><td><i class="gb inaccuracy">?!</i> 小失误</td><td>2–5 个百分点</td></tr>
          <tr><td><i class="gb mistake">?</i> 失误</td><td>5–15 个百分点</td></tr>
          <tr><td><i class="gb blunder">??</i> 严重失误</td><td>超过 15 个百分点</td></tr>
          <tr><td>不定级</td><td>AI 首选胜率低于 3% 或高于 97%，胜负已定</td></tr>
        </table>
        <p><b>关键手</b>是 Δ 最大、且不小于 5 个百分点的前三手。只看分差会误报，所以每个关键手都会用<b>这副牌的真实手牌</b>从那一手起分两支各回放 60 局（示范局为 150 局），三家按 AI 的概率（softmax，τ=0.1）续打。回放差值与分差同号、且不小于分差的一半，才标为「已证实」；否则降级为「AI 倾向」。</p>
        <p><b>失误不能相加。</b>研究显示，把每手的 Δ 加总并不等于本局损失的胜率，所以这里不显示「本局一共丢了多少」。</p>
        <p>解释文字由规则标签（该管不管、控制牌用早了、拆牌、首出选择、带牌选择、送上门、忽略炸弹可能、报牌应对、没送队友等 11 类）和固定模板拼成，只引用公开信息和模型数值，不让大模型自由发挥。</p>
      </section>

      <section>
        <h2>规则口径</h2>
        <ul>
          <li>以 DouZero 原版出牌规则评估：54 张，地主 20 张、农民各 17 张。</li>
          <li><b>没有叫分、抢地主、加倍和春天。</b>开局的「叫地主」是简化版：用地主模型对你的 17 张随机抽 60 次底牌估计当地主的胜率，只作参考；你不叫时由估计更高的 AI 当地主。</li>
          <li>和部分 App 的细则略有不同，例如 DouZero 允许双王作为四带二的两张单牌。</li>
        </ul>
      </section>

      <section>
        <h2>只做赛后复盘</h2>
        <p>本站不读屏、不实时给建议，也不涉及任何计分兑换。对局中默认不显示胜率；用过「提示」的出牌会在复盘里标注。</p>
      </section>

      <section>
        <h2>技术</h2>
        <p>Vite + TypeScript 纯静态站。合法出牌生成与特征编码用 TypeScript 复刻 DouZero 原版，并与 Python 原版逐局面对照（合法动作、状态特征、历史特征 0 差异）；推理在 Web Worker 中用 onnxruntime-web 的 wasm 构建运行，模型（每个约 6 MB）按需加载并缓存在浏览器里。字体为自托管子集：思源宋体、思源黑体（SIL OFL）、Barlow Condensed、Bodoni Moda（SIL OFL）。</p>
      </section>
      <section>
        <h2>显示设置</h2>
        <p>系统开启「减少动态效果」时会自动只保留淡入淡出。也可以在这里手动切换：</p>
        <p><button class="btn" id="rmToggle" aria-pressed="false">减少动态效果：关</button></p>
      </section>
      <p><a class="btn gold" href="#/play">开一局</a> <a class="btn outline-gold" href="#/review/demo">看示范复盘</a></p>
    </article>
    <footer class="foot wrap"><span>基于快手 DouZero（Apache-2.0）</span><a href="#/">返回首页</a></footer>
  </div>`;
  const b = app.querySelector('#rmToggle') as HTMLButtonElement;
  const sync = () => { const on = document.documentElement.classList.contains('reduce-motion'); b.setAttribute('aria-pressed', String(on)); b.textContent = `减少动态效果：${on ? '开' : '关'}`; };
  b.addEventListener('click', () => { const on = !document.documentElement.classList.contains('reduce-motion'); document.documentElement.classList.toggle('reduce-motion', on); localStorage.setItem('dz-reduce-motion', on ? '1' : '0'); sync(); });
  sync();
}
