import { useEffect, useMemo, useRef } from 'react';
import {
  CELL_COUNT, type CandidateKind, type FlipRules, type GrayCandidate, type GrayWindow, type GrayWork,
} from '../../../shared/types';
import { assignWindows, windowCells } from '../lib/exposure';
import { inspectWindows } from '../lib/analysis';
import { integrateCell } from '../lib/exposure';
import { drawErrorStrip, drawWindowInspector, exposureToHex } from '../lib/view';
import { ditherThreshold } from '../model/solve';

interface Props {
  work: GrayWork;
  target: Float32Array | null;
  candidate: GrayCandidate | null;
  rules: FlipRules;
  activeWindow: string;
  onSelectWindow: (id: string) => void;
  probeCell: number | null;
}

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function WindowMap({ inspection, candidate, work }: {
  inspection: ReturnType<typeof inspectWindows>[number];
  candidate: GrayCandidate;
  work: GrayWork;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawWindowInspector(ref.current, inspection, Math.min(26, Math.max(12, Math.floor(520 / Math.max(inspection.win.w, 1)))));
  }, [inspection]);
  const cells = windowCells(inspection.win);
  const worst = useMemo(() => {
    let index = 0, value = -1;
    for (let i = 0; i < inspection.error.length; i++) {
      if (Math.abs(inspection.error[i]) > value) { value = Math.abs(inspection.error[i]); index = i; }
    }
    return { index, value };
  }, [inspection]);
  const stats = candidate.summary.windows.find(stat => stat.windowId === inspection.win.id);
  return <div className="gray-window-inspector">
    <div className="gray-window-head"><b>{inspection.win.name}</b><span>{inspection.win.w}×{inspection.win.h} · {cells.length} 枚</span></div>
    <div className="gray-pair"><figure><canvas ref={ref}/><figcaption>累积图 · 左＝目标　右＝曝光</figcaption></figure></div>
    <div className="gray-metrics">
      <span>局部灰度误差 <b className="mono">{pct(inspection.mae)}</b></span>
      <span>轮廓误差 <b className="mono">{pct(inspection.contourMae)}</b></span>
      <span>静态面 <b className="mono">{inspection.staticCells}</b></span>
      <span>时间驱动 <b className="mono">{inspection.timedCells}</b></span>
    </div>
    {stats && <p className="gray-note">{stats.dwellViolations > 0
      ? `${stats.dwellViolations} 枚圆片的最短驻留低于 ${inspection.win.minDwell} ms。`
      : `全部时间驱动圆片满足 ${inspection.win.minDwell} ms 最低驻留。`}{stats.dropped > 0 ? ` ${stats.dropped} 次请求因全屏并发上限被放弃。` : ''}</p>}
    <p className="gray-note">最大误差在 {String.fromCharCode(65 + (worst.index % inspection.win.w))}{Math.floor(worst.index / inspection.win.w) + 1}（{pct(worst.value)}）{work.outline[windowCells(inspection.win)[worst.index] ?? 0] > 0.3 ? '，已标为轮廓优先' : ''}。</p>
  </div>;
}

function MotionStrip({ work, candidate, rules, cell, target }: {
  work: GrayWork; candidate: GrayCandidate; rules: FlipRules; cell: number; target: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const exposureSec = work.settings.exposureMs / 1000;
  const flatten = useMemo(() => candidate.flips.filter(flip => flip.cell === cell), [candidate, cell]);
  const achieved = useMemo(() => integrateCell(0, flatten, rules, exposureSec), [flatten, rules, exposureSec]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const width = 420, height = 58;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * dpr; canvas.height = height * dpr;
    canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d171b'; ctx.fillRect(0, 0, width, height);
    // Sample the same projected-area coverage the recorder integrates.
    const samples = 180;
    for (let i = 0; i < samples; i++) {
      const t = (i / (samples - 1)) * exposureSec;
      ctx.fillStyle = `rgba(232,194,90,${0.06 + coverageAt(flatten, work, candidate, cell, rules, t) * 0.9})`;
      ctx.fillRect(i / samples * width, 12, width / samples + 1, 22);
    }
    ctx.fillStyle = '#7fb2c4';
    for (const flip of flatten) ctx.fillRect(flip.at / exposureSec * width - 1, 36, 2, 8);
    ctx.fillStyle = '#8ba3aa'; ctx.font = '9px "Noto Sans SC","IBM Plex Mono",monospace';
    ctx.fillText('0 ms', 0, 55);
    ctx.textAlign = 'right'; ctx.fillText(`${Math.round(exposureSec * 1000)} ms`, width, 55);
  }, [flatten, work, candidate, cell, rules, exposureSec]);
  return <div className="gray-real-motion">
    <div className="gray-window-head"><b>真实动作 · 第 {Math.floor(cell / 32) + 1} 行第 {cell % 32 + 1} 列</b>
      <span>{flatten.length} 次翻转 · {flatten.length ? '时间驱动' : '静态面'}</span></div>
    <canvas ref={ref}/>
    <div className="gray-metrics">
      <span>目标 <b className="mono">{pct(target)}</b></span>
      <span>曝光 <b className="mono">{pct(achieved)}</b></span>
      <span>起始面 <b className="mono">{candidate.startFaces[cell] ? '亮' : '暗'}</b></span>
    </div>
  </div>;
}

