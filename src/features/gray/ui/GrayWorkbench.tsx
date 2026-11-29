import { useRef, useState } from 'react';
import type { CandidateKind, FlipRules, GrayCandidate, GrayWork } from '../../../shared/types';
import { CandidateCard } from './CandidateCard';
import { compareSummaries } from '../lib/analysis';
import { GrayField } from './GrayField';
import { GrayInspector } from './GrayInspector';

interface Props {
  work: GrayWork;
  target: Float32Array | null;
  candidate: GrayCandidate | null;
  rules: FlipRules;
  activeWindow: string;
  probeCell: number | null;
  locked: boolean;
  solving: boolean;
  onChange: (work: GrayWork) => void;
  onSelectWindow: (id: string) => void;
  onProbe: (cell: number) => void;
  onConfirm: (kind: CandidateKind) => void;
}

type Tool = 'window' | 'outline' | 'probe';

/**
 * The gray workbench: the exposure map with draggable windows and a contour
 * brush on the left, the window inspector and real-motion strip on the right.
 * It only reads the work; all commits go through `onChange` so a draft edit can
 * be cancelled without touching the show.
 */
export function GrayWorkbench(p: Props) {
  const [tool, setTool] = useState<Tool>('window');
  const lastPaint = useRef<{ cell: number; value: number } | null>(null);
  const candidate = p.candidate;
  const pair = p.work.candidates.outline && p.work.candidates.brightness
    ? { outline: p.work.candidates.outline, brightness: p.work.candidates.brightness }
    : null;
  const compare = pair ? compareSummaries(pair.outline, pair.brightness) : null;
  const activeWindow = p.work.windows.find(win => win.id === p.activeWindow) ?? p.work.windows[0];

  return <div className="gray-workbench">
    <div className="gray-workbench-bar">
      <span className="mono">WORKBENCH</span>
      <div className="segmented" role="group" aria-label="灰阶工作区工具">
        <button className={tool === 'window' ? 'on' : ''} disabled={p.locked} onClick={() => setTool('window')}>拖动观察窗</button>
        <button className={tool === 'outline' ? 'on' : ''} disabled={p.locked} onClick={() => setTool('outline')}>轮廓笔刷</button>
        <button className={tool === 'probe' ? 'on' : ''} disabled={p.locked} onClick={() => setTool('probe')}>点选圆片</button>
      </div>
      <span className="gray-tool-hint">{tool === 'window' ? '拖动窗口本体移动，拖边角调整大小。' : tool === 'outline' ? '拖动圈定轮廓优先区域，再次涂抹可取消。' : '点选任意圆片查看真实动作。'}</span>
    </div>
    <div className="gray-workbench-body">
      <div className="gray-field-wrap">
        <GrayField
          work={p.work}
          target={p.target}
          candidate={candidate ?? null}
          compare={null}
          activeWindow={activeWindow?.id ?? null}
          drawMode={tool}
          onSelectWindow={p.onSelectWindow}
          onWindowChange={win => p.onChange({ ...p.work, windows: p.work.windows.map(item => (item.id === win.id ? win : item)) })}
          onOutline={(cell, value) => {
            if (!p.locked) {
              if (lastPaint.current && lastPaint.current.cell === cell && lastPaint.current.value === value) return;
              lastPaint.current = { cell, value };
              const outline = [...p.work.outline];
              outline[cell] = value;
              p.onChange({ ...p.work, outline });
            }
          }}
          onProbe={p.onProbe}
        />
        <div className="gray-legend"><span><i className="sw target"/>目标灰度</span><span><i className="sw edge"/>轮廓优先</span><span><i className="sw static"/>静态面</span></div>
      </div>
      <div className="gray-workbench-side">
        <GrayInspector
          work={p.work}
          target={p.target}
          candidate={candidate}
          rules={p.rules}
          activeWindow={activeWindow?.id ?? ''}
          onSelectWindow={p.onSelectWindow}
          probeCell={p.probeCell}
        />
        {pair && compare && <div className="gray-compare">
          <div className="gray-compare-head"><b>候选对比</b><span>{compare.betterOutline ? '保轮廓更稳' : compare.betterBrightness ? '保亮度更准' : '两者误差接近'}</span></div>
          <div className="gray-compare-body">
            <CandidateCard candidate={pair.outline} work={p.work} rules={p.rules} locked={p.locked || p.solving} onConfirm={() => p.onConfirm('outline')}/>
            <CandidateCard candidate={pair.brightness} work={p.work} rules={p.rules} locked={p.locked || p.solving} onConfirm={() => p.onConfirm('brightness')}/>
          </div>
          <p className="gray-note">两方案使用同一目标图、同一最低驻留与同一并发上限；{compare.flipDelta === 0 ? '翻转总数相同' : compare.flipDelta > 0 ? `保亮度多 ${compare.flipDelta} 次翻转` : `保亮度少 ${-compare.flipDelta} 次翻转`}。</p>
        </div>}
      </div>
    </div>
  </div>;
}
