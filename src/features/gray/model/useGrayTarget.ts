import { useEffect, useState } from 'react';
import type { GraySettings, GraySource, GrayWindow } from '../../../shared/types';
import { loadImage, sampleSource } from '../lib/image';

/**
 * Sample a work's target gray map whenever its image, windows or exposure
 * settings change.  The target is what the solver and the inspector compare
 * against; it is never derived from the solved faces.
 */
export function useGrayTarget(
  source: GraySource | null, settings: GraySettings, windows: GrayWindow[],
): { target: Float32Array | null; aspect: number; loading: boolean; error: string } {
  const [state, setState] = useState<{ target: Float32Array | null; aspect: number; loading: boolean; error: string }>({
    target: null, aspect: 1, loading: false, error: '',
  });
  const key = `${source?.dataUrl.slice(-96) ?? ''}|${JSON.stringify(settings)}|${windows.map(w => `${w.x},${w.y},${w.w},${w.h}`).join(';')}`;
  useEffect(() => {
    if (!source) { setState({ target: null, aspect: 1, loading: false, error: '' }); return; }
    let cancelled = false;
    setState(current => ({ ...current, loading: true, error: '' }));
    loadImage(source.dataUrl)
      .then(image => {
        if (cancelled) return;
        const sampled = sampleSource(image, settings, windows);
        setState({ target: sampled.value, aspect: sampled.aspect, loading: false, error: '' });
      })
      .catch(reason => {
        if (!cancelled) setState({ target: null, aspect: 1, loading: false, error: reason instanceof Error ? reason.message : '原图无法读取。' });
      });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}
