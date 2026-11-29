import type { CandidateKind, FlipRules, GrayCandidate, GrayWork } from '../../../shared/types';

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

const KIND_LABEL: Record<CandidateKind, string> = { outline: '保轮廓', brightness: '保亮度' };

/**
 * One candidate's trade-off, in the same units as the inspection panel so the
 * two can be compared without translating numbers.
 */
export function CandidateCard({ candidate, work, rules, locked, onConfirm }: {
  candidate: GrayCandidate; work: GrayWork; rules: FlipRules; locked: boolean; onConfirm: () => void;
}) {
  const s = candidate.summary;
  const confirmed = work.confirmed === candidate.kind;
  return <article className={`gray-candidate ${confirmed ? 'confirmed' : ''}`}>
    <header><b>{KIND_LABEL[candidate.kind]}</b>{confirmed && <span className="badge">已确认</span>}</header>
    <dl className="gray-stats">
      <div><dt>总误差</dt><dd className="mono">{pct(s.mae)}</dd></div>
      <div><dt>轮廓误差</dt><dd className="mono">{pct(s.outlineMae)}</dd></div>
      <div><dt>静态面</dt><dd className="mono">{pct(s.spatial)}</dd></div>
      <div><dt>翻转/峰值</dt><dd className="mono">{s.flips}/{s.peak}</dd></div>
      <div><dt>并发上限</dt><dd className="mono">{s.budget}</dd></div>
      <div><dt>放弃</dt><dd className="mono">{s.dropped}</dd></div>
    </dl>
    <div className="gray-candidate-bar" title="平均灰度误差，越低越好"><span style={{ width: `${Math.min(100, s.mae * 220)}%` }}/></div>
    <p className="gray-note">{candidate.kind === 'outline'
      ? '翻转预算先给轮廓单元，平缓区退回静态面或空间抖动，细字更稳。'
      : '翻转预算先给中间调，逐点独立抖动更平滑，但细字可能被空间抖动吞掉。'}</p>
    {s.windows.some(w => w.dwellViolations > 0) && <p className="gray-warn">{s.windows.reduce((n, w) => n + w.dwellViolations, 0)} 枚圆片未满足最低驻留。</p>}
    <button className={confirmed ? 'wide' : 'wide primary-outline'} disabled={locked} onClick={onConfirm}>{confirmed ? '已确认此方案' : '确认此方案'}</button>
    <p className="gray-note mono">签名 {candidate.signature} · 上限 {rules.capacity}</p>
  </article>;
}
