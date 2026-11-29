import { useMemo, useRef } from 'react';
import type { CandidateKind, FlipRules, GrayWindow, GrayWork } from '../../../shared/types';
import { exposureIssue, budgetNote, clampWindowFields } from '../model/work';
import { windowCells } from '../lib/exposure';
import { ditherThreshold } from '../model/solve';

interface Props {
  works: GrayWork[];
  selectedId: string;
  rules: FlipRules;
  locked: boolean;
  target: Float32Array | null;
  aspect: number;
  solving: boolean;
  solveError: string;
  draftDirty: boolean;
  onChange: (work: GrayWork) => void;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  onImportImage: (file: File) => void;
  onSolve: () => void;
  onConfirm: (kind: CandidateKind) => void;
  onCancel: () => void;
  onClearOutline: () => void;
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function GrayPanel(p: Props) {
  const file = useRef<HTMLInputElement>(null);
  const work = p.works.find(item => item.id === p.selectedId) ?? p.works[0];
  const issue = useMemo(() => (work ? exposureIssue(work, p.rules) : '没有灰阶作品。'), [work, p.rules]);
  const note = useMemo(() => (work ? budgetNote(work, p.rules) : null), [work, p.rules]);
  const pair = useMemo(() => {
    if (!work) return null;
    const outline = work.candidates.outline, brightness = work.candidates.brightness;
    if (!outline || !brightness) return null;
    return { outline, brightness };
  }, [work]);
  if (!work) {
    return <section className="panel gray-panel"><div className="panel-title"><h2>灰阶曝光</h2></div>
      <p className="hint">还没有灰阶作品。</p>
      <button className="wide primary-outline" disabled={p.locked} onClick={p.onAdd}>＋ 新增灰阶作品</button>
    </section>;
  }
  const activeWindow = work.windows[0];
  const updateWindow = (win: GrayWindow) => {
    p.onChange({ ...work, windows: work.windows.map(item => (item.id === win.id ? clampWindowFields(win) : item)), candidates: work.candidates, confirmed: work.confirmed });
  };
  const stats = work.confirmed ? work.candidates[work.confirmed]?.summary : pair?.outline.summary;
  const exposedCells = new Set<number>();
  for (const win of work.windows) for (const cell of windowCells(win)) exposedCells.add(cell);
  const outlineCount = work.outline.filter(value => value > 0.1).length;

  return <section className="panel gray-panel">
    <div className="panel-title"><h2>灰阶曝光</h2><span className="mono">{p.works.length} WORKS</span></div>
    <div className="gray-work-row">
      <select aria-label="当前灰阶作品" value={work.id} disabled={p.locked} onChange={e => p.onSelect(e.target.value)}>
        {p.works.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <button aria-label="新增灰阶作品" disabled={p.locked || p.works.length >= 8} onClick={p.onAdd}>＋</button>
      <button aria-label="删除当前灰阶作品" disabled={p.locked || p.works.length <= 1} onClick={() => p.onRemove(work.id)}>×</button>
    </div>
    <label>作品名称<input value={work.name} maxLength={40} disabled={p.locked} onChange={e => p.onChange({ ...work, name: e.target.value })}/></label>
    <div className="gray-image-row">
      <img src={work.source.dataUrl} alt="灰阶作品原图" className="gray-thumb"/>
      <div>
        <button className="wide" disabled={p.locked} onClick={() => file.current?.click()}>导入静态图片…</button>
        <input ref={file} hidden type="file" accept="image/*" onChange={e => { const f = e.target.files?.[0]; if (f) p.onImportImage(f); e.target.value = ''; }}/>
        <p className="gray-note mono">{work.source.width}×{work.source.height} · {Math.round(work.source.dataUrl.length / 1024)} KB</p>

      </div>
    </div>
    <fieldset disabled={p.locked}>
      <label>曝光窗口 <output>{work.settings.exposureMs} <small>ms</small></output>
        <input type="range" min="400" max="8000" step="100" value={work.settings.exposureMs} onChange={e => p.onChange({ ...work, settings: { ...work.settings, exposureMs: +e.target.value } })}/></label>
      <div className="gray-grid">
        <label>gamma<input type="number" min="0.4" max="3" step="0.05" value={work.settings.gamma} onChange={e => p.onChange({ ...work, settings: { ...work.settings, gamma: +e.target.value } })}/></label>
        <label>增益<input type="number" min="0.4" max="2" step="0.05" value={work.settings.gain} onChange={e => p.onChange({ ...work, settings: { ...work.settings, gain: +e.target.value } })}/></label>
        <label>轮廓锐度<input type="number" min="0" max="3" step="0.1" value={work.settings.sharpen} onChange={e => p.onChange({ ...work, settings: { ...work.settings, sharpen: +e.target.value } })}/></label>
        <label>段后驻留<input type="number" min="0.2" max="5" step="0.1" value={work.hold} onChange={e => p.onChange({ ...work, hold: +e.target.value })}/></label>
      </div>
    </fieldset>
    <div className="gray-section-title"><b>观察窗</b><span className="mono">{[...exposedCells].length} 枚圆片</span></div>
    {work.windows.map(win => <details key={win.id} className="gray-window-editor" open={win.id === activeWindow?.id}>
      <summary><span>{win.name}</span><span className="mono">{win.w}×{win.h} @ {win.x},{win.y}</span></summary>
      <fieldset disabled={p.locked}>
        <label>名称<input value={win.name} maxLength={40} onChange={e => updateWindow({ ...win, name: e.target.value })}/></label>
        <div className="gray-grid four">
          <label>列<input aria-label="观察窗起始列" type="number" min="0" max="31" value={win.x} onChange={e => updateWindow({ ...win, x: +e.target.value })}/></label>
          <label>行<input aria-label="观察窗起始行" type="number" min="0" max="11" value={win.y} onChange={e => updateWindow({ ...win, y: +e.target.value })}/></label>
          <label>宽<input aria-label="观察窗宽度" type="number" min="1" max="32" value={win.w} onChange={e => updateWindow({ ...win, w: +e.target.value })}/></label>
          <label>高<input aria-label="观察窗高度" type="number" min="1" max="12" value={win.h} onChange={e => updateWindow({ ...win, h: +e.target.value })}/></label>
        </div>
        <label>最低稳定驻留 <output>{win.minDwell} <small>ms</small></output>
          <input type="range" min="20" max="800" step="10" value={win.minDwell} onChange={e => updateWindow({ ...win, minDwell: +e.target.value })}/></label>
        <label>整窗最大翻转次数 <output>{win.maxFlips} <small>次</small></output>
          <input type="range" min="0" max="384" step="1" value={win.maxFlips} onChange={e => updateWindow({ ...win, maxFlips: +e.target.value })}/></label>
        <label>轮廓优先权重 <output>{Math.round(win.outlineWeight * 100)}<small>%</small></output>
          <input type="range" min="0" max="1" step="0.05" value={win.outlineWeight} onChange={e => updateWindow({ ...win, outlineWeight: +e.target.value })}/></label>
      </fieldset>
      <button className="wide" disabled={p.locked || work.windows.length <= 1} onClick={() => p.onChange({ ...work, windows: work.windows.filter(item => item.id !== win.id) })}>删除此观察窗</button>
    </details>)}
    <button className="wide primary-outline" disabled={p.locked || work.windows.length >= 8} onClick={() => p.onChange({
      ...work,
      windows: [...work.windows, clampWindowFields({
        id: `win-${crypto.randomUUID()}`, name: `观察窗 ${work.windows.length + 1}`,
        x: 2, y: 2, w: 10, h: 6, minDwell: 60, maxFlips: 60, outlineWeight: 0.7,
      })],
    })}>＋ 新增观察窗</button>
    <div className="gray-section-title"><b>轮廓优先区域</b><span className="mono">{outlineCount} / 384</span></div>
    <p className="hint">在工作区选择「轮廓」，拖动圈定不能被抖动吃掉的细字与边缘；观察窗权重会叠加到图像梯度上。</p>
    <div className="button-row"><button disabled={p.locked || outlineCount === 0} onClick={p.onClearOutline}>清空轮廓笔迹</button></div>
    <div className="gray-solve-row">
      <button className="wide record-button" disabled={p.locked || p.solving} onClick={p.onSolve}>{p.solving ? '正在求解…' : '◎ 求解两种候选'}</button>
      <button disabled={p.locked || p.solving} onClick={p.onCancel}>取消求解</button>
    </div>
    {issue && <p className="gray-warn" role="alert">{issue}</p>}
    {!issue && note && <p className="gray-note">{note}</p>}
    {p.solveError && <p className="gray-warn" role="alert">{p.solveError}</p>}
    {p.draftDirty && <p className="gray-note">已改动原图/观察窗/曝光设置，需重新求解后才会进入演出。</p>}
    {pair && <p className="gray-note">候选已生成：保轮廓 误差 {pct(pair.outline.summary.mae)} / 轮廓 {pct(pair.outline.summary.outlineMae)}；保亮度 误差 {pct(pair.brightness.summary.mae)} / 轮廓 {pct(pair.brightness.summary.outlineMae)}。对比与确认在工作台右侧。</p>}
    {stats && <p className="gray-note">当前确认方案的 384 枚圆片平均曝光误差 {pct(stats.mae)}；<span className="mono">{work.confirmed === 'outline' ? 'OUTLINE' : work.confirmed === 'brightness' ? 'BRIGHTNESS' : 'UNCONFIRMED'}</span>。占位阈值 {ditherThreshold(0).toFixed(3)}。</p>}
  </section>;
}
