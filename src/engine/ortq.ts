// Builds a QFn on top of an onnxruntime(-web) namespace + per-seat sessions (fast export: z [1,5,162], x [n,D] -> q [n,1]).
import type { Pos } from './cards';
import type { QFn } from './ai';
import { xBatch, xDim, zFeature } from './features';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type OrtLike = { Tensor: any };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SessionLike = { run(feeds: Record<string, any>): Promise<Record<string, { data: any }>> };

export function makeQFn(ort: OrtLike, sessions: Partial<Record<Pos, SessionLike>>, stats?: { calls: number; ms: number }): QFn {
  return async (pos, info, actions) => {
    const s = sessions[pos];
    if (!s) throw new Error('model not loaded: ' + pos);
    const D = xDim(pos);
    const x = xBatch(info, actions);
    const t0 = performance.now();
    const out = await s.run({
      z: new ort.Tensor('float32', zFeature(info.seq), [1, 5, 162]),
      x: new ort.Tensor('float32', x, [actions.length, D]),
    });
    if (stats) { stats.calls++; stats.ms += performance.now() - t0; }
    return Float32Array.from(out.q.data as Float32Array);
  };
}
