/// <reference lib="webworker" />
// Inference + review worker: onnxruntime-web (wasm-only build) loaded with importScripts.
import { makeQFn } from '../engine/ortq';
import type { Pos, Move, Rank } from '../engine/cards';
import { rng } from '../engine/cards';
import { Game } from '../engine/game';
import type { Deal, GameRecord } from '../engine/game';
import { bestAction, estimateLandlord, playout, scoreActions } from '../engine/ai';
import type { QFn } from '../engine/ai';
import { computeReview, verifyKeyMoments } from '../engine/review';
import type { Review } from '../engine/review';

declare const self: DedicatedWorkerGlobalScope;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const ort: any;

const MODEL_BYTES: Record<Pos, number> = { landlord: 5836627, landlord_up: 6063955, landlord_down: 6063955 };
let base = '';
const sessions: Partial<Record<Pos, unknown>> = {};
const loading: Partial<Record<Pos, Promise<void>>> = {};
let q: QFn;
const stats = { calls: 0, ms: 0 };
let lastReview: Review | null = null;

const post = (m: unknown) => self.postMessage(m);

async function fetchModel(pos: Pos, onBytes: (n: number) => void): Promise<Uint8Array> {
  const url = `${base}models/wp/${pos}_fast.onnx`;
  let cache: Cache | null = null;
  try { cache = await caches.open('dz-wp-v1'); const hit = await cache.match(url); if (hit) { const b = new Uint8Array(await hit.arrayBuffer()); onBytes(b.byteLength); return b; } } catch { cache = null; }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error('模型下载失败 ' + res.status);
  const reader = res.body.getReader(); const chunks: Uint8Array[] = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.byteLength; onBytes(got); }
  const out = new Uint8Array(got); let o = 0; for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  try { await cache?.put(url, new Response(out.slice(), { headers: { 'content-type': 'application/octet-stream' } })); } catch { /* quota */ }
  return out;
}

let runtimeReady: Promise<void> | null = null;
function initRuntime() {
  if (!runtimeReady) runtimeReady = (async () => {
    self.importScripts(base + 'ort/ort.wasm.min.js');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = base + 'ort/';
    ort.env.logLevel = 'error';
  })();
  return runtimeReady;
}

async function loadSeats(seats: Pos[], reqId: number) {
  await initRuntime();
  const need = seats.filter((p) => !sessions[p]);
  const total = need.reduce((a, p) => a + MODEL_BYTES[p], 0);
  const got: Record<string, number> = {};
  const report = () => { const s = Object.values(got).reduce((a, b) => a + b, 0); post({ type: 'progress', id: reqId, stage: 'model', done: s, total }); };
  await Promise.all(need.map((p) => {
    if (!loading[p]) loading[p] = (async () => {
      const bytes = await fetchModel(p, (n) => { got[p] = n; report(); });
      sessions[p] = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    })();
    return loading[p];
  }));
  q = makeQFn(ort, sessions as never, stats);
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data; const id = m.id;
  try {
    switch (m.type) {
      case 'init': base = m.base; post({ id, ok: true }); break;
      case 'load': await loadSeats(m.seats, id); post({ id, ok: true, result: { stats } }); break;
      case 'act': {
        const g = Game.fromMoves(m.deal as Deal, m.moves as Move[]);
        await loadSeats([g.acting], id);
        const t0 = performance.now();
        const { move, scored } = await bestAction(g, q);
        post({ id, ok: true, result: { move, ms: performance.now() - t0, n: scored.length } });
        break;
      }
      case 'score': {
        const g = Game.fromMoves(m.deal as Deal, m.moves as Move[]);
        await loadSeats([g.acting], id);
        const s = await scoreActions(g, q, g.acting, true);
        post({ id, ok: true, result: s.map((x) => ({ move: x.move, p: x.p })) });
        break;
      }
      case 'bid': {
        await loadSeats(['landlord'], id);
        const res = await estimateLandlord(m.hand as Rank[], q, rng(m.seed || 1), m.n || 60);
        post({ id, ok: true, result: { mean: res.mean, p10: res.p10, p90: res.p90 } });
        break;
      }
      case 'review': {
        const rec = m.record as GameRecord;
        await loadSeats([rec.user], id);
        const rv = await computeReview(rec, q, (p) => post({ type: 'progress', id, ...p }));
        lastReview = rv;
        post({ id, ok: true, result: rv });
        break;
      }
      case 'verify': {
        if (!lastReview) throw new Error('no review');
        await loadSeats(['landlord', 'landlord_up', 'landlord_down'], id);
        await verifyKeyMoments(lastReview, q, rng(m.seed || 7), m.n || 60, 0.1, (p) => post({ type: 'progress', id, ...p }));
        post({ id, ok: true, result: lastReview });
        break;
      }
      case 'playout': {
        await loadSeats(['landlord', 'landlord_up', 'landlord_down'], id);
        const res = await playout(m.deal as Deal, m.prefix as Move[], q, m.max || 999);
        // user-seat win rate along the alternative line (for the dashed branch on the river)
        const user = m.user as Pos | undefined; const userP: { t: number; p: number }[] = [];
        if (user) {
          const g = Game.fromMoves(m.deal as Deal, m.prefix as Move[]);
          for (const mv of res.moves) {
            if (g.acting === user) { const s = await scoreActions(g, q, user, true); const hit = s.find((x) => x.move.join() === mv.join()); if (hit) userP.push({ t: g.seq.length, p: hit.p }); }
            g.step(mv);
          }
        }
        post({ id, ok: true, result: { ...res, userP } });
        break;
      }
      default: throw new Error('unknown ' + m.type);
    }
  } catch (err) {
    post({ id, ok: false, error: String((err as Error)?.message || err) });
  }
};
