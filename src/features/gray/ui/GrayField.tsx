import { useEffect, useRef } from 'react';
import { COLS, ROWS, type CandidateKind, type GrayCandidate, type GrayWindow, type GrayWork } from '../../../shared/types';

export const CELL = 26;
export const PAD = 18;
export const W = PAD * 2 + COLS * CELL;
export const H = PAD * 2 + ROWS * CELL;

interface Props {
  work: GrayWork;
  target: Float32Array | null;
  candidate: GrayCandidate | null;
  compare: CandidateKind | null;
  activeWindow: string | null;
  drawMode: 'window' | 'outline' | 'probe';
  onSelectWindow: (id: string) => void;
  onWindowChange: (win: GrayWindow) => void;
  onOutline: (cell: number, value: number) => void;
  onProbe: (cell: number) => void;
}

function cellAt(x: number, y: number): { col: number; row: number } | null {
  const col = Math.floor((x - PAD) / CELL), row = Math.floor((y - PAD) / CELL);
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return null;
  return { col, row };
}

/** Which window edge or body the pointer is over, at cell granularity. */
function hitWindow(work: GrayWork, col: number, row: number): { id: string; edge: 'move' | 'l' | 'r' | 't' | 'b' } | null {
  for (const win of [...work.windows].reverse()) {
    const insideX = col >= win.x - 0 && col < win.x + win.w;
    const insideY = row >= win.y - 0 && row < win.y + win.h;
    if (col === win.x - 1 && row >= win.y - 1 && row <= win.y + win.h) return { id: win.id, edge: 'l' };
    if (col === win.x + win.w && row >= win.y - 1 && row <= win.y + win.h) return { id: win.id, edge: 'r' };
    if (row === win.y - 1 && col >= win.x - 1 && col <= win.x + win.w) return { id: win.id, edge: 't' };
    if (row === win.y + win.h && col >= win.x - 1 && col <= win.x + win.w) return { id: win.id, edge: 'b' };
    if (insideX && insideY) return { id: win.id, edge: 'move' };
  }
  return null;
}

