// Precomputes the 示范复盘 (seed 80 from the research, user = landlord played by the SL model)
// with the exact same TS engine + ONNX models the browser uses. Output: src/data/demo-review.json
import fs from 'node:fs';
import path from 'node:path';
import * as ort from 'onnxruntime-web';
import { parseMove, rng } from '../src/engine/cards';
import type { Pos } from '../src/engine/cards';
import { makeQFn } from '../src/engine/ortq';
import { computeReview, verifyKeyMoments } from '../src/engine/review';
import { playout } from '../src/engine/ai';
import type { GameRecord } from '../src/engine/game';

const root = path.resolve(import.meta.dirname, '..');
const R = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/review_80.json'), 'utf8'));
ort.env.wasm.numThreads = 1;
const sessions: Partial<Record<Pos, ort.InferenceSession>> = {};
for (const p of ['landlord', 'landlord_up', 'landlord_down'] as Pos[]) sessions[p] = await ort.InferenceSession.create(fs.readFileSync(path.join(root, `public/models/wp/${p}_fast.onnx`)));
const q = makeQFn(ort, sessions);
const rec: GameRecord = {
  v: 1, ruleset: 'classic-douzero', user: 'landlord',
  deal: { landlord: parseMove(R.deal.landlord), landlord_up: parseMove(R.deal.landlord_up), landlord_down: parseMove(R.deal.landlord_down), bottom: parseMove(R.deal.three_landlord_cards) },
  moves: R.log.map((s: { chosen: number[] }) => s.chosen), winner: R.winner, meta: { source: 'demo', seed: 80 },
};
const t0 = Date.now();
const rv = await computeReview(rec, q);
await verifyKeyMoments(rv, q, rng(80), Number(process.env.N || 150));
const ai = await playout(rec.deal, [], q);
const out = { review: rv, aiPlay: { moves: ai.moves, winner: ai.winner } };
fs.writeFileSync(path.join(root, 'src/data/demo-review.json'), JSON.stringify(out));
console.log('demo built in', ((Date.now() - t0) / 1000).toFixed(1), 's; headline:', rv.summary.headline);
for (const s of rv.steps) console.log(s.t, s.grade, s.delta.toFixed(1), s.key ? s.verdict : '', s.verification ? `${s.verification.played.toFixed(2)}→${s.verification.best.toFixed(2)}` : '', s.tags.map((t) => t.code).join(','));
console.log('AI as landlord on the same deal:', ai.winner, ai.moves.length, 'moves');
