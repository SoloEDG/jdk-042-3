import { CELL_COUNT, type DiscState, type PerformancePlan } from '../../../shared/types';
import { lightIntegral } from '../../gray/lib/exposure';

/**
 * Sample the board at time `t`.
 *
 * For a gray cue each disc's `light` is the exposure accumulated *inside the
 * interval so far*, integrated from the plan's own flips with the plan's flip
 * duration.  Only cells inside the observation windows carry a light value; the
 * rest keep their usual faces.  The recorder draws exactly this value, so the
 * preview and the video are the same function of the same plan — the final
 * bright/dark face is never substituted for the accumulation.
 */
export function samplePlan(plan: PerformancePlan, time: number): DiscState[] {
  const discs: DiscState[] = Array.from({ length: CELL_COUNT }, () => ({ face: 0, angle: 0, moving: false, light: null }));
  for (const event of plan.events) {
    if (time < event.start) continue;
    const progress = Math.min(1, (time - event.start) / Math.max(1e-6, event.end - event.start));
    const angle = progress * progress * (3 - 2 * progress);
    discs[event.cell] = { face: angle < 0.5 ? event.from : event.to, angle, moving: progress < 1, light: null };
  }
  for (const cue of plan.gray) {
    if (time < cue.prepEnd || time > cue.end) continue;
    const active = time >= cue.exposureStart;
    const elapsed = active ? Math.max(0, Math.min(cue.exposureMs / 1000, time - cue.exposureStart)) : 0;
    const byCell = new Map<number, { cell: number; at: number; to: number }[]>();
    for (const flip of cue.exposureFlips) {
      const list = byCell.get(flip.cell) ?? [];
      list.push(flip);
      byCell.set(flip.cell, list);
    }
    const exposureSec = cue.exposureMs / 1000;
    for (const cell of cue.exposureCells) {
      const flips = byCell.get(cell) ?? [];
      const face = flips.length ? 0 : cue.startFaces[cell] ?? 0;
      // Before the exposure starts the disc already holds its prepared face, so
      // the running integral there is zero; once it starts, light accumulates.
      const light = active
        ? Math.min(1, lightIntegral(face, flips, { duration: cue.flipMs }, elapsed) / Math.max(1e-6, exposureSec))
        : 0;
      discs[cell] = { ...discs[cell], light };
    }
  }
  return discs;
}

export function formatTime(seconds: number): string {
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toFixed(2).padStart(5, '0')}`;
}
