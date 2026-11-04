# 斗地主复盘教练 · doudizhu-coach

**每一手，都有答案。** 和两位 DouZero AI 打一局斗地主，结束后在浏览器里逐手复盘：胜率河、AI 前三选择、失误分级，关键手用这副牌的真实手牌回放再验证一遍。

线上地址：https://rouuuuu11-dev.github.io/doudizhu-coach/

## 功能
- **首屏胜率河**：示范局（seed 80）的真实胜率曲线，金色标出两个被真实牌回放证实的转折点，点击直达那一手。
- **对局**：漆绿描金牌桌、象牙牌面、弧形手牌；拖动/点选选牌，合法性实时提示，「提示」循环合法出法（会在复盘中标注）；手机竖屏双排手牌。简化叫地主：地主模型对 17 张随机抽 60 次底牌估计当地主胜率。
- **结算卡 → 复盘**：AI 一致率、失误分级计数、一句话总评；胜率河可点击、按开局/中盘/残局分段；每手前三选择与胜率差；11 类规则标签 + 模板解释；关键手在 Web Worker 内做真实牌局 softmax 回放（τ=0.1，每支 60 局），未通过的降级为「AI 倾向」；下一个关键时刻（N 键）；明牌 / 当时视角；记牌器随复盘回溯；推演后续（幽灵牌 + 河上虚线分支）；重打这一手（即时判定）。
- **复式挑战**：同一副牌让 AI 坐你的位置从头打一遍。
- **关于**：DouZero 署名与引用、胜率口径与局限（未对真人校准、失误不可相加、三座位网络不一致）。

## 技术
- Vite + TypeScript，纯静态，零外部运行时请求（字体为自托管子集）。
- `src/engine/`：DouZero 合法出牌、牌型判定、特征编码的 TS 复刻（与 Python 原版逐局面对照 0 差异），复盘引擎（定级、标签、回放验证、解释模板）。
- `src/worker/engine.worker.ts`：onnxruntime-web **wasm-only 构建**（`ort.wasm.min.js`），模型懒加载 + 进度 + Cache Storage 缓存。
- 模型：`public/models/wp/*_fast.onnx`（DouZero WP，fp32，每个约 6 MB；LSTM 只算一次的等价导出）。

## 开发与验证
```bash
npm install
npm test            # 规则/特征对照 Python、ONNX 推理对照 PyTorch、seed 80 前三选择、定级与回放逻辑
npm run build       # 含类型检查
python3 tests/e2e/run.py --sizes 1440,1024,390   # Playwright 自动打完整局并进入复盘、截图
```
部署：`BASE_PATH=/doudizhu-coach/ npm run build`，把 `dist/`（加 `.nojekyll`）推到 `gh-pages`。

## 署名与许可
- DouZero（快手，Apache-2.0）：https://github.com/kwai/DouZero ；权重来自 Hugging Face `palemoky/douzero-baselines`（WP）。
- Zha, D., Xie, J., Ma, W., Zhang, S., Lian, X., Hu, X., Liu, J. *DouZero: Mastering DouDizhu with Self-Play Deep Reinforcement Learning.* ICML 2021.
- 本项目与快手及 DouZero 作者无关联；仅做赛后复盘，不读屏、不实时，不涉及任何计分兑换。见 `NOTICE`。
