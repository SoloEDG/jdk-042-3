import { CELL_COUNT, type GrayWindow, type GrayWork } from '../../../shared/types';
import { COLS, ROWS } from '../../../shared/types';
import { launchBudget, windowCells } from '../lib/exposure';

/** Rounded, clamped window fields.  Geometry is snapped to whole cells. */
export function clampWindowFields(win: GrayWindow): GrayWindow {
  const w = Math.max(1, Math.min(COLS, Math.round(win.w)));
  const h = Math.max(1, Math.min(ROWS, Math.round(win.h)));
  const x = Math.max(0, Math.min(COLS - w, Math.round(win.x)));
  const y = Math.max(0, Math.min(ROWS - h, Math.round(win.y)));
  return {
    ...win,
    x, y, w, h,
    minDwell: Math.max(20, Math.min(4000, Math.round(win.minDwell))),
    maxFlips: Math.max(0, Math.min(400, Math.round(win.maxFlips))),
    outlineWeight: Math.max(0, Math.min(1, win.outlineWeight)),
  };
}

export function blankOutline(): number[] {
  return Array(CELL_COUNT).fill(0) as number[];
}

/**
 * Reject settings that are physically impossible, not merely ambitious.
 *
 * A short driver budget is *not* an error: the solver degrades gracefully to
 * static faces and spatial dithering and reports how much it had to.  What is
 * rejected here is a configuration where no disc can ever form a stable bright
 * face — an exposure shorter than one flip, or a dwell that leaves no room for
 * the flip that precedes it.
 */
export function exposureIssue(work: GrayWork, rules: { duration: number; capacity: number; stagger: number }): string | null {
  const exposureMs = work.settings.exposureMs;
  const flipMs = rules.duration;
  if (exposureMs < flipMs + 20) return `曝光窗口 ${exposureMs} ms 不足以容纳一次翻转（${flipMs} ms）。`;
  if (launchBudget(exposureMs / 1000, { ...rules, order: 'rows' }) < 1) return '驱动上限与曝光窗口组合下没有可用的翻转槽位。';
  for (const win of work.windows) {
    if (win.minDwell + flipMs > exposureMs) {
      return `观察窗「${win.name}」的最低驻留 ${win.minDwell} ms 加翻转时间超过 ${exposureMs} ms 曝光窗口。`;
    }
  }
  return null;
}

/** Non-blocking note when the driver budget cannot give every cell a timed visit. */
export function budgetNote(work: GrayWork, rules: { duration: number; capacity: number; stagger: number }): string | null {
  const exposureMs = work.settings.exposureMs;
  const budget = Math.floor(launchBudget(exposureMs / 1000, { ...rules, order: 'rows' }));
  const cells = new Set(work.windows.flatMap(win => windowCells(win))).size;
  if (cells <= budget) return null;
  return `曝光窗口与并发上限合计约 ${budget} 次翻转，观察窗有 ${cells} 枚圆片需要时间驱动；超出部分会退回静态面/空间抖动。延长曝光或提高并发可改善。`;
}
