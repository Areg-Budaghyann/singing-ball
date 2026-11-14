/**
 * Снимает кадр анализа: спектр микрофона и спектр музыки, которую игра отправляет в динамик,
 * сведённые к полосам голоса. Оба анализатора читаются в один момент — кадры совпадают по времени.
 */
import { VOICE } from '@/config/game';
import { getAudioContext, peekMusicBus } from './audioContext';
import { bandPowers, makeBandLayout, type AudioFrame, type BandLayout } from './dsp';
import { mic } from './MicInput';

/** Экспоненциальное сглаживание кадра; k = 1 — без сглаживания (первый кадр или долгий перерыв). */
function smoothInto(state: Float64Array | null, input: Float64Array, k: number): Float64Array {
  if (!state || k >= 1) return Float64Array.from(input);
  for (let b = 0; b < input.length; b++) state[b] = state[b]! + (input[b]! - state[b]!) * k;
  return state;
}

class AudioSampler {
  private layout: BandLayout | null = null;
  private spectrum = new Float32Array(0);
  private wave = new Float32Array(0);
  private micS: Float64Array | null = null;
  private refS: Float64Array | null = null;
  private lastT = -1;

  /** null — микрофона нет. */
  read(): AudioFrame | null {
    const an = mic.analyser;
    if (!mic.ok || !an) return null;
    const ctx = getAudioContext();
    if (!this.layout || this.layout.sampleRate !== ctx.sampleRate || this.layout.fftSize !== an.fftSize) {
      this.layout = makeBandLayout(ctx.sampleRate, an.fftSize);
      this.spectrum = new Float32Array(an.frequencyBinCount);
      this.wave = new Float32Array(an.fftSize);
    }

    an.getFloatFrequencyData(this.spectrum);
    const micBands = bandPowers(this.spectrum, this.layout, new Float64Array(VOICE.bands));

    an.getFloatTimeDomainData(this.wave);
    let peak = 0;
    for (let i = 0; i < this.wave.length; i++) {
      const a = Math.abs(this.wave[i]!);
      if (a > peak) peak = a;
    }

    let ref: Float64Array | null = null;
    const bus = peekMusicBus();
    if (bus && bus.analyser.frequencyBinCount === this.spectrum.length) {
      bus.analyser.getFloatFrequencyData(this.spectrum);
      ref = bandPowers(this.spectrum, this.layout, new Float64Array(VOICE.bands));
    }

    // одинаковое сглаживание микрофона и музыки: модель «музыка → микрофон» от него не меняется
    const t = ctx.currentTime;
    const dt = t - this.lastT;
    const k = this.lastT < 0 || dt > 0.5 ? 1 : dt <= 0 ? 0 : 1 - Math.exp(-dt / VOICE.smoothing);
    this.lastT = t;
    this.micS = smoothInto(this.micS, micBands, k);
    this.refS = ref ? smoothInto(this.refS, ref, k) : null;
    return { t, mic: Float64Array.from(this.micS), ref: this.refS && Float64Array.from(this.refS), peak };
  }
}

export const audioSampler = new AudioSampler();
