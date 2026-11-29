import { CELL_COUNT, type GrayCandidate, type GrayWork, type ShowDocument } from './types';
import { clampWindowFields } from '../features/gray/model/work';

const MAX_IMAGE_BYTES = 700_000;
const MAX_WORK_TOTAL_BYTES = 2_600_000;

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
function integer(value: unknown, min: number, max: number): boolean {
  return inRange(value, min, max) && Number.isInteger(value);
}

function validateSource(value: unknown): asserts value is GrayWork['source'] {
  if (!value || typeof value !== 'object') throw new Error('灰阶作品缺少原图。');
  const source = value as GrayWork['source'];
  if (typeof source.name !== 'string' || source.name.length > 160) throw new Error('原图名称无效。');
  if (!integer(source.width, 1, 20000) || !integer(source.height, 1, 20000)) throw new Error('原图尺寸无效。');
  if (typeof source.dataUrl !== 'string' || !source.dataUrl.startsWith('data:image/')) throw new Error('原图数据无效。');
  if (source.dataUrl.length > MAX_IMAGE_BYTES) throw new Error('原图超过演出文件上限，请换一张更小的图片。');
}

function validateWindow(value: unknown): asserts value is GrayWork['windows'][number] {
  if (!value || typeof value !== 'object') throw new Error('观察窗数据无效。');
  const win = value as GrayWork['windows'][number];
  if (typeof win.id !== 'string' || !win.id || win.id.length > 80) throw new Error('观察窗标识缺失。');
  if (typeof win.name !== 'string' || win.name.length > 80) throw new Error('观察窗名称无效。');
  if (!integer(win.x, 0, 31) || !integer(win.y, 0, 11) || !integer(win.w, 1, 32) || !integer(win.h, 1, 12)) throw new Error('观察窗必须完全落在 32 × 12 屏内。');
  if (win.x + win.w > 32 || win.y + win.h > 12) throw new Error('观察窗必须完全落在 32 × 12 屏内。');
  if (!inRange(win.minDwell, 20, 4000)) throw new Error('最低稳定驻留需要在 20–4000 ms 之间。');
  if (!integer(win.maxFlips, 0, 400)) throw new Error('最大翻转次数需要在 0–400 之间。');
  if (!inRange(win.outlineWeight, 0, 1)) throw new Error('轮廓优先权重需要在 0–1 之间。');
}

function validateCandidate(value: unknown): asserts value is GrayCandidate {
  if (!value || typeof value !== 'object') throw new Error('候选方案数据无效。');
  const candidate = value as GrayCandidate;
  if (candidate.kind !== 'outline' && candidate.kind !== 'brightness') throw new Error('候选方案类型无效。');
  if (!Array.isArray(candidate.flips) || candidate.flips.length > 200_000) throw new Error('候选翻转表无效。');
  for (const flip of candidate.flips) {
    if (!flip || !integer(flip.cell, 0, CELL_COUNT - 1) || !inRange(flip.at, 0, 600) || (flip.to !== 0 && flip.to !== 1)) throw new Error('候选翻转表包含无效单元。');
  }
  if (!Array.isArray(candidate.startFaces) || candidate.startFaces.length !== CELL_COUNT || !candidate.startFaces.every(v => v === 0 || v === 1)) throw new Error('候选起始面数据无效。');
  if (typeof candidate.signature !== 'string' || candidate.signature.length > 64) throw new Error('候选签名无效。');
  if (!candidate.summary || !Array.isArray(candidate.summary.windows)) throw new Error('候选统计无效。');
}

/**
 * Validate a gray work completely before it is added or imported.  An illegal
 * exposure setting (window outside the field, dwell longer than the exposure,
 * non-even flip limit, stale candidate...) throws before anything is committed,
 * so a bad import can never land half-way in the document.
 */
