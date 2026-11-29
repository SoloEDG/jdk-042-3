import {
  CELL_COUNT, type CandidateKind, type FlipRules, type GrayCandidate, type GrayWork,
} from '../../../shared/types';
import { workSignature } from '../../../shared/signature';
import {
  assignWindows, flashSeconds, integrateCell, scheduleLaunches, type DesiredFlip, type ScheduledFlip,
} from '../lib/exposure';
import { loadImage, sampleSource, type GrayTarget } from '../lib/image';

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** 4×4 ordered-dither threshold in (0,1), used only where no timed flip fits. */
export function ditherThreshold(cell: number): number {
  return (BAYER[(Math.floor(cell / 32) % 4) * 4 + (cell % 32) % 4] + 0.5) / 16;
}

function shapedTarget(work: GrayWork, target: GrayTarget, cell: number): number {
  const gamma = Math.max(0.2, work.settings.gamma);
  return Math.min(1, Math.max(0, Math.pow(Math.max(0, target.value[cell]), 1 / gamma) * work.settings.gain));
}

function contourWeight(work: GrayWork, target: GrayTarget, cell: number, outlineWeight: number): number {
  return Math.min(1, target.edge[cell] * outlineWeight + (work.outline[cell] ?? 0) * Math.max(0.5, outlineWeight));
}

export interface PlannedVisit {
  cell: number;
  /** Launch time of the single bright flip, relative to the exposure start. */
  at: number;
  /** Stable bright hold after the flip, in seconds. */
  dwell: number;
  achieved: number;
  wanted: number;
  windowIndex: number;
}

export interface SolvedPlan {
  visits: PlannedVisit[];
  flips: ScheduledFlip[];
  /** Face held for the whole interval, for discs with no timed flip. */
  startFaces: number[];
  achieved: Float32Array;
  peak: number;
  /** Flips the exposure can afford (drivers × flips per driver). */
  budget: number;
  /** Timed flips refused because of a window's flip budget or the driver pool. */
  dropped: number;
}

interface Requirement {
  cell: number;
  wanted: number;
  priority: number;
  windowIndex: number;
  /** Desired launch time for the bright flip, before driver packing. */
  at: number;
  /** Static face used if the flip is refused. */
  fallbackFace: number;
}

/**
 * Joint solve for one candidate.
 *
 * Every disc is prepared dark before the exposure.  Its grey comes from a
 * *single* late flip to the bright face: the later the flip, the darker the
 * resulting grey, because the bright face then holds for a shorter remainder of
 * the interval.  The fly-through itself passes side-on, and its fading projected
 * area is integrated rather than assumed away.  Nothing is tinted, and the same
 * integral is what the preview, the inspector and the recorder use.
 *
 * Two shared limits are resolved jointly rather than per disc:
 *  - each window's `maxFlips` is a flip budget for the whole window.  A timed
 *    disc costs exactly one flip, so a tight budget means only that many discs
 *    can carry a true grey; the rest fall back to a static face or ordered
 *    spatial dithering.  The outline candidate spends the budget on contour
 *    cells first, the brightness candidate on mid-tones and bright cells first.
 *    No disc ever spends more than one flip, so the per-disc ceiling is one and
 *    the window total is the binding constraint.
 *  - the driver pool allows at most `capacity` discs in motion at once.  Launch
 *    times are packed against it; a disc holding its bright face costs no driver
 *    time.  Launches that would overrun the interval are dropped to a static
 *    face and counted.
 *
 * Targets too dark (below the minimum bright dwell) or too bright (within one
 * flip of the interval end) cannot be reached by a timed flip and use the
 * nearest static face instead.  Every fallback is reflected in `spatial`,
 * `dropped` and the per-window statistics.
 */
