import type { PerformancePlan, SoundSettings } from '../../../shared/types';
import { drawBoard, BOARD_HEIGHT, BOARD_WIDTH } from '../../patterns';
import { samplePlan } from '../../choreography';
import { scheduleSound } from '../../sound';
import { lightIntegral } from '../../gray/lib/exposure';

/**
 * Record the performance in real time.
 *
 * Gray cues are drawn with the same per-disc light integral the preview uses:
 * the exposure is recomputed from the plan's published flips at every frame,
 * so the video is reproducible from the plan and never substituted by the final
 * bright/dark faces.  A small accumulation inset shows the per-window running
 * exposure during the cue.
 */
export async function recordPerformance(plan: PerformancePlan, sound: SoundSettings, onProgress: (value: number) => void, signal: AbortSignal): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) throw new Error('此浏览器暂不支持演出录制，请使用新版 Chrome。');
  const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('此浏览器没有可用的 WebM 编码器。');
  const canvas = document.createElement('canvas'); canvas.width = BOARD_WIDTH; canvas.height = BOARD_HEIGHT;
  const ctx = canvas.getContext('2d')!;
  drawBoard(ctx, samplePlan(plan, 0), canvas.width, canvas.height);
  const stream = canvas.captureStream(30), audio = new AudioContext();
  let frame = 0, recorder: MediaRecorder | null = null;
  const cleanup = { stopSound: () => {} };
  try {
    await audio.resume();
    if (signal.aborted) throw new DOMException('已取消录制', 'AbortError');
    const destination = audio.createMediaStreamDestination();
    destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
    const encoder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 }); recorder = encoder;
    const blob = await new Promise<Blob>((resolve, reject) => {
      const chunks: BlobPart[] = [];
      encoder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      encoder.onerror = () => reject(new Error('编码失败，请重新录制。'));
      encoder.onstop = () => signal.aborted ? reject(new DOMException('已取消录制', 'AbortError')) : resolve(new Blob(chunks, { type: mimeType }));
      const abort = () => { if (encoder.state !== 'inactive') encoder.stop(); };
      signal.addEventListener('abort', abort, { once: true });
      encoder.addEventListener('stop', () => signal.removeEventListener('abort', abort), { once: true });
      encoder.start(100);
      const audioStart = audio.currentTime;
      cleanup.stopSound = scheduleSound(audio, destination, plan, sound, 0, audioStart);
      const tick = () => {
        const time = Math.min(plan.duration, audio.currentTime - audioStart);
        const discs = samplePlan(plan, time);
        const light = lightFromPlan(plan, time);
        drawBoard(ctx, discs, canvas.width, canvas.height, { light });
        drawAccumulationInset(ctx, plan, time);
        onProgress(plan.duration > 0 ? time / plan.duration : 1);
        if (signal.aborted) return;
        if (time >= plan.duration) { if (encoder.state !== 'inactive') encoder.stop(); }
        else frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    });
    return blob;
  } finally {
    cancelAnimationFrame(frame);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    cleanup.stopSound(); stream.getTracks().forEach(track => track.stop()); await audio.close();
  }
}

/** Recompute the live exposure array from the plan's exposure flips. */
function lightFromPlan(plan: PerformancePlan, time: number): Float32Array | null {
  const cue = plan.gray.find(item => time >= item.prepEnd && time <= item.end);
  if (!cue) return null;
  const elapsed = Math.max(0, Math.min(cue.exposureMs / 1000, time - cue.exposureStart));
  const byCell = new Map<number, { cell: number; at: number; to: number }[]>();
  for (const flip of cue.exposureFlips) {
    const list = byCell.get(flip.cell) ?? [];
    list.push(flip);
    byCell.set(flip.cell, list);
  }
  const light = new Float32Array(384).fill(-1);
  for (const cell of cue.exposureCells) {
    const flips = byCell.get(cell) ?? [];
    light[cell] = Math.min(1, lightIntegral(flips.length ? 0 : cue.startFaces[cell] ?? 0, flips, { duration: cue.flipMs }, elapsed) / Math.max(1e-6, cue.exposureMs / 1000));
  }
  return light;
}

/**
 * A small running-accumulation inset: the same exposure map the inspector shows,
 * so the recording carries its own exposure evidence rather than only the
 * final face.
 */
function drawAccumulationInset(ctx: CanvasRenderingContext2D, plan: PerformancePlan, time: number) {
  const cue = plan.gray.find(item => time >= item.prepEnd && time <= item.end);
  if (!cue) return;
  const width = 232, height = 98, pad = 12;
  const x0 = BOARD_WIDTH - width - 24, y0 = 22;
  ctx.save();
  ctx.fillStyle = 'rgba(8,16,20,0.82)'; ctx.fillRect(x0, y0, width, height);
  ctx.strokeStyle = 'rgba(232,194,90,0.55)'; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, width - 1, height - 1);
  ctx.fillStyle = '#e8c25a'; ctx.font = '9px monospace';
  ctx.fillText(`CUMULATIVE EXPOSURE · ${cue.candidate === 'outline' ? 'OUTLINE' : 'BRIGHTNESS'}`, x0 + 8, y0 + 13);
  const cellW = (width - pad * 2) / 32, cellH = (height - 26) / 12;
  for (let cell = 0; cell < 384; cell++) {
    const v = Math.round(Math.max(0, Math.min(1, cue.accumulation[cell] ?? 0)) * 255);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x0 + pad + (cell % 32) * cellW, y0 + 20 + Math.floor(cell / 32) * cellH, Math.max(1, cellW), Math.max(1, cellH));
  }
  ctx.strokeStyle = 'rgba(232,194,90,0.9)';
  for (const win of cue.windows) {
    ctx.strokeRect(x0 + pad + win.x * cellW + 0.5, y0 + 20 + win.y * cellH + 0.5, win.w * cellW - 1, win.h * cellH - 1);
  }
  ctx.restore();
}
