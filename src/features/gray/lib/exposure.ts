import type { FlipRules, GrayWindow } from '../../../shared/types';

/**
 * Exposure model shared by the solver, the preview and the recording.
 *
 * A disc's bright (brass) face only reflects while it is turned towards the
 * lens.  Its visible area is the projected area of the disc — the board draws
 * the face with a vertical scale of |cos(π·angle)|.  So the light a disc adds
 * over time is the integral of that projected area, and a disc passing through
 * side-on contributes a fading sliver rather than being counted as fully on or
 * fully off.  Nothing is ever tinted; grey is entirely time and area.
 */
export function easing(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return p * p * (3 - 2 * p);
}

/** Projected area of a bright face at a given flip progress, 0–1. */
export function coverage(angle: number, face: number): number {
  return face ? Math.abs(Math.cos(Math.PI * Math.min(1, Math.max(0, angle)))) : 0;
}

export interface ScheduledFlip { cell: number; at: number; to: number }

const INTEGRATION_STEPS = 12;

/**
 * Bright light accumulated by one disc up to time `t`, in exposure-seconds.
 *
 * This single function is used by the solver, the preview overlay, the
 * inspector's accumulation map and the recorder.  A recorded frame is therefore
 * reproducible from the plan, and the final bright/dark face is never a
 * substitute for it.
 */
export function lightIntegral(startFace: number, flips: ScheduledFlip[], rules: { duration: number }, t: number): number {
  if (t <= 0) return 0;
  const flipSec = rules.duration / 1000;
  let light = 0, cursor = 0, face = startFace ? 1 : 0;
  const ordered = [...flips].sort((a, b) => a.at - b.at);
  for (const flip of ordered) {
    const at = Math.max(cursor, flip.at);
    if (at >= t) break;
    if (at > cursor) light += face * (Math.min(at, t) - cursor);
    const end = Math.min(at + flipSec, t);
    if (end > at) {
      let sum = 0;
      for (let i = 0; i < INTEGRATION_STEPS; i++) {
        const sample = at + (i + 0.5) / INTEGRATION_STEPS * (end - at);
        const progress = (sample - at) / flipSec;
        sum += coverage(easing(progress), progress < 0.5 ? face : flip.to);
      }
      light += sum / INTEGRATION_STEPS * (end - at);
    }
    face = flip.to;
    cursor = Math.max(cursor, at + flipSec);
    if (cursor >= t) break;
  }
  if (cursor < t) light += face * (t - cursor);
  return Math.max(0, light);
}

/** Averaged exposure of one disc over the whole interval, 0–1. */
export function integrateCell(startFace: number, flips: ScheduledFlip[], rules: { duration: number }, exposureSec: number): number {
  if (exposureSec <= 0) return 0;
  return Math.min(1, Math.max(0, lightIntegral(startFace, flips, rules, exposureSec) / exposureSec));
}

/**
 * Light that a single fly-through adds while the disc is bright, as a fraction
 * of the flip duration.  Half the flip is spent dark (leaving the dark face),
 * half bright (arriving at the bright face), and the bright half's projected
 * area fades in from side-on.
 */
const FLASH_STEPS = 96;
export const FLASH_UNIT = (() => {
  let sum = 0;
  for (let i = 0; i < FLASH_STEPS; i++) {
    const p = (i + 0.5) / FLASH_STEPS / 2;
    sum += Math.abs(Math.cos(Math.PI * easing(p)));
  }
  return sum / FLASH_STEPS / 2;
})();

export function flashSeconds(rules: FlipRules): number {
  return (rules.duration / 1000) * FLASH_UNIT;
}

/** Number of launches the exposure can afford: drivers × flips per driver. */
export function launchBudget(exposureSec: number, rules: FlipRules): number {
  const flipSec = rules.duration / 1000;
  if (exposureSec < flipSec) return 0;
  return Math.max(1, Math.floor(exposureSec * rules.capacity / Math.max(flipSec, 1e-6)));
}

export interface DesiredFlip { cell: number; at: number; to: number }

export interface ScheduleResult {
  flips: ScheduledFlip[];
  peak: number;
  /** Launches that could not be placed before the exposure ended. */
  overflow: number;
}

/**
 * Place launches against the real driver constraint.
 *
 * At most `capacity` discs may be in motion at once, and a launch occupies one
 * driver for exactly `flipSec`.  A disc *waiting* on a face holds no driver, so
 * a long dwell costs no driver time — which is why grey is produced by a single
 * late flip rather than by holding a driver open.
 *
 * Desired launches are placed in time order on the driver that becomes free
 * soonest.  A disc's own flips stay in order and at least `flipSec` apart.  A
 * launch is delayed only when every driver is busy; anything pushed past the
 * end of the interval is reported as overflow, never silently moved earlier.
 */
export function scheduleLaunches(desired: DesiredFlip[], capacity: number, flipSec: number, exposureSec: number): ScheduleResult {
  const ordered = [...desired].sort((a, b) => a.at - b.at || a.cell - b.cell || a.to - b.to);
  const pools = new Array<number>(Math.max(1, capacity)).fill(0);
  const lastByCell = new Map<number, number>();
  const flips: ScheduledFlip[] = [];
  let overflow = 0;
  for (const flip of ordered) {
    let at = Math.max(0, flip.at, (lastByCell.get(flip.cell) ?? -Infinity) + flipSec);
    let driver = 0;
    for (let i = 1; i < pools.length; i++) if (pools[i] < pools[driver] - 1e-12) driver = i;
    at = Math.max(at, pools[driver]);
    pools[driver] = at + flipSec;
    lastByCell.set(flip.cell, at);
    if (at + flipSec > exposureSec + 1e-9) { overflow++; continue; }
    flips.push({ cell: flip.cell, at, to: flip.to });
  }
  flips.sort((a, b) => a.at - b.at || a.cell - b.cell);
  return { flips, peak: peakOfFlips(flips, { capacity, duration: flipSec * 1000, stagger: 0, order: 'rows' }), overflow };
}

export function peakOfFlips(flips: ScheduledFlip[], rules: FlipRules): number {
  const flipSec = rules.duration / 1000;
  const points = flips.flatMap(flip => [{ t: flip.at, d: 1 }, { t: flip.at + flipSec, d: -1 }])
    .sort((a, b) => a.t - b.t || a.d - b.d);
  let active = 0, peak = 0;
  for (const point of points) {
    active += point.d;
    peak = Math.max(peak, active);
  }
  return peak;
}

/** Assign every cell to at most one window, so overlapping windows never double-drive a disc. */
export function assignWindows(windows: GrayWindow[]): { owner: Int16Array; owned: number[][] } {
  const owner = new Int16Array(32 * 12).fill(-1);
  const owned: number[][] = windows.map(() => []);
  windows.forEach((win, index) => {
    for (const cell of windowCells(win)) {
      if (owner[cell] === -1) { owner[cell] = index; owned[index].push(cell); }
    }
  });
  return { owner, owned };
}

export function cellCenter(cell: number): { x: number; y: number } {
  return { x: (cell % 32) + 0.5, y: Math.floor(cell / 32) + 0.5 };
}

export function windowCells(win: GrayWindow): number[] {
  const cells: number[] = [];
  for (let y = Math.max(0, win.y); y < Math.min(win.y + win.h, 12); y++) {
    for (let x = Math.max(0, win.x); x < Math.min(win.x + win.w, 32); x++) cells.push(y * 32 + x);
  }
  return cells;
}
