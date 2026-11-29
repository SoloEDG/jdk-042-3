import type { FlipRules, GrayWork } from './types';

/** Stable string hash used to bind a solved candidate to its exact inputs. */
export function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Hash of a data URL, skipping the long base64 body in the middle. */
export function hashImage(dataUrl: string): string {
  if (dataUrl.length <= 4096) return hashString(dataUrl);
  return hashString(`${dataUrl.slice(0, 512)}|${dataUrl.length}|${dataUrl.slice(-2048)}`);
}

export function driverSignature(rules: Pick<FlipRules, 'capacity' | 'duration' | 'stagger'>): string {
  return `${rules.capacity}/${rules.duration}/${rules.stagger}`;
}

/**
 * Bind a candidate to everything that can change its result: the source image,
 * the windows, the drawn contour mask, the exposure settings and the driver
 * rules.  Any edit changes the signature, so a stale candidate can be detected
 * instead of being silently reused or silently dropped.
 */
export function workSignature(work: GrayWork, kind: string, rules: Pick<FlipRules, 'capacity' | 'duration' | 'stagger'>): string {
  return hashString(JSON.stringify({
    kind,
    image: hashImage(work.source.dataUrl),
    windows: work.windows.map(win => ({
      name: win.name, x: win.x, y: win.y, w: win.w, h: win.h,
      minDwell: win.minDwell, maxFlips: win.maxFlips, outlineWeight: win.outlineWeight,
    })),
    outline: Array.from(work.outline).map(value => Math.round(Math.max(0, Math.min(1, value)) * 200)),
    settings: work.settings,
    rules: driverSignature(rules),
  }));
}
