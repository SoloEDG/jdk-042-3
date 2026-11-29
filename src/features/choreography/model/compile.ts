import { CELL_COUNT, type FlipEvent, type GrayCandidate, type GrayCuePlan, type GrayIssue, type PerformancePlan, type ShowDocument } from '../../../shared/types';
import { workSignature } from '../../../shared/signature';
import { orderCells } from '../../rules';
import { assignWindows, integrateCell } from '../../gray/lib/exposure';

export interface CompileOptions {
  /** Gray works currently being edited; they are left out until re-solved and confirmed. */
  excludeGrayIds?: string[];
}

function issueFor(document: ShowDocument, workId: string): GrayIssue | null {
  const work = document.grayWorks.find(item => item.id === workId);
  if (!work) return null;
  if (!work.confirmed) return { workId, title: work.name, reason: '尚未确认候选方案' };
  const candidate = work.candidates[work.confirmed];
  if (!candidate) return { workId, title: work.name, reason: '候选方案缺失，需要重新求解' };
  if (candidate.signature !== workSignature(work, candidate.kind, document.rules)) {
    return { workId, title: work.name, reason: '原图、观察窗或曝光设置已改动，需要重新求解' };
  }
  return null;
}

/**
 * Compile the whole show.  Scenes behave as before; each confirmed gray work
 * becomes a cue with its preparation flips, a mechanically quiet exposure
 * interval, and a hold.
 *
 * The exposure interval is where the light is accumulated.  Its flips are
 * carried on the plan (`exposureFlips`) and its per-cell integral is exported
 * (`accumulation`), so preview and recording can recompute the same exposure
 * instead of showing the final bright/dark face.
 */
export function compileShow(document: ShowDocument, options: CompileOptions = {}): PerformancePlan {
  const events: FlipEvent[] = [], cues: PerformancePlan['cues'] = [], gray: GrayCuePlan[] = [], grayIssues: GrayIssue[] = [];
  let cells = Array(CELL_COUNT).fill(0) as number[], cursor = 0;
  const { capacity, duration, stagger, order } = document.rules;
  const excluded = new Set(options.excludeGrayIds ?? []);

  function scheduleTo(targets: Map<number, number>, from: number[], sceneId: string) {
    const changed = orderCells([...targets.keys()].filter(cell => targets.get(cell) !== from[cell]), order);
    const slots = Array(capacity).fill(cursor) as number[];
    let nextStart = cursor, settled = cursor;
    const start = cursor;
    for (const cell of changed) {
      const slot = slots.indexOf(Math.min(...slots));
      const flipStart = Math.max(nextStart, slots[slot]), flipEnd = flipStart + duration / 1000;
      events.push({ cell, from: from[cell], to: targets.get(cell)!, start: flipStart, end: flipEnd, sceneId });
      slots[slot] = flipEnd;
      nextStart = flipStart + stagger / 1000;
      settled = Math.max(settled, flipEnd);
    }
    return { start, settled, flips: changed.length };
  }

  for (const scene of document.scenes) {
    const targets = new Map(scene.cells.map((value, cell) => [cell, value] as const));
    const { start, settled, flips } = scheduleTo(targets, cells, scene.id);
    cues.push({ id: scene.id, kind: 'scene', title: scene.name, start, settled, end: settled + scene.hold, flips });
    cursor = settled + scene.hold;
    cells = [...scene.cells];
  }

  for (const work of document.grayWorks) {
    if (excluded.has(work.id)) continue;
    const issue = issueFor(document, work.id);
    if (issue) { grayIssues.push(issue); continue; }
    const candidate = work.candidates[work.confirmed!] as GrayCandidate;
    const cueStart = cursor;
    // The board is cleared to dark and the window cells take their prepared
    // faces, so the exposure starts from a black field and the accumulated
    // light reads like a long-exposure photograph.  Discs outside the windows
    // stay dark for the whole cue.
    const owned = assignWindows(work.windows).owned.flat();
    const prepared = new Map<number, number>();
    for (let cell = 0; cell < CELL_COUNT; cell++) prepared.set(cell, candidate.startFaces[cell] ?? 0);
    const prep = scheduleTo(prepared, cells, work.id);
    const prepEnd = Math.max(prep.settled, cursor);
    const exposureStart = prepEnd;
    const exposureSec = work.settings.exposureMs / 1000;
    const exposureEnd = exposureStart + exposureSec;
    const exposureFlips = candidate.flips.map(flip => ({ cell: flip.cell, at: flip.at, to: flip.to }));
    for (const flip of exposureFlips) {
      events.push({
        cell: flip.cell, from: flip.to ? 0 : 1, to: flip.to,
        start: exposureStart + flip.at, end: exposureStart + flip.at + duration / 1000,
        sceneId: work.id,
      });
    }
    const end = exposureEnd + work.hold;
    const byCell = new Map<number, { cell: number; at: number; to: number }[]>();
    for (const flip of exposureFlips) {
      const list = byCell.get(flip.cell) ?? [];
      list.push(flip);
      byCell.set(flip.cell, list);
    }
    const accumulation = Array.from({ length: CELL_COUNT }, (_, cell) =>
      Math.round(integrateCell(candidate.startFaces[cell] ?? 0, byCell.get(cell) ?? [], document.rules, exposureSec) * 1000) / 1000);
    gray.push({
      workId: work.id, title: work.name, candidate: candidate.kind,
      cueStart, prepEnd, exposureStart, exposureEnd, end,
      flips: prep.flips + exposureFlips.length, summary: candidate.summary,
      exposureFlips, startFaces: candidate.startFaces.slice(), exposureMs: work.settings.exposureMs,
      windows: work.windows.map(win => ({ id: win.id, name: win.name, x: win.x, y: win.y, w: win.w, h: win.h })),
      flipMs: duration, accumulation, exposureCells: owned,
    });
    cues.push({
      id: work.id, kind: 'gray', title: work.name, start: cueStart, settled: exposureEnd, end,
      flips: prep.flips + exposureFlips.length,
    });
    cursor = end;
    cells = candidate.startFaces.slice();
  }

  const boundaries = events.flatMap(event => [{ t: event.start, delta: 1 }, { t: event.end, delta: -1 }])
    .sort((a, b) => a.t - b.t || a.delta - b.delta);
  let peak = 0, active = 0;
  for (const boundary of boundaries) {
    active += boundary.delta;
    peak = Math.max(peak, active);
  }
  return { events, cues, duration: cursor, peak, gray, grayIssues };
}