export function validateGrayWork(value: unknown): GrayWork {
  if (!value || typeof value !== 'object') throw new Error('灰阶作品数据无效。');
  const work = value as GrayWork;
  if (typeof work.id !== 'string' || !work.id || work.id.length > 80) throw new Error('灰阶作品标识无效。');
  if (typeof work.name !== 'string' || !work.name || work.name.length > 80) throw new Error('灰阶作品名称无效。');
  if (!inRange(work.hold, 0.2, 5)) throw new Error('灰阶作品的段后驻留需要在 0.2–5 秒之间。');
  validateSource(work.source);
  if (!Array.isArray(work.windows) || work.windows.length < 1 || work.windows.length > 8) throw new Error('灰阶作品需要 1–8 个观察窗。');
  const ids = new Set<string>();
  for (const win of work.windows) {
    validateWindow(win);
    if (ids.has(win.id)) throw new Error('观察窗标识重复。');
    ids.add(win.id);
  }
  if (!Array.isArray(work.outline) || work.outline.length !== CELL_COUNT || !work.outline.every(v => inRange(v, 0, 1))) throw new Error('轮廓优先区域需要完整的 32 × 12 个 0–1 权重。');
  const s = work.settings;
  if (!s || !integer(s.exposureMs, 200, 10_000)) throw new Error('曝光窗口需要在 200–10000 ms 之间。');
  if (!inRange(s.gamma, 0.2, 4) || !inRange(s.gain, 0.2, 2) || !inRange(s.sharpen, 0, 3)) throw new Error('曝光参数超出支持范围。');
  if (!work.candidates || typeof work.candidates !== 'object') throw new Error('候选方案容器无效。');
  for (const key of ['outline', 'brightness'] as const) {
    const candidate = work.candidates[key];
    if (candidate !== undefined) validateCandidate(candidate);
  }
  if (work.confirmed !== null && work.confirmed !== 'outline' && work.confirmed !== 'brightness') throw new Error('确认方案无效。');
  if (work.confirmed && !work.candidates[work.confirmed]) throw new Error('确认的方案缺失。');
  return clampWork(structuredClone(work));
}

function clampWork(work: GrayWork): GrayWork {
  return { ...work, windows: work.windows.map(win => clampWindowFields(win)) };
}

export function validateDocument(value: unknown): ShowDocument {
  if (!value || typeof value !== 'object') throw new Error('请选择有效的演出文件。');
  const data = value as ShowDocument;
  if (data.version !== 2) throw new Error('这份演出文件的版本暂不支持。');
  if (typeof data.title !== 'string' || data.title.length > 80) throw new Error('演出名称无效。');
  if (!Array.isArray(data.scenes) || !data.scenes.length || data.scenes.length > 12) throw new Error('演出需要 1–12 个场景。');
  const ids = new Set<string>();
  for (const scene of data.scenes) {
    if (!scene || typeof scene.id !== 'string' || !scene.id || ids.has(scene.id)) throw new Error('场景标识重复或缺失。');
    ids.add(scene.id);
    if (typeof scene.name !== 'string' || scene.name.length > 80 || !inRange(scene.hold, 0.2, 5)) throw new Error('场景名称或驻留时间无效。');
    if (!Array.isArray(scene.cells) || scene.cells.length !== CELL_COUNT || !scene.cells.every(v => v === 0 || v === 1)) throw new Error('点阵数据需要完整的 32 × 12 个二值圆片。');
  }
  if (!Array.isArray(data.grayWorks) || data.grayWorks.length > 8) throw new Error('灰阶作品需要是 0–8 个的列表。');
  let totalBytes = 0;
  for (const work of data.grayWorks) {
    const checked = validateGrayWork(work);
    if (ids.has(checked.id)) throw new Error('灰阶作品标识与场景重复。');
    ids.add(checked.id);
    totalBytes += checked.source.dataUrl.length;
    for (const candidate of Object.values(checked.candidates)) totalBytes += JSON.stringify(candidate).length;
  }
  if (totalBytes > MAX_WORK_TOTAL_BYTES) throw new Error('演出文件中的原图与方案数据过大，请精简。');
  const r = data.rules, s = data.sound;
  if (!r || !['rows', 'columns', 'radial', 'scatter'].includes(r.order) || !inRange(r.capacity, 1, 48) || !Number.isInteger(r.capacity) || !inRange(r.duration, 80, 400) || !inRange(r.stagger, 0, 40)) throw new Error('翻转规则超出支持范围。');
  if (!s || typeof s.enabled !== 'boolean' || !inRange(s.volume, 0, 1) || !inRange(s.tone, 0, 1) || !inRange(s.spread, 0, 1)) throw new Error('声场参数无效。');
  return structuredClone(data);
}
