// Holds the most recent game + its review so the settlement card and the review page share one worker run.
import type { GameRecord } from '../engine/game';
import type { Review } from '../engine/review';
import { engine } from './engine';
import type { Progress } from './engine';
import { saveLast, loadLast } from './util';

type Listener = () => void;
export const session = {
  record: null as GameRecord | null,
  review: null as Review | null,
  evalProgress: null as Progress | null,
  verifyProgress: null as Progress | null,
  verifying: false,
  error: null as string | null,
  aiPlay: null as { moves: number[][]; winner: string | null } | null,
  listeners: new Set<Listener>(),
};
const emit = () => session.listeners.forEach((l) => l());

export async function startReview(rec: GameRecord) {
  session.record = rec; session.review = null; session.error = null; session.aiPlay = null; session.verifyProgress = null;
  saveLast('dz-last-record', rec);
  localStorage.removeItem('dz-last-review');
  try {
    const rv = await engine.review(rec, (p) => { session.evalProgress = p; emit(); });
    if (session.record !== rec) return;
    session.review = rv; session.evalProgress = null; emit();
    saveLast('dz-last-review', rv);
    if (rv.steps.some((s) => s.key)) {
      session.verifying = true; emit();
      const v = await engine.verify(rec.moves.length * 13 + 7, 60, (p) => { session.verifyProgress = p; emit(); });
      if (session.record !== rec) return;
      session.review = v; session.verifying = false; session.verifyProgress = null; emit();
      saveLast('dz-last-review', v);
    }
  } catch (e) {
    session.error = String((e as Error).message || e); session.verifying = false; emit();
  }
}

export function restoreLast(): boolean {
  if (session.review) return true;
  const rv = loadLast<Review>('dz-last-review');
  if (rv) { session.review = rv; session.record = rv.record; return true; }
  return false;
}
