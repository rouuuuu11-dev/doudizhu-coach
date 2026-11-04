// Promise wrapper around the inference worker, with progress callbacks.
import EngineWorker from '../worker/engine.worker.ts?worker';
import type { Deal, GameRecord } from '../engine/game';
import type { Move, Pos, Rank } from '../engine/cards';
import type { Review } from '../engine/review';

export interface Progress { stage: 'model' | 'eval' | 'verify'; done: number; total: number }
type Pending = { resolve: (v: never) => void; reject: (e: Error) => void; onProgress?: (p: Progress) => void };

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();
export const modelState = { loaded: new Set<Pos>(), listeners: new Set<(p: Progress | null) => void>() };

function ensure(): Worker {
  if (worker) return worker;
  worker = new EngineWorker();
  worker.onmessage = (e) => {
    const m = e.data;
    const p = pending.get(m.id);
    if (m.type === 'progress') {
      p?.onProgress?.(m);
      if (m.stage === 'model') modelState.listeners.forEach((l) => l(m));
      return;
    }
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve(m.result as never); else p.reject(new Error(m.error));
  };
  worker.onerror = (e) => { console.warn('worker error', e.message); };
  const base = new URL(import.meta.env.BASE_URL, location.href).href;
  call('init', { base });
  return worker;
}

function call<T>(type: string, payload: Record<string, unknown>, onProgress?: (p: Progress) => void): Promise<T> {
  const w = ensure();
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as never, reject, onProgress });
    w.postMessage({ id, type, ...payload });
  });
}

export const engine = {
  load: (seats: Pos[], onProgress?: (p: Progress) => void) => call<{ stats: unknown }>('load', { seats }, onProgress).then((r) => { seats.forEach((s) => modelState.loaded.add(s)); modelState.listeners.forEach((l) => l(null)); return r; }),
  act: (deal: Deal, moves: Move[]) => call<{ move: Move; ms: number; n: number }>('act', { deal, moves }),
  score: (deal: Deal, moves: Move[]) => call<{ move: Move; p: number }[]>('score', { deal, moves }),
  bid: (hand: Rank[], seed: number, n = 60) => call<{ mean: number; p10: number; p90: number }>('bid', { hand, seed, n }),
  review: (record: GameRecord, onProgress?: (p: Progress) => void) => call<Review>('review', { record }, onProgress),
  verify: (seed: number, n: number, onProgress?: (p: Progress) => void) => call<Review>('verify', { seed, n }, onProgress),
  playout: (deal: Deal, prefix: Move[], user?: Pos, max?: number) => call<{ moves: Move[]; winner: 'landlord' | 'farmer' | null; userP: { t: number; p: number }[] }>('playout', { deal, prefix, user, max }),
};
