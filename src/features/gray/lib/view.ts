import { type GrayWindow } from '../../../shared/types';

export function exposureToHex(value: number): string {
  const v = Math.round(Math.max(0, Math.min(1, value)) * 255);
  return `rgb(${v},${v},${v})`;
}

/**
 * Side-by-side accumulation panel for one window: target on the left, the
 * exposure recomputed from the schedule on the right.  Static-face cells are
 * ringed so spatial dithering is never mistaken for temporal grey.
 */
export function drawWindowInspector(
  canvas: HTMLCanvasElement,
  inspection: { win: GrayWindow; target: Float32Array; achieved: Float32Array; error: Float32Array; staticMask: Uint8Array },
  zoom: number,
) {
  const cellSize = Math.max(8, Math.round(zoom));
  const gap = 8;
  const width = inspection.win.w * cellSize * 2 + gap;
  const height = inspection.win.h * cellSize;
  prepare(canvas, width, height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0c1519'; ctx.fillRect(0, 0, width, height);
  for (let row = 0; row < inspection.win.h; row++) for (let col = 0; col < inspection.win.w; col++) {
    const index = row * inspection.win.w + col;
    const x = col * cellSize, y = row * cellSize;
    ctx.fillStyle = exposureToHex(inspection.target[index]);
    ctx.fillRect(x, y, cellSize - 1, cellSize - 1);
    ctx.fillStyle = exposureToHex(inspection.achieved[index]);
    ctx.fillRect(width / 2 + gap / 2 + x, y, cellSize - 1, cellSize - 1);
    if (inspection.staticMask[index]) {
      ctx.strokeStyle = 'rgba(96,168,192,0.95)'; ctx.lineWidth = 1;
      ctx.strokeRect(width / 2 + gap / 2 + x + 1.5, y + 1.5, cellSize - 4, cellSize - 4);
    }
    const err = Math.abs(inspection.error[index]);
    if (err > 0.06) {
      ctx.fillStyle = inspection.error[index] > 0 ? 'rgba(232,194,90,0.85)' : 'rgba(94,146,178,0.85)';
      ctx.fillRect(width / 2 + gap / 2 + x, y + cellSize - 3, cellSize - 1, 2);
    }
  }
  ctx.strokeStyle = 'rgba(232,194,90,0.4)'; ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, width - 1, height - 1);
}

/** Compact error heat strip: yellow is too bright, blue is too dark. */
export function drawErrorStrip(canvas: HTMLCanvasElement, inspection: { win: GrayWindow; error: Float32Array }) {
  const width = Math.max(72, inspection.win.w * 7);
  const height = Math.max(22, inspection.win.h * 7);
  prepare(canvas, width, height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#101a1e'; ctx.fillRect(0, 0, width, height);
  for (let row = 0; row < inspection.win.h; row++) for (let col = 0; col < inspection.win.w; col++) {
    const err = inspection.error[row * inspection.win.w + col];
    const magnitude = Math.min(1, Math.abs(err) * 2.4);
    ctx.fillStyle = err >= 0 ? `rgba(232,194,90,${magnitude})` : `rgba(94,146,178,${magnitude})`;
    ctx.fillRect(col * width / inspection.win.w, row * height / inspection.win.h, width / inspection.win.w, height / inspection.win.h);
  }
}

/** Board-space overlay showing the working window and the probe crosshair. */
export function drawAccumulationPanel(
  canvas: HTMLCanvasElement,
  options: { width: number; height: number; exposure: Float32Array | null; windows: GrayWindow[]; activeWindow: string | null; probeCell: number | null },
) {
  const { width, height } = options;
  prepare(canvas, width, height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0b1418'; ctx.fillRect(0, 0, width, height);
  const cellW = width / 32, cellH = height / 12;
  if (options.exposure) {
    for (let i = 0; i < options.exposure.length; i++) {
      const x = (i % 32) * cellW, y = Math.floor(i / 32) * cellH;
      ctx.fillStyle = exposureToHex(options.exposure[i]);
      ctx.fillRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);
    }
  }
  for (const win of options.windows) {
    ctx.strokeStyle = win.id === options.activeWindow ? '#e8c25a' : 'rgba(232,194,90,0.45)';
    ctx.lineWidth = win.id === options.activeWindow ? 2 : 1;
    ctx.strokeRect(win.x * cellW + 1, win.y * cellH + 1, win.w * cellW - 2, win.h * cellH - 2);
  }
  if (options.probeCell !== null && options.probeCell >= 0) {
    const x = (options.probeCell % 32) * cellW + cellW / 2;
    const y = Math.floor(options.probeCell / 32) * cellH + cellH / 2;
    ctx.strokeStyle = '#f2d27a'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x - cellW * 0.9, y); ctx.lineTo(x + cellW * 0.9, y);
    ctx.moveTo(x, y - cellH * 1.2); ctx.lineTo(x, y + cellH * 1.2); ctx.stroke();
  }
}

function prepare(canvas: HTMLCanvasElement, width: number, height: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
}