export function solvePlan(work: GrayWork, target: GrayTarget, kind: CandidateKind, rules: FlipRules): SolvedPlan {
  const exposureSec = work.settings.exposureMs / 1000;
  const flipSec = rules.duration / 1000;
  const flash = flashSeconds(rules);
  const { owned } = assignWindows(work.windows);
  const startFaces = new Array<number>(CELL_COUNT).fill(0);
  const requirements: Requirement[] = [];

  for (let index = 0; index < work.windows.length; index++) {
    const win = work.windows[index];
    const minDwell = Math.min(win.minDwell, Math.max(0, exposureSec * 1000 - flipSec * 1000 * 2)) / 1000;
    // One timed flip covers [minLight, maxLight]; outside that the nearest face wins.
    const minLight = (minDwell + flash) / exposureSec;
    const maxLight = 1 - (flipSec - flash) / exposureSec;
    for (const cell of owned[index]) {
      const wanted = shapedTarget(work, target, cell);
      const edge = contourWeight(work, target, cell, win.outlineWeight);
      const priority = kind === 'outline'
        ? Math.max(0.001, edge * 4 + wanted * 0.1)
        : Math.max(0.001, 1 - Math.abs(wanted - 0.5) * 0.7 + wanted * 0.2);
      if (wanted <= minLight) {
        // Darker than a minimum bright dwell can produce.  The outline candidate
        // keeps a contour cell on a solid face so a thin stroke is never split by
        // dithering; the brightness candidate dithers to keep the local mean.
        const dither = ditherThreshold(cell) < wanted ? 1 : 0;
        startFaces[cell] = kind === 'outline' && edge >= 0.25 ? 0 : Math.abs(dither - wanted) <= wanted ? dither : 0;
        continue;
      }
      if (wanted >= maxLight) { startFaces[cell] = 1; continue; }
      // Bright flip at `at`; solve for the remaining hold so the integral hits `wanted`.
      const at = exposureSec * (1 - wanted) - flipSec + flash;
      // If a window cannot afford any flip, this cell keeps a dithered face.
      if (win.maxFlips < 1 || at < 0) {
        startFaces[cell] = ditherThreshold(cell) < wanted ? 1 : 0;
        continue;
      }
      requirements.push({
        cell, wanted, priority, windowIndex: index, at,
        fallbackFace: kind === 'outline' && edge >= 0.25
          ? (wanted >= 0.5 ? 1 : 0)
          : ditherThreshold(cell) < wanted ? 1 : 0,
      });
    }
  }

  // Window flip budgets: each timed disc costs one flip.  Award by priority.
  const admitted: Requirement[] = [];
  for (let index = 0; index < work.windows.length; index++) {
    const budgetLeft = Math.max(0, Math.floor(work.windows[index].maxFlips));
    const pool = requirements.filter(request => request.windowIndex === index)
      .sort((a, b) => b.priority - a.priority || Math.abs(a.wanted - 0.5) - Math.abs(b.wanted - 0.5) || a.cell - b.cell)
      .slice(0, budgetLeft);
    admitted.push(...pool);
  }
  const admittedCells = new Set(admitted.map(request => request.cell));
  for (const request of requirements) if (!admittedCells.has(request.cell)) startFaces[request.cell] = request.fallbackFace;

  // Place launches under the full-screen driver limit.
  const desired: DesiredFlip[] = admitted.map(request => ({ cell: request.cell, at: request.at, to: 1 }));
  const schedule = scheduleLaunches(desired, rules.capacity, flipSec, exposureSec);
  const scheduledCells = new Map(schedule.flips.map(flip => [flip.cell, flip.at]));
  for (const request of admitted) if (!scheduledCells.has(request.cell)) startFaces[request.cell] = request.fallbackFace;

  const flips = schedule.flips;
  const achieved = new Float32Array(CELL_COUNT);
  const flipsByCell = new Map<number, ScheduledFlip[]>();
  for (const flip of flips) {
    const list = flipsByCell.get(flip.cell) ?? [];
    list.push(flip);
    flipsByCell.set(flip.cell, list);
  }
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    const cellFlips = flipsByCell.get(cell);
    achieved[cell] = cellFlips ? integrateCell(0, cellFlips, rules, exposureSec) : startFaces[cell];
  }
  const finalFaces = startFaces.map((face, cell) => (flipsByCell.has(cell) ? 0 : face));
  const requestByCell = new Map(admitted.map(request => [request.cell, request]));
  const visits: PlannedVisit[] = [...flipsByCell.entries()].flatMap(([cell, cellFlips]) => cellFlips.map(flip => ({
    cell,
    at: flip.at,
    dwell: Math.max(0, exposureSec - (flip.at + flipSec)),
    achieved: achieved[cell],
    wanted: requestByCell.get(cell)?.wanted ?? 0,
    windowIndex: requestByCell.get(cell)?.windowIndex ?? 0,
  })));

  return {
    visits,
    flips,
    startFaces: finalFaces,
    achieved,
    peak: schedule.peak,
    budget: Math.floor(exposureSec * rules.capacity / Math.max(flipSec, 1e-6)),
    dropped: requirements.length - visits.length,
  };
}

export interface CandidatePair {
  outline: GrayCandidate;
  brightness: GrayCandidate;
  target: GrayTarget;
}

/** Solve both candidates from one target so their statistics are directly comparable. */
export async function solveCandidates(work: GrayWork, rules: FlipRules): Promise<CandidatePair> {
  const image = await loadImage(work.source.dataUrl);
  const target = sampleSource(image, work.settings, work.windows);
  const build = (kind: CandidateKind): GrayCandidate => {
    const plan = solvePlan(work, target, kind, rules);
    return {
      kind,
      flips: plan.flips.map(flip => ({ cell: flip.cell, at: flip.at, to: flip.to })),
      startFaces: plan.startFaces,
      summary: summarise(work, target, plan, rules),
      signature: workSignature(work, kind, rules),
    };
  };
  return { outline: build('outline'), brightness: build('brightness'), target };
}

