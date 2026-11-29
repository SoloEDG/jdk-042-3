import {
  CELL_COUNT, type CandidateKind, type FlipRules, type GrayCandidate, type GrayWork, type GrayWindow,
} from '../../../shared/types';
import { assignWindows, integrateCell, type ScheduledFlip } from './exposure';

/**
 * Recompute each disc's accumulated exposure from the published flips.
 *
 * This is the same integral the recording uses, so the on-screen accumulation
 * map, the reported error and the recorded light are one and the same result —
 * the final bright/dark frame is never substituted for the integral.
 */
export function accumulation(work: GrayWork, candidate: GrayCandidate, rules: FlipRules): Float32Array {
  const exposureSec = work.settings.exposureMs / 1000;
  const byCell = new Map<number, ScheduledFlip[]>();
  for (const flip of candidate.flips) {
    const list = byCell.get(flip.cell) ?? [];
    list.push({ cell: flip.cell, at: flip.at, to: flip.to });
    byCell.set(flip.cell, list);
  }
  const out = new Float32Array(CELL_COUNT);
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    const flips = byCell.get(cell);
    out[cell] = flips && flips.length ? integrateCell(0, flips, rules, exposureSec) : candidate.startFaces[cell];
  }
  return out;
}

export interface WindowInspection {
  win: GrayWindow;
  /** Target and achieved exposure per window cell, row-major. */
  target: Float32Array;
  achieved: Float32Array;
  error: Float32Array;
  /** 1 where the disc is represented by a static face, 0 where driven by timed visits. */
  staticMask: Uint8Array;
  mae: number;
  rmse: number;
  contourMae: number;
  staticCells: number;
  timedCells: number;
}

/**
 * Per-window inspection used by the candidate comparison and the window
 * inspector.  Overlapping windows share a disc: it is counted once, in the
 * first window that contains it, exactly as the solver assigns it.
 */
export function inspectWindows(
  work: GrayWork, target: Float32Array, candidate: GrayCandidate, rules: FlipRules,
): WindowInspection[] {
  const achieved = accumulation(work, candidate, rules);
  const { owned } = assignWindows(work.windows);
  const byCell = new Map<number, ScheduledFlip[]>();
  for (const flip of candidate.flips) {
    const list = byCell.get(flip.cell) ?? [];
    list.push({ cell: flip.cell, at: flip.at, to: flip.to });
    byCell.set(flip.cell, list);
  }
  return work.windows.map((win, index) => {
    const cells = owned[index];
    const localTarget = new Float32Array(win.w * win.h);
    const localAchieved = new Float32Array(win.w * win.h);
    const error = new Float32Array(win.w * win.h);
    const staticMask = new Uint8Array(win.w * win.h);
    let abs = 0, sq = 0, contourAbs = 0, contourWeight = 0, staticCells = 0, timedCells = 0;
    cells.forEach(cell => {
      const col = cell % 32, row = Math.floor(cell / 32);
      const slot = (row - win.y) * win.w + (col - win.x);
      const t = target[cell];
      const a = achieved[cell];
      localTarget[slot] = t;
      localAchieved[slot] = a;
      error[slot] = a - t;
      const isStatic = (byCell.get(cell)?.length ?? 0) === 0;
      staticMask[slot] = isStatic ? 1 : 0;
      abs += Math.abs(a - t); sq += (a - t) * (a - t);
      const weight = Math.max(0.02, work.outline[cell] ?? 0);
      contourAbs += Math.abs(a - t) * weight;
      contourWeight += weight;
      if (t > 0.06) { if (isStatic) staticCells++; else timedCells++; }
    });
    const n = Math.max(1, cells.length);
    return {
      win,
      target: localTarget, achieved: localAchieved, error, staticMask,
      mae: abs / n,
      rmse: Math.sqrt(sq / n),
      contourMae: contourWeight > 0 ? contourAbs / contourWeight : abs / n,
      staticCells, timedCells,
    };
  });
}

export function compareSummaries(outline: GrayCandidate, brightness: GrayCandidate): {
  betterOutline: boolean;
  betterBrightness: boolean;
  sameError: boolean;
  flipDelta: number;
} {
  const sameError = Math.abs(outline.summary.mae - brightness.summary.mae) < 0.002;
  return {
    betterOutline: outline.summary.outlineMae < brightness.summary.outlineMae - 0.002,
    betterBrightness: brightness.summary.mae < outline.summary.mae - 0.002,
    sameError,
    flipDelta: brightness.summary.flips - outline.summary.flips,
  };
}

export function activeCandidate(work: GrayWork, kind: CandidateKind | null): GrayCandidate | null {
  if (!kind) return null;
  return work.candidates[kind] ?? null;
}
