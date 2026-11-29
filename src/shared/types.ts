export const COLS = 32;
export const ROWS = 12;
export const CELL_COUNT = COLS * ROWS;
export type Order = 'rows' | 'columns' | 'radial' | 'scatter';
export interface Scene { id: string; name: string; cells: number[]; hold: number }
export interface FlipRules { order: Order; capacity: number; duration: number; stagger: number }
export interface SoundSettings { enabled: boolean; volume: number; tone: number; spread: number }

/** A fixed observation window on the flip-dot field, measured in whole cells. */
export interface GrayWindow {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Minimum stable bright-face hold inside the exposure, in milliseconds. */
  minDwell: number;
  /** Flip budget for the whole window: total launches this window may spend in the exposure. */
  maxFlips: number;
  /** 0–1; how strongly contour cells in this window are protected. */
  outlineWeight: number;
}

export interface GraySource {
  name: string;
  width: number;
  height: number;
  /** The original still, kept inside the show file so it can be re-solved. */
  dataUrl: string;
}

export type CandidateKind = 'outline' | 'brightness';

/** One disc flip timed relative to the start of the exposure interval. */
export interface GrayFlip { cell: number; at: number; to: number }

export interface GrayWindowStats {
  windowId: string;
  /** Mean absolute local gray error, 0–1. */
  mae: number;
  /** Root-mean-square local gray error, 0–1. */
  rmse: number;
  /** Signed mean error (achieved − target), 0–1. */
  bias: number;
  /** MAE restricted to contour-priority cells, 0–1. */
  outlineMae: number;
  /** Fraction of active discs carried by a static face (spatial dithering). */
  spatial: number;
  /** Fraction of timed discs whose stable hold meets the window minimum. */
  dwellOk: number;
  /** Timed discs whose stable hold misses the window minimum. */
  dwellViolations: number;
  /** Active discs that got no timed exposure. */
  staticCells: number;
  /** Active discs driven by a timed bright plateau. */
  timedCells: number;
  /** Discs whose requested visit was dropped by the shared driver budget. */
  dropped: number;
  cells: number;
}

export interface GraySummary {
  windows: GrayWindowStats[];
  mae: number;
  outlineMae: number;
  flips: number;
  peak: number;
  /** Launch slots the exposure can afford under the driver limits. */
  budget: number;
  spatial: number;
  dropped: number;
}

export interface GrayCandidate {
  kind: CandidateKind;
  /** Timed exposure flips, relative to the exposure start. */
  flips: GrayFlip[];
  /** Disc faces at the start of the exposure (0 dark, 1 bright). */
  startFaces: number[];
  summary: GraySummary;
  /** Hash of every input this candidate was solved from. */
  signature: string;
}

export interface GraySettings {
  /** Length of the exposure interval in milliseconds. */
  exposureMs: number;
  gamma: number;
  gain: number;
  /** Contour sharpening used when deriving the image gradient. */
  sharpen: number;
}

export interface GrayWork {
  id: string;
  name: string;
  source: GraySource;
  windows: GrayWindow[];
  /** Contour-priority mask drawn by the user, one 0–1 value per cell. */
  outline: number[];
  settings: GraySettings;
  candidates: Partial<Record<CandidateKind, GrayCandidate>>;
  confirmed: CandidateKind | null;
  /** Rest after the exposure before the next cue, in seconds. */
  hold: number;
}

export interface ShowDocument {
  version: 2;
  title: string;
  scenes: Scene[];
  grayWorks: GrayWork[];
  rules: FlipRules;
  sound: SoundSettings;
}

export interface FlipEvent { cell: number; from: number; to: number; start: number; end: number; sceneId: string }
export interface CueSpan {
  id: string;
  kind: 'scene' | 'gray';
  title: string;
  start: number;
  /** Moment preparation ends and the cue's timed content begins. */
  settled: number;
  end: number;
  flips: number;
}
export interface GrayCuePlan {
  workId: string;
  title: string;
  candidate: CandidateKind;
  cueStart: number;
  prepEnd: number;
  exposureStart: number;
  exposureEnd: number;
  end: number;
  flips: number;
  summary: GraySummary;
  /** The timed flips, relative to the exposure start, carried so preview and recording can recompute the accumulation. */
  exposureFlips: GrayFlip[];
  /** The disc faces the exposure starts from. */
  startFaces: number[];
  exposureMs: number;
  /** Window geometry used by this exposure, so a recording can redraw the same frames. */
  windows: { id: string; name: string; x: number; y: number; w: number; h: number }[];
  /** Single-flip duration used by this plan, in milliseconds. */
  flipMs: number;
  /** Export-ready accumulation per cell, 0–1 (0 outside the windows). */
  accumulation: number[];
  /** Cells belonging to this exposure's windows. */
  exposureCells: number[];
}
export interface GrayIssue { workId: string; title: string; reason: string }
export interface PerformancePlan {
  events: FlipEvent[];
  cues: CueSpan[];
  duration: number;
  peak: number;
  gray: GrayCuePlan[];
  grayIssues: GrayIssue[];
}
export interface DiscState {
  face: number;
  angle: number;
  moving: boolean;
  /** Exposure accumulated so far during a gray cue, 0–1; null outside an exposure. */
  light: number | null;
}
