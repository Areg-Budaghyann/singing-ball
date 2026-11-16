/** Волна дорожки для редактора песен: громкость по маленьким отрезкам времени. */
import { getAudioContext } from './audioContext';

export interface Waveform {
  /** пик громкости каждого отрезка 0..1 (1 — самое громкое место дорожки) */
  peaks: Float32Array;
  /** отрезков в секунду */
  rate: number;
  duration: number;
}

const PEAKS_PER_SECOND = 200;
/** Для волны хватает низкой частоты: меньше памяти и быстрее расчёт. */
const DECODE_RATE = 8000;

const cache = new WeakMap<Blob, Promise<Waveform>>();

export function loadWaveform(blob: Blob): Promise<Waveform> {
  let p = cache.get(blob);
  if (!p) {
    p = decode(blob);
    cache.set(blob, p);
    p.catch(() => cache.delete(blob));
  }
  return p;
}

function decodeContext(): BaseAudioContext {
  try {
    return new OfflineAudioContext(1, 1, DECODE_RATE);
  } catch {
    return getAudioContext();
  }
}

async function decode(blob: Blob): Promise<Waveform> {
  const buffer = await decodeContext().decodeAudioData(await blob.arrayBuffer());
  const n = Math.ceil(buffer.duration * PEAKS_PER_SECOND);
  const peaks = new Float32Array(n);
  const step = buffer.sampleRate / PEAKS_PER_SECOND;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) {
      const to = Math.min(data.length, Math.floor((i + 1) * step));
      let m = peaks[i]!;
      for (let k = Math.floor(i * step); k < to; k++) {
        const v = Math.abs(data[k]!);
        if (v > m) m = v;
      }
      peaks[i] = m;
    }
  }
  let max = 0;
  for (const v of peaks) if (v > max) max = v;
  if (max > 0) for (let i = 0; i < n; i++) peaks[i] = peaks[i]! / max;
  return { peaks, rate: PEAKS_PER_SECOND, duration: buffer.duration };
}
