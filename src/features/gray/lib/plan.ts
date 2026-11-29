import { CELL_COUNT, type FlipRules, type GrayCandidate, type GrayCuePlan, type GrayWork } from '../../../shared/types';
import { integrateCell, lightIntegral, type ScheduledFlip } from './exposure';

export interface GrayAccumulation {
  /** Exposure 0–1 per cell, integrated over the full interval. */
  exposure: Float32Array;
  /** Starting face per cell, for discs that stay put. */
  startFace: Float32Array;
  /** Exposure accumulated up to a time t inside the interval (0–1). */
  at: (t: number) => Float32Array;
}

/**
 * Recompute a work's accumulation from its published flips.
 *
 * Both the inspector and the recorder call this, so what is displayed as the
 * accumulated image is exactly what the recording's light integral produces —
 * the final bright/dark face is never substituted for the accumulation.
 */
export function accumulateGray(work: GrayWork, candidate: GrayCandidate, rules: FlipRules): GrayAccumulation {
  const exposureSec = work.settings.exposureMs / 1000;
  const byCell = new Map<number, ScheduledFlip[]>();
  for (const flip of candidate.flips) {
    const list = byCell.get(flip.cell) ?? [];
    list.push({ cell: flip.cell, at: flip.at, to: flip.to });
    byCell.set(flip.cell, list);
  }
  const startFace = new Float32Array(CELL_COUNT);
  for (let cell = 0; cell < CELL_COUNT; cell++) startFace[cell] = candidate.startFaces[cell] ?? 0;
  const exposure = new Float32Array(CELL_COUNT);
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    exposure[cell] = integrateCell(startFace[cell], byCell.get(cell) ?? [], rules, exposureSec);
  }
  return {
    exposure,
    startFace,
    at: (t: number) => {
      const elapsed = Math.max(0, Math.min(exposureSec, t));
      const value = new Float32Array(CELL_COUNT);
      for (let cell = 0; cell < CELL_COUNT; cell++) {
        value[cell] = exposureSec > 0 ? Math.min(1, lightIntegral(startFace[cell], byCell.get(cell) ?? [], rules, elapsed) / exposureSec) : startFace[cell];
      }
      return value;
    },
  };
}

export function grayCuesAt(cues: GrayCuePlan[], time: number): GrayCuePlan | null {
  return cues.find(cue => time >= cue.cueStart && time < cue.end) ?? null;
}
