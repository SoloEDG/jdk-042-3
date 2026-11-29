import type { PerformancePlan, SoundSettings } from '../../../shared/types';
import { buildClickBuffer, eventPan } from '../lib/synthesize';

/**
 * Schedule mechanical clicks.
 *
 * Launch and settle each click once.  Gray exposure flips are softened rather
 * than silenced: they are real mechanism, and they are exactly the flips whose
 * light the exposure integrates.  The softer gain keeps the exposure section
 * quieter than the pattern scenes without pretending the mechanism is still.
 */
export function scheduleSound(context: AudioContext, destination: AudioNode, plan: PerformancePlan, settings: SoundSettings, offset: number, start = context.currentTime): () => void {
  if (!settings.enabled || settings.volume === 0) return () => {};
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -4; compressor.knee.value = 6; compressor.ratio.value = 10;
  compressor.attack.value = 0.001; compressor.release.value = 0.05; compressor.connect(destination);
  const buffers = new Map<string, AudioBuffer>(), active = new Set<AudioBufferSourceNode>();
  const softGain = (event: { sceneId: string }) => plan.gray.some(cue => cue.workId === event.sceneId && cue.exposureEnd > 0) ? 0.28 : 1;
  const events = plan.events.filter(event => event.end >= offset).sort((a, b) => a.end - b.end);
  let cursor = 0;
  function fill() {
    const horizon = context.currentTime + 0.15;
    while (cursor < events.length && start + events[cursor].end - offset <= horizon) {
      const event = events[cursor++], when = start + event.end - offset;
      if (when < context.currentTime - 0.025) continue;
      const key = `${event.cell}:${softGain(event)}`;
      let buffer = buffers.get(key);
      if (!buffer) { buffer = buildClickBuffer(context, settings.tone, event.cell); buffers.set(key, buffer); }
      const source = context.createBufferSource(), gain = context.createGain(), pan = context.createStereoPanner();
      source.buffer = buffer;
      gain.gain.value = settings.volume * softGain(event);
      pan.pan.value = eventPan(event, settings.spread);
      source.connect(gain).connect(pan).connect(compressor);
      active.add(source);
      source.onended = () => { active.delete(source); source.disconnect(); gain.disconnect(); pan.disconnect(); };
      source.start(Math.max(context.currentTime, when));
    }
  }
  fill();
  const timer = window.setInterval(fill, 30);
  return () => { window.clearInterval(timer); for (const source of active) source.stop(); active.clear(); compressor.disconnect(); };
}