function summarise(work: GrayWork, target: GrayTarget, plan: SolvedPlan, rules: FlipRules): GrayCandidate['summary'] {
  const exposureSec = work.settings.exposureMs / 1000;
  const flipSec = rules.duration / 1000;
  const { owned } = assignWindows(work.windows);
  const visitByCell = new Map(plan.visits.map(visit => [visit.cell, visit]));
  const windows = work.windows.map((win, index) => {
    const cells = owned[index] ?? [];
    const minDwell = Math.min(win.minDwell, Math.max(0, exposureSec * 1000 - flipSec * 2000)) / 1000;
    let abs = 0, sq = 0, bias = 0, edgeAbs = 0, edgeWeight = 0;
    let active = 0, spatial = 0, timedCells = 0, dwellOk = 0, dwellViolations = 0;
    for (const cell of cells) {
      const wanted = target.value[cell];
      const got = plan.achieved[cell];
      const error = got - wanted;
      abs += Math.abs(error); sq += error * error; bias += error;
      const weight = Math.max(target.edge[cell], work.outline[cell] ?? 0) * (win.outlineWeight || 0);
      edgeAbs += Math.abs(error) * weight; edgeWeight += weight;
      if (wanted <= 0.04) continue;
      active++;
      const visit = visitByCell.get(cell);
      if (!visit) { spatial++; continue; }
      timedCells++;
      if (visit.dwell + 1e-6 >= minDwell) dwellOk++;
      else dwellViolations++;
    }
    const n = Math.max(1, cells.length);
    return {
      windowId: win.id,
      mae: abs / n,
      rmse: Math.sqrt(sq / n),
      bias: bias / n,
      outlineMae: edgeWeight > 0 ? edgeAbs / edgeWeight : abs / n,
      spatial: active ? spatial / active : 0,
      dwellOk: timedCells ? dwellOk / timedCells : 1,
      dwellViolations,
      staticCells: active - timedCells,
      timedCells,
      dropped: plan.dropped,
      cells: cells.length,
    };
  });
  let area = 0, mae = 0, edgeAbs = 0, edgeCells = 0, active = 0, spatial = 0;
  for (let index = 0; index < windows.length; index++) {
    const stat = windows[index];
    mae += stat.mae * stat.cells; area += stat.cells;
    const win = work.windows[index];
    if (win.outlineWeight > 0) { edgeAbs += stat.outlineMae * stat.cells; edgeCells += stat.cells; }
    for (const cell of owned[index]) {
      if (target.value[cell] > 0.04) {
        active++;
        if (!visitByCell.has(cell)) spatial++;
      }
    }
  }
  return {
    windows,
    mae: area ? mae / area : 0,
    outlineMae: edgeCells ? edgeAbs / edgeCells : 0,
    flips: plan.flips.length,
    peak: plan.peak,
    budget: plan.budget,
    spatial: active ? spatial / active : 0,
    dropped: plan.dropped,
  };
}

export interface CellProbe {
  cell: number;
  column: number;
  row: number;
  windowName: string | null;
  target: number;
  achieved: number;
  edge: number;
  outline: number;
  startFace: number;
  flips: number;
  visits: number;
  minStableDwellMs: number;
  staticFace: boolean;
}

export function probeCell(work: GrayWork, target: GrayTarget, candidate: GrayCandidate, cell: number, rules: FlipRules): CellProbe {
  const column = (cell % 32) + 1, row = Math.floor(cell / 32) + 1;
  const win = work.windows.find(w => column - 0.5 >= w.x && column - 0.5 < w.x + w.w && row - 0.5 >= w.y && row - 0.5 < w.y + w.h);
  const exposureSec = work.settings.exposureMs / 1000;
  const flipSec = rules.duration / 1000;
  const flips = candidate.flips.filter(flip => flip.cell === cell).sort((a, b) => a.at - b.at);
  const staticFace = flips.length === 0;
  const entries = flips.filter(flip => flip.to === 1);
  // Stable bright hold after the last entry, to the end of the interval.
  const dwell = entries.length ? exposureSec - (entries[entries.length - 1].at + flipSec) : exposureSec;
  return {
    cell, column, row,
    windowName: win?.name ?? null,
    target: target.value[cell],
    achieved: integrateCell(staticFace ? candidate.startFaces[cell] : 0, flips, rules, exposureSec),
    edge: target.edge[cell],
    outline: work.outline[cell] ?? 0,
    startFace: candidate.startFaces[cell],
    flips: flips.length,
    visits: entries.length,
    minStableDwellMs: Math.max(0, dwell * 1000),
    staticFace,
  };
}
