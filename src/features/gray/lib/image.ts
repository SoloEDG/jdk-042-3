import { COLS, ROWS, type GraySettings, type GraySource, type GrayWindow } from '../../../shared/types';

const MAX_IMAGE_SIDE = 640;
const MAX_SOURCE_BYTES = 420_000;

const images = new Map<string, Promise<HTMLImageElement>>();

export function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  let pending = images.get(dataUrl);
  if (!pending) {
    pending = new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('图片无法解码，请换一张 JPG 或 PNG。'));
      image.src = dataUrl;
    });
    images.set(dataUrl, pending);
    pending.catch(() => images.delete(dataUrl));
  }
  return pending;
}

/** Re-encode an imported still to a compact JPEG so the show file stays portable. */
export async function importImage(file: File): Promise<GraySource> {
  if (!/^image\/(png|jpeg|webp|gif|bmp|svg\+xml)$/.test(file.type)) throw new Error('请选择 PNG、JPG、WebP 或 SVG 图片。');
  if (file.size > 12_000_000) throw new Error('图片超过 12 MB，请先缩小再导入。');
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片无法解码，请换一张 JPG 或 PNG。'));
      img.src = url;
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('图片尺寸无效。');
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#111'; ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, width, height);
    let quality = 0.86;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > MAX_SOURCE_BYTES && quality > 0.5) {
      quality -= 0.08;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    if (dataUrl.length > MAX_SOURCE_BYTES) throw new Error('图片过于复杂，压缩后仍超出演出文件上限。');
    return { name: file.name.slice(0, 120), width, height, dataUrl };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Fit the image inside the 32×12 cell field without stretching it. */
function fitRect(image: HTMLImageElement): { x: number; y: number; w: number; h: number } {
  const scale = Math.min(COLS / image.naturalWidth, ROWS / image.naturalHeight);
  const w = Math.max(1, image.naturalWidth * scale), h = Math.max(1, image.naturalHeight * scale);
  return { x: (COLS - w) / 2, y: (ROWS - h) / 2, w, h };
}

export interface GrayTarget {
  /** Target exposure 0–1 per cell; zero outside all windows. */
  value: Float32Array;
  /** Image-derived contour weight 0–1 per cell. */
  edge: Float32Array;
  /** Contrast-normalised luminance, before gamma. */
  luma: Float32Array;
  /** Decoded image size used for the on-screen window overlay. */
  aspect: number;
  mean: number;
  min: number;
  max: number;
}

/**
 * Average a still image down to cell resolution, stretch contrast between the
 * 2nd and 98th percentile, and derive contour weights from the local gradient.
 */
export function sampleSource(image: HTMLImageElement, settings: GraySettings, windows: GrayWindow[]): GrayTarget {
  const n = COLS * ROWS;
  const value = new Float32Array(n), edge = new Float32Array(n), luma = new Float32Array(n);
  const canvas = document.createElement('canvas');
  canvas.width = COLS; canvas.height = ROWS;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, COLS, ROWS);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const fit = fitRect(image);
  ctx.drawImage(image, fit.x, fit.y, fit.w, fit.h);
  const pixels = ctx.getImageData(0, 0, COLS, ROWS).data;
  const sorted: number[] = [];
  for (let i = 0; i < n; i++) {
    luma[i] = (0.2126 * pixels[i * 4] + 0.7152 * pixels[i * 4 + 1] + 0.0722 * pixels[i * 4 + 2]) / 255;
    sorted.push(luma[i]);
  }
  sorted.sort((a, b) => a - b);
  const lo = sorted[Math.floor(n * 0.02)], hi = sorted[Math.min(n - 1, Math.floor(n * 0.98))];
  const span = Math.max(0.04, hi - lo);
  for (let i = 0; i < n; i++) value[i] = Math.min(1, Math.max(0, (luma[i] - lo) / span));
  const blur = new Float32Array(n);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    let sum = 0, count = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < COLS && ny >= 0 && ny < ROWS) { sum += value[ny * COLS + nx]; count++; }
    }
    blur[y * COLS + x] = sum / count;
  }
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const at = (dx: number, dy: number) => blur[Math.min(ROWS - 1, Math.max(0, y + dy)) * COLS + Math.min(COLS - 1, Math.max(0, x + dx))];
    const gx = at(1, -1) + 2 * at(1, 0) + at(1, 1) - (at(-1, -1) + 2 * at(-1, 0) + at(-1, 1));
    const gy = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - (at(-1, -1) + 2 * at(0, -1) + at(1, -1));
    edge[y * COLS + x] = Math.min(1, Math.hypot(gx, gy) * 0.55 * Math.max(0.2, settings.sharpen));
  }
  const inWindow = new Uint8Array(n);
  for (const win of windows) {
    for (let y = win.y; y < win.y + win.h; y++) for (let x = win.x; x < win.x + win.w; x++) {
      if (x >= 0 && x < COLS && y >= 0 && y < ROWS) inWindow[y * COLS + x] = 1;
    }
  }
  let mean = 0, active = 0, min = 1, max = 0;
  for (let i = 0; i < n; i++) {
    if (!inWindow[i]) { value[i] = 0; edge[i] = 0; continue; }
    mean += value[i]; active++;
    min = Math.min(min, value[i]); max = Math.max(max, value[i]);
  }
  const aspect = image.naturalWidth / Math.max(1, image.naturalHeight);
  return { value, edge, luma, aspect, mean: active ? mean / active : 0, min: active ? min : 0, max: active ? max : 0 };
}

export function demoSource(): GraySource {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="360" viewBox="0 0 960 360">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f5f2e8"/><stop offset="1" stop-color="#7e8b8f"/></linearGradient>
    <radialGradient id="sun" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fffdf4"/><stop offset="0.55" stop-color="#e5d8b5"/><stop offset="1" stop-color="#8a8172"/></radialGradient>
    <linearGradient id="hill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#55625f"/><stop offset="1" stop-color="#141b1b"/></linearGradient>
  </defs>
  <rect width="960" height="360" fill="url(#sky)"/>
  <circle cx="675" cy="135" r="78" fill="url(#sun)"/>
  <path d="M0 255 Q160 210 300 248 T600 240 T960 258 L960 360 L0 360 Z" fill="url(#hill)"/>
  <path d="M0 300 Q220 268 430 298 T960 292 L960 360 L0 360 Z" fill="#0b1011"/>
  <g fill="#e9e4d4">
    <rect x="55" y="64" width="150" height="8"/><rect x="55" y="88" width="222" height="8"/>
    <rect x="55" y="112" width="104" height="8"/><rect x="55" y="136" width="188" height="8"/>
  </g>
  <g fill="#20282a">
    <rect x="55" y="186" width="238" height="20"/><rect x="55" y="214" width="166" height="20"/>
  </g>
  <g fill="#f4efdf" font-family="monospace" font-size="26" font-weight="bold">
    <text x="780" y="322">32×12</text>
  </g>
  <g fill="#f4efdf" opacity="0.85"><rect x="790" y="40" width="6" height="34"/><rect x="804" y="52" width="6" height="22"/><rect x="818" y="30" width="6" height="44"/><rect x="832" y="46" width="6" height="28"/></g>
</svg>`;
  return { name: '示例 · 山脊与天光', width: 960, height: 360, dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` };
}