export function GrayField(p: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<null | { id: string; mode: 'move' | 'l' | 'r' | 't' | 'b' | 'new' | 'outline'; startCol: number; startRow: number; origin?: GrayWindow; value?: number }>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== W * dpr) canvas.width = W * dpr;
    if (canvas.height !== H * dpr) canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d171b'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#172830'; ctx.fillRect(PAD, PAD, COLS * CELL, ROWS * CELL);
    // Target gray map, only meaningful inside windows.
    const inAnyWindow = new Uint8Array(COLS * ROWS);
    for (const win of p.work.windows) {
      for (let y = win.y; y < win.y + win.h; y++) for (let x = win.x; x < win.x + win.w; x++) {
        if (x >= 0 && x < COLS && y >= 0 && y < ROWS) inAnyWindow[y * COLS + x] = 1;
      }
    }
    for (let row = 0; row < ROWS; row++) for (let col = 0; col < COLS; col++) {
      const cell = row * COLS + col;
      const x = PAD + col * CELL, y = PAD + row * CELL;
      const value = inAnyWindow[cell] && p.target ? p.target[cell] : 0;
      const v = Math.round(value * 255);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
      const outline = p.work.outline[cell] ?? 0;
      if (outline > 0.01) {
        ctx.strokeStyle = `rgba(226,178,72,${0.25 + outline * 0.75})`;
        ctx.lineWidth = outline > 0.45 ? 2 : 1;
        ctx.strokeRect(x + 2.5, y + 2.5, CELL - 5, CELL - 5);
      }
      if (!inAnyWindow[cell]) {
        ctx.strokeStyle = '#1d333c'; ctx.lineWidth = 1;
        ctx.strokeRect(x + 1.5, y + 1.5, CELL - 3, CELL - 3);
      }
    }
    // Grid.
    ctx.strokeStyle = 'rgba(180,200,205,0.12)'; ctx.lineWidth = 1;
    for (let col = 0; col <= COLS; col++) {
      ctx.beginPath(); ctx.moveTo(PAD + col * CELL + 0.5, PAD); ctx.lineTo(PAD + col * CELL + 0.5, PAD + ROWS * CELL); ctx.stroke();
    }
    for (let row = 0; row <= ROWS; row++) {
      ctx.beginPath(); ctx.moveTo(PAD, PAD + row * CELL + 0.5); ctx.lineTo(PAD + COLS * CELL, PAD + row * CELL + 0.5); ctx.stroke();
    }
    // Windows: active one solid, others dashed.
    p.work.windows.forEach(win => {
      const active = win.id === p.activeWindow;
      const x = PAD + win.x * CELL, y = PAD + win.y * CELL;
      ctx.strokeStyle = active ? '#e8c25a' : 'rgba(226,194,90,0.55)';
      ctx.lineWidth = active ? 2.5 : 1.5;
      ctx.setLineDash(active ? [] : [5, 4]);
      ctx.strokeRect(x + 1, y + 1, win.w * CELL - 2, win.h * CELL - 2);
      ctx.setLineDash([]);
      ctx.fillStyle = active ? '#f0d27a' : 'rgba(240,210,122,0.75)';
      ctx.font = '600 10px "Noto Sans SC","IBM Plex Mono",monospace';
      ctx.fillText(win.name.slice(0, 22), x + 4, y - 4);
    });
    // Window resize handles.
    const active = p.work.windows.find(win => win.id === p.activeWindow);
    if (active) {
      const x = PAD + active.x * CELL, y = PAD + active.y * CELL, w = active.w * CELL, h = active.h * CELL;
      ctx.fillStyle = '#e8c25a';
      for (const [hx, hy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) ctx.fillRect(hx - 3, hy - 3, 6, 6);
    }
    // Candidate contrast overlay: ring marks discs whose exposure differs most from target.
    if (p.candidate && p.target) {
      for (const win of p.work.windows) {
        for (let row = win.y; row < win.y + win.h; row++) for (let col = win.x; col < win.x + win.w; col++) {
          const cell = row * COLS + col;
          const hasFlips = p.candidate.flips.some(flip => flip.cell === cell);
          if (!hasFlips) {
            ctx.strokeStyle = 'rgba(94,166,190,0.9)'; ctx.lineWidth = 1.5; ctx.setLineDash([2, 2]);
            ctx.strokeRect(PAD + col * CELL + 6.5, PAD + row * CELL + 6.5, CELL - 13, CELL - 13);
            ctx.setLineDash([]);
          }
        }
      }
    }
    ctx.fillStyle = 'rgba(168,188,193,0.8)'; ctx.font = '9px "Noto Sans SC","IBM Plex Mono",monospace';
    ctx.fillText('32 × 12 / EXPOSURE MAP', PAD, H - 5);
  }, [p.work, p.target, p.candidate, p.activeWindow]);

  function loc(event: React.PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (W / rect.width),
      y: (event.clientY - rect.top) * (H / rect.height),
    };
  }

  return <canvas ref={ref} className="gray-field" style={{ aspectRatio: `${W} / ${H}` }} aria-label="灰阶曝光工作区：拖动观察窗、圈定轮廓或点选圆片"
    onPointerDown={event => {
      const { x, y } = loc(event);
      const at = cellAt(x, y);
      if (!at) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      if (p.drawMode === 'outline') {
        const value = p.work.outline[at.row * COLS + at.col] > 0.4 ? 0 : 0.65;
        drag.current = { id: '', mode: 'outline', startCol: at.col, startRow: at.row, value };
        p.onOutline(at.row * COLS + at.col, value);
        return;
      }
      if (p.drawMode === 'probe') { p.onProbe(at.row * COLS + at.col); return; }
      const hit = hitWindow(p.work, at.col, at.row);
      if (hit && hit.edge !== 'move') {
        const origin = p.work.windows.find(win => win.id === hit.id)!;
        drag.current = { id: hit.id, mode: hit.edge, startCol: at.col, startRow: at.row, origin };
        p.onSelectWindow(hit.id);
      } else if (hit) {
        const origin = p.work.windows.find(win => win.id === hit.id)!;
        drag.current = { id: hit.id, mode: 'move', startCol: at.col, startRow: at.row, origin };
        p.onSelectWindow(hit.id);
      } else {
        drag.current = { id: '', mode: 'new', startCol: at.col, startRow: at.row };
      }
    }}
    onPointerMove={event => {
      const state = drag.current;
      if (!state) return;
      const { x, y } = loc(event);
      const at = cellAt(x, y);
      if (!at) return;
      if (state.mode === 'outline') {
        p.onOutline(at.row * COLS + at.col, state.value ?? 0.65);
        return;
      }
      if (!state.origin) return;
      const dx = at.col - state.startCol, dy = at.row - state.startRow;
      const o = state.origin;
      if (state.mode === 'move') {
        p.onWindowChange({ ...o, x: Math.max(0, Math.min(COLS - o.w, o.x + dx)), y: Math.max(0, Math.min(ROWS - o.h, o.y + dy)) });
      } else if (state.mode === 'l') {
        const x0 = Math.max(0, Math.min(o.x + o.w - 1, o.x + dx));
        p.onWindowChange({ ...o, x: x0, w: o.x + o.w - x0 });
      } else if (state.mode === 'r') {
        p.onWindowChange({ ...o, w: Math.max(1, Math.min(COLS - o.x, o.w + dx)) });
      } else if (state.mode === 't') {
        const y0 = Math.max(0, Math.min(o.y + o.h - 1, o.y + dy));
        p.onWindowChange({ ...o, y: y0, h: o.y + o.h - y0 });
      } else if (state.mode === 'b') {
        p.onWindowChange({ ...o, h: Math.max(1, Math.min(ROWS - o.y, o.h + dy)) });
      }
    }}
    onPointerUp={() => { drag.current = null; }}
    onPointerCancel={() => { drag.current = null; }}
    onLostPointerCapture={() => { drag.current = null; }}
  />;
}
