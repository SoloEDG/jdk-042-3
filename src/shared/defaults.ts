import { CELL_COUNT, COLS, ROWS, type GrayWindow, type ShowDocument } from './types';
import { demoSource } from '../features/gray/lib/image';

function createOpeningWindow(): GrayWindow {
  return { id: 'win-hero', name: '主观察窗 · 山脊', x: 4, y: 2, w: 12, h: 7, minDwell: 60, maxFlips: 84, outlineWeight: 0.75 };
}

export function createDocument(): ShowDocument {
  const bars = Array.from({ length: CELL_COUNT }, (_, i) => {
    const x = i % COLS, y = Math.floor(i / COLS);
    return Number((x + y * 2) % 9 < 3 && y > 1 && y < ROWS - 2);
  });
  return {
    version: 2, title: '黄铜序曲',
    scenes: [
      { id: 'opening', name: '开场 · 斜向涟漪', cells: bars, hold: 1.2 },
      { id: 'signal', name: '信号 · 矩形回声', cells: Array.from({ length: CELL_COUNT }, (_, i) => {
        const x = i % COLS, y = Math.floor(i / COLS);
        return Number(x > 4 && x < 27 && y > 1 && y < 10 && (x < 7 || x > 24 || y < 4 || y > 7));
      }), hold: 1.4 },
      { id: 'close', name: '谢幕 · 全屏脉冲', cells: Array(CELL_COUNT).fill(1), hold: 1.0 },
    ],
    grayWorks: [{
      id: 'gray-hero',
      name: '灰阶 · 山脊天光',
      source: demoSource(),
      windows: [createOpeningWindow()],
      outline: Array(CELL_COUNT).fill(0),
      settings: { exposureMs: 3200, gamma: 1, gain: 1, sharpen: 1 },
      candidates: {},
      confirmed: null,
      hold: 0.8,
    }],
    rules: { order: 'radial', capacity: 18, duration: 180, stagger: 12 },
    sound: { enabled: true, volume: 0.32, tone: 0.55, spread: 0.8 },
  };
}

export function createGrayWork(name = '新灰阶作品'): ShowDocument['grayWorks'][number] {
  return {
    id: `gray-${crypto.randomUUID()}`,
    name,
    source: demoSource(),
    windows: [createOpeningWindow()],
    outline: Array(CELL_COUNT).fill(0),
    settings: { exposureMs: 2400, gamma: 1, gain: 1, sharpen: 1 },
    candidates: {},
    confirmed: null,
    hold: 0.8,
  };
}

export function createWindow(index: number): GrayWindow {
  return {
    id: `win-${crypto.randomUUID()}`,
    name: `观察窗 ${index + 1}`,
    x: Math.min(24, 1 + (index % 3) * 2),
    y: Math.min(9, 1 + (index % 3)),
    w: 8,
    h: 6,
    minDwell: 60,
    maxFlips: 84,
    outlineWeight: 0.75,
  };
}
