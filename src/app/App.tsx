import { useEffect, useMemo, useRef, useState } from 'react';
import { Board, PatternPanel, createScene, paintCell } from '../features/patterns';
import { RulesPanel } from '../features/rules';
import { Timeline, compileShow, formatTime, samplePlan, useTransport } from '../features/choreography';
import { MechanicalAudio, SoundPanel } from '../features/sound';
import { RecordingPanel, downloadBlob, safeName, useRecorder } from '../features/recording';
import {
  GrayPanel, GrayWorkbench, demoSource, importImage, useGraySolver, useGrayTarget,
} from '../features/gray';
import { validateDocument } from '../shared/validate';
import { workSignature } from '../shared/signature';
import { CELL_COUNT, type CandidateKind, type GrayCuePlan, type GrayWork, type Scene } from '../shared/types';
import { useDocument } from './useDocument';

type Mode = 'pattern' | 'gray';
const DEFAULT_GRAY_SETTINGS = { exposureMs: 3200, gamma: 1, gain: 1, sharpen: 1 };

export function App() {
  const { document: show, setDocument: setShow, notice, setNotice } = useDocument();
  const [selected, setSelected] = useState(show.scenes[0].id);
  const [mode, setMode] = useState<Mode>('pattern');
  const [selectedWork, setSelectedWork] = useState(show.grayWorks[0]?.id ?? '');
  const [activeWindow, setActiveWindow] = useState(show.grayWorks[0]?.windows[0]?.id ?? '');
  const [probeCell, setProbeCell] = useState<number | null>(null);
  const scene = show.scenes.find(item => item.id === selected) ?? show.scenes[0];
  const work = show.grayWorks.find(item => item.id === selectedWork) ?? show.grayWorks[0];
  // The stored document is what the timeline compiles.  Edits live in a draft
  // copy, so an unfinished or illegal exposure can never half-enter the show —
  // only an explicit confirm writes it back.
  const plan = useMemo(() => compileShow(show), [show]);
  const transport = useTransport(plan.duration), recorder = useRecorder();
  const audio = useRef<MechanicalAudio | null>(null), input = useRef<HTMLInputElement>(null);
  const locked = transport.playing || recorder.recording;
  const previewing = transport.playing || transport.time > 0;

  // Draft copy of the work being edited; nothing reaches the show until solved+confirmed.
  const [draft, setDraft] = useState<GrayWork | null>(() => (work ? structuredClone(work) : null));
  useEffect(() => {
    const current = show.grayWorks.find(item => item.id === selectedWork);
    setDraft(current ? structuredClone(current) : null);
    setProbeCell(null);
    setActiveWindow(current?.windows[0]?.id ?? '');
  }, [selectedWork]); // eslint-disable-line react-hooks/exhaustive-deps

  const target = useGrayTarget(draft?.source ?? null, draft?.settings ?? DEFAULT_GRAY_SETTINGS, draft?.windows ?? []);

  const solver = useGraySolver(show.rules);

  useEffect(() => { audio.current = new MechanicalAudio(); return () => audio.current?.dispose(); }, []);
  useEffect(() => { if (!transport.playing) audio.current?.stop(); }, [transport.playing]);

  const stale = useMemo(() => {
    if (!draft) return [] as CandidateKind[];
    return (['outline', 'brightness'] as CandidateKind[]).filter(kind => {
      const candidate = draft.candidates[kind];
      return candidate && candidate.signature !== workSignature(draft, kind, show.rules);
    });
  }, [draft, show.rules]);

  const activeCandidate = draft && draft.confirmed ? draft.candidates[draft.confirmed] ?? null : draft?.candidates.outline ?? null;
  const draftDirty = stale.length > 0;

  function editScene(next: Scene) {
    transport.stop();
    setShow(current => ({ ...current, scenes: current.scenes.map(item => (item.id === next.id ? next : item)) }));
  }
  async function play() {
    try {
      const ready = await audio.current?.play(plan, show.sound, transport.time >= plan.duration ? 0 : transport.time);
      if (ready) transport.play();
    } catch { setNotice('浏览器未能开启声音。请再次点击播放。'); }
  }
  function changeScenes(scenes: Scene[]) { transport.stop(); setShow(current => ({ ...current, scenes })); }
  async function importFile(file: File) {
    try {
      if (file.size > 4_000_000) throw new Error('演出文件超过 4 MB，请检查文件。');
      const next = validateDocument(JSON.parse(await file.text()));
      transport.stop(); setShow(next); setSelected(next.scenes[0].id);
      setSelectedWork(next.grayWorks[0]?.id ?? ''); setMode(next.grayWorks.length ? 'gray' : 'pattern');
      setNotice('演出文件已载入，可在灰阶工作台重开修改。');
    } catch (error) { setNotice(error instanceof Error ? error.message : '文件无法读取。'); }
  }
  function updateDraft(next: GrayWork) {
    setDraft(next);
  }
  async function importWorkImage(file: File) {
    if (!draft) return;
    try {
      const source = await importImage(file);
      setDraft({ ...draft, source });
      setNotice(`已导入 ${source.name}，请重新求解。`);
    } catch (error) { setNotice(error instanceof Error ? error.message : '图片无法导入。'); }
  }
  async function solveWork() {
    if (!draft) return;
    transport.stop();
    const pair = await solver.solve(draft);
    if (!pair) return;
    // Persist the inputs *and* their candidates in one write, so the signature
    // always matches the image, windows and contour mask on disk.
    const next: GrayWork = {
      ...draft,
      candidates: { outline: pair.outline, brightness: pair.brightness },
    };
    setDraft(next);
    setShow(current => ({
      ...current,
      grayWorks: current.grayWorks.map(item => (item.id === next.id ? structuredClone(next) : item)),
    }));
  }
  function confirmCandidate(kind: CandidateKind) {
    if (!draft) return;
    const candidate = draft.candidates[kind];
    if (!candidate) return;
    if (candidate.signature !== workSignature(draft, kind, show.rules)) { setNotice('当前设置已改动，请先重新求解再确认。'); return; }
    const confirmedWork: GrayWork = { ...draft, confirmed: kind };
    setDraft(confirmedWork);
    // Commit the whole edited work into the show document in one step.
    setShow(current => ({ ...current, grayWorks: current.grayWorks.map(item => (item.id === confirmedWork.id ? structuredClone(confirmedWork) : item)) }));
    setMode('pattern');
    setNotice('已确认灰阶方案并写入演出时间轴。');
  }
  function cancelSolve() {
    // Cancel keeps the original image and the previously confirmed scheme intact.
    solver.cancel();
    const stored = show.grayWorks.find(item => item.id === selectedWork);
    if (stored) setDraft(structuredClone(stored));
    solver.clearError();
    setProbeCell(null);
    setNotice('已取消求解，保留原图与已确认方案。');
  }
  function addWork() {
    const next: GrayWork = {
      id: `gray-${crypto.randomUUID()}`, name: '新灰阶作品', source: demoSource(), hold: 0.8,
      windows: [{ id: `win-${crypto.randomUUID()}`, name: '观察窗 1', x: 4, y: 2, w: 12, h: 7, minDwell: 60, maxFlips: 84, outlineWeight: 0.7 }],
      outline: Array(CELL_COUNT).fill(0),
      settings: { ...DEFAULT_GRAY_SETTINGS },
      candidates: {}, confirmed: null,
    };
    setShow(current => ({ ...current, grayWorks: [...current.grayWorks, next] }));
    setSelectedWork(next.id); setActiveWindow(next.windows[0].id); setMode('gray');
  }
  function removeWork(id: string) {
    const remaining = show.grayWorks.filter(item => item.id !== id);
    setShow(current => ({ ...current, grayWorks: remaining }));
    if (selectedWork === id) setSelectedWork(remaining[0]?.id ?? '');
  }
  function clearOutline() {
    if (!draft) return;
    setDraft({ ...draft, outline: Array(CELL_COUNT).fill(0) });
  }

  const previewDiscs = useMemo(() => {
    if (!previewing) {
      if (mode === 'gray' && draft) return draft.source ? samplePlan(plan, 0) : [];
      return scene.cells.map(face => ({ face, angle: 0, moving: false, light: null }));
    }
    return samplePlan(plan, transport.time);
  }, [plan, transport.time, scene, previewing, mode, draft]);
  const light = useMemo(() => {
    if (previewDiscs.some(disc => disc.light !== null)) {
      // -1 marks discs outside the exposure so the renderer leaves them alone.
      return Float32Array.from(previewDiscs.map(disc => (disc.light === null ? -1 : disc.light)));
    }
    // Editing a gray work: show the sampled target as a clearly-labelled preview,
    // so the operator sees what the window is aiming at before solving.
    if (mode === 'gray' && !previewing && draft && target.target) {
      const inWindow = new Set<number>();
      for (const win of draft.windows) {
        for (let y = win.y; y < win.y + win.h; y++) for (let x = win.x; x < win.x + win.w; x++) inWindow.add(y * 32 + x);
      }
      return Float32Array.from({ length: CELL_COUNT }, (_, cell) => (inWindow.has(cell) ? target.target![cell] : -1));
    }
    return null;
  }, [previewDiscs, mode, previewing, draft, target.target]);
  const grayCue: GrayCuePlan | null = plan.gray.find(cue => transport.time >= cue.cueStart && transport.time < cue.end) ?? null;
  const workWindows = mode === 'gray' ? draft?.windows.map(win => ({ x: win.x, y: win.y, w: win.w, h: win.h, active: win.id === activeWindow })) ?? [] : [];
  const pendingIssues = plan.grayIssues;

  return <div className="studio"><header className="topbar">
    <div className="brand"><b>FOLD<span>●</span></b><div>机械翻点屏<br/><small>CHOREOGRAPHY STUDIO</small></div></div>
    <div className="project-name"><input aria-label="演出名称" maxLength={80} disabled={locked} value={show.title} onChange={e => setShow({ ...show, title: e.target.value })}/><span className="save-state"><i/>本地自动保存</span></div>
    <div className="project-actions">
      <button disabled={locked} onClick={() => input.current?.click()}>打开演出</button>
      <button onClick={() => downloadBlob(new Blob([JSON.stringify(show, null, 2)], { type: 'application/json' }), `${safeName(show.title)}.json`)}>↓ 保存文件</button>
      <input ref={input} hidden type="file" accept=".json,application/json" onChange={e => { const file = e.target.files?.[0]; if (file) void importFile(file); e.target.value = ''; }}/>
    </div>
  </header>
    {notice && <div className="notice" role="status">{notice}<button aria-label="关闭提示" onClick={() => setNotice('')}>×</button></div>}
    <main><div className="work-heading"><div><span className="eyebrow">THE MECHANICAL STAGE</span><h1>让光，留在屏幕上。</h1></div>
      <div className="mode-switch" role="tablist" aria-label="工作模式">
        <button role="tab" aria-selected={mode === 'pattern'} className={mode === 'pattern' ? 'on' : ''} disabled={locked} onClick={() => setMode('pattern')}>点阵图案</button>
        <button role="tab" aria-selected={mode === 'gray'} className={mode === 'gray' ? 'on' : ''} disabled={locked || !show.grayWorks.length} onClick={() => setMode('gray')}>灰阶曝光</button>
        <span className="device-tag mono"><span className="dot yellow"/>32 × 12 / FLIP-DOT</span>
      </div>
    </div>
      <div className="workspace">
        {mode === 'pattern' && <PatternPanel scene={scene} disabled={locked} onChange={editScene}/>}
        {mode === 'gray' && draft && <GrayPanel
          works={show.grayWorks.map(item => (item.id === draft.id ? draft : item))}
          selectedId={draft.id}
          rules={show.rules}
          locked={locked}
          target={target.target}
          aspect={target.aspect}
          solving={solver.solving}
          solveError={solver.error}
          draftDirty={draftDirty}
          onChange={updateDraft}
          onSelect={setSelectedWork}
          onAdd={addWork}
          onRemove={removeWork}
          onImportImage={file => void importWorkImage(file)}
          onSolve={() => void solveWork()}
          onConfirm={confirmCandidate}
          onCancel={cancelSolve}
          onClearOutline={clearOutline}
        />}
        <section className="stage"><div className="stage-toolbar">
          <span className="stage-label"><i className={transport.playing ? 'dot yellow' : 'dot muted'}/>{transport.playing ? '演出中' : previewing ? '预览已暂停' : mode === 'gray' ? '灰阶工作台' : '图案编辑'}<span className="separator">/</span>{previewing ? (grayCue?.title ?? plan.cues.find(c => transport.time >= c.start && transport.time < c.end)?.title ?? '演出结束') : mode === 'gray' ? draft?.name ?? '' : scene.name}</span>
          <span className="mono">{discsInFlight(previewDiscs)} / {show.rules.capacity} 在途</span>
        </div>
          <Board
            discs={previewDiscs}
            editing={!locked && !previewing && mode === 'pattern'}
            onPaint={(cell, value) => editScene(paintCell(scene, cell, value))}
            light={light}
            windows={mode === 'gray' && !previewing ? workWindows : undefined}
            probeCell={mode === 'gray' ? probeCell : null}
            label={mode === 'gray' ? '灰阶曝光工作板：亮处为目标或累积曝光量' : '机械翻点屏，停止播放后可点击或拖动绘制圆片'}
          />
          <div className="stage-footer"><span>{mode === 'gray' ? (previewing ? '曝光为累积亮度，不代表最终面' : '目标曝光预览（求解前）') : '黄铜亮面 / 石墨暗面'}</span><span>{previewing ? '停止后返回编辑' : mode === 'gray' ? '左侧选择工具，编辑观察窗与轮廓' : '点击圆片绘制 · 拖动连续涂画'}</span></div>
          <div className="transport"><div className="transport-buttons"><button className="stop-button" aria-label="停止并返回编辑" disabled={recorder.recording} onClick={transport.stop}>■</button><button className="play-button" disabled={recorder.recording} onClick={transport.playing ? transport.pause : play}>{transport.playing ? 'Ⅱ 暂停演出' : '▶ 播放演出'}</button></div><div className="time-display mono">{formatTime(transport.time)}<small> / {formatTime(plan.duration)}</small></div><div className="plan-stat"><b>{plan.events.length}</b> 次翻转<span>峰值并发 {plan.peak}</span></div></div>
        </section>
        <RulesPanel rules={show.rules} disabled={locked} onChange={rules => { transport.stop(); setShow({ ...show, rules }); }}/>
        <div className="bottom-main">
          <Timeline scenes={show.scenes} selected={scene.id} plan={plan} time={transport.time} disabled={locked}
            onSelect={id => { transport.stop(); setSelected(id); }}
            onSeek={time => { if (!recorder.recording) transport.seek(time); }}
            onHold={(id, value) => changeScenes(show.scenes.map(s => (s.id === id ? { ...s, hold: value } : s)))}
            onAdd={() => { const next = createScene(); changeScenes([...show.scenes, next]); setSelected(next.id); }}
            onRemove={id => { const next = show.scenes.filter(s => s.id !== id); changeScenes(next); if (id === scene.id) setSelected(next[0].id); }}
            onMove={(id, delta) => { const next = [...show.scenes], i = next.findIndex(s => s.id === id); [next[i], next[i + delta]] = [next[i + delta], next[i]]; changeScenes(next); }}
            onSelectGray={id => { transport.stop(); setSelectedWork(id); setMode('gray'); }}
            onHoldGray={(id, value) => { transport.stop(); setShow(current => ({ ...current, grayWorks: current.grayWorks.map(item => (item.id === id ? { ...item, hold: value } : item)) })); }}
          />
          <RecordingPanel duration={plan.duration} events={plan.events.length} recording={recorder.recording} progress={recorder.progress} message={recorder.message}
            onCancel={recorder.cancel}
            onRecord={() => { transport.stop(); void recorder.start(structuredClone(show), plan); }}/>
        </div>
        <SoundPanel settings={show.sound} disabled={locked} onChange={sound => { transport.stop(); setShow({ ...show, sound }); }} onTest={play}/>
      </div>
      {mode === 'gray' && draft && <GrayWorkbench
        work={draft}
        target={target.target}
        candidate={activeCandidate}
        rules={show.rules}
        activeWindow={activeWindow}
        probeCell={probeCell}
        locked={locked}
        onChange={updateDraft}
        onSelectWindow={setActiveWindow}
        onProbe={setProbeCell}
        solving={solver.solving}
        onConfirm={confirmCandidate}
      />}
      {pendingIssues.length > 0 && <div className="gray-issues" role="status">
        {pendingIssues.map(issue => <span key={issue.workId}><b>{issue.title}</b>{issue.reason}</span>)}
      </div>}
    </main>
    <footer className="app-footer"><span>FOLD · 把每一次翻转编进节奏</span><span className="mono">LOCAL WORKSPACE / xh-001</span></footer>
  </div>;
}

function discsInFlight(discs: { moving: boolean }[]): number {
  return discs.filter(disc => disc.moving).length;
}