/** Projected bright area of one disc at time t — same expression as the recorder. */
export function coverageAt(
  flips: { at: number; to: number }[], work: GrayWork, candidate: GrayCandidate, cell: number, rules: FlipRules, t: number,
): number {
  const flipSec = rules.duration / 1000;
  const exposureSec = work.settings.exposureMs / 1000;
  if (t >= exposureSec) t = exposureSec;
  let face = flips.length ? 0 : candidate.startFaces[cell];
  for (const flip of flips) {
    if (t >= flip.at && t < flip.at + flipSec) {
      const p = (t - flip.at) / flipSec;
      const angle = p * p * (3 - 2 * p);
      const from = p < 0.5 ? (flip.to ? 0 : 1) : flip.to;
      return from ? Math.abs(Math.cos(Math.PI * angle)) : 0;
    }
    if (flip.at <= t) face = flip.to;
  }
  return face;
}

export function GrayInspector(p: Props) {
  const candidate = p.candidate;
  if (!candidate || !p.target) {
    return <div className="gray-inspector empty"><p className="hint">求解后会在这里显示每个观察窗的累积图、局部灰度误差和圆片真实动作。</p></div>;
  }
  const inspections = inspectWindows(p.work, p.target, candidate, p.rules);
  const active = inspections.find(item => item.win.id === p.activeWindow) ?? inspections[0];
  const probe = p.probeCell !== null ? inspectProbe(p.work, p.target, candidate, p.rules, p.probeCell) : null;
  return <div className="gray-inspector">
    <div className="gray-inspector-title"><h3>观察窗检查</h3><span>{p.work.windows.length} 个观察窗 / {candidate.kind === 'outline' ? '保轮廓' : '保亮度'}</span></div>
    <div className="gray-tabs">{p.work.windows.map(win => <button key={win.id} className={win.id === active.win.id ? 'on' : ''} onClick={() => p.onSelectWindow(win.id)}>{win.name}<small className="mono">{pct(candidate.summary.windows.find(s => s.windowId === win.id)?.mae ?? 0)}</small></button>)}</div>
    <WindowMap inspection={active} candidate={candidate} work={p.work}/>
    <div className="gray-error-strip"><canvas ref={node => { if (node) drawErrorStrip(node, active); }}/><span>误差热力：黄＝偏亮　蓝＝偏暗</span></div>
    {probe && <MotionStrip work={p.work} candidate={candidate} rules={p.rules} cell={probe.cell} target={probe.target}/>}
    {!probe && <p className="hint">在左侧工作区用「点选」工具选择一枚圆片，查看它的真实翻转轨迹。</p>}
  </div>;
}

export interface ProbeInfo {
  cell: number;
  column: number;
  row: number;
  windowName: string | null;
  target: number;
  achieved: number;
  flips: number;
  visits: number;
  minStableDwellMs: number;
  staticFace: boolean;
  startFace: number;
}

/** Local probe recomputed from the published flips, matching the recording. */
export function inspectProbe(work: GrayWork, target: Float32Array, candidate: GrayCandidate, rules: FlipRules, cell: number): ProbeInfo | null {
  if (cell < 0 || cell >= CELL_COUNT) return null;
  const column = (cell % 32) + 1, row = Math.floor(cell / 32) + 1;
  const win = work.windows.find(w => column - 0.5 >= w.x && column - 0.5 < w.x + w.w && row - 0.5 >= w.y && row - 0.5 < w.y + w.h);
  const exposureSec = work.settings.exposureMs / 1000;
  const flipSec = rules.duration / 1000;
  const flips = candidate.flips.filter(flip => flip.cell === cell).sort((a, b) => a.at - b.at);
  const staticFace = flips.length === 0;
  const entries = flips.filter(flip => flip.to === 1), exits = flips.filter(flip => flip.to === 0);
  let shortest = exposureSec;
  entries.forEach((_entry, index) => {
    const exit = exits[index];
    if (exit) shortest = Math.min(shortest, (entries[index + 1]?.at ?? exposureSec) - (exit.at + flipSec));
  });
  const achieved = integrateCell(staticFace ? candidate.startFaces[cell] : 0, flips, rules, exposureSec);
  return {
    cell, column, row,
    windowName: win?.name ?? null,
    target: target[cell],
    achieved,
    flips: flips.length,
    visits: entries.length,
    minStableDwellMs: staticFace ? exposureSec * 1000 : Math.max(0, shortest * 1000),
    staticFace,
    startFace: candidate.startFaces[cell],
  };
}

export { assignWindows, windowCells, ditherThreshold, exposureToHex };
export type { CandidateKind, GrayWindow };
