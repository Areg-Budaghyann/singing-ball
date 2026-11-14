/**
 * Обработка звука для управления голосом. Чистые функции без Web Audio — их проверяют тесты.
 *
 * Модель: микрофон слышит голос + шум комнаты + музыку из динамика. Это независимые звуки,
 * поэтому в каждой полосе частот их мощности складываются:
 *
 *   голос ≈ микрофон − шум − gain · музыка(t − delay), размытая эхом комнаты (τ)
 *
 * «Музыка» — опорный сигнал: ровно то, что программа отправляет в динамик (минус или плюс).
 * Шум, gain, delay и τ измеряются при калибровке (см. calibration/analysis.ts).
 */
import { VOICE } from '@/config/game';

/** Один кадр анализа: мощности по полосам у микрофона и у опорного сигнала музыки. */
export interface AudioFrame {
  /** время по часам AudioContext, с */
  t: number;
  mic: Float64Array;
  /** null — музыкальная шина ещё не создана (музыка ни разу не играла) */
  ref: Float64Array | null;
  /** пиковая амплитуда микрофона за окно, 0..1 (1 — перегруз) */
  peak: number;
}

export interface BandLayout {
  sampleRate: number;
  fftSize: number;
  /** для каждой полосы — бины спектра [от, до) */
  ranges: [number, number][];
}

export const DB_FLOOR = -120;

export const toDb = (power: number): number => (power > 1e-12 ? 10 * Math.log10(power) : DB_FLOOR);

export function sum(values: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < values.length; i++) s += values[i]!;
  return s;
}

/** Делит полосу голоса на полосы с логарифмическим шагом (как слышит ухо). */
export function makeBandLayout(
  sampleRate: number,
  fftSize: number,
  fMin: number = VOICE.bandMin,
  fMax: number = VOICE.bandMax,
  count: number = VOICE.bands,
): BandLayout {
  const binHz = sampleRate / fftSize;
  const half = fftSize / 2;
  const ranges: [number, number][] = [];
  let start = Math.max(1, Math.round(fMin / binHz));
  for (let b = 0; b < count; b++) {
    const f = fMin * Math.pow(fMax / fMin, (b + 1) / count);
    let end = Math.min(half, Math.round(f / binHz));
    if (end <= start) end = Math.min(half, start + 1);
    ranges.push([start, end]);
    start = end;
  }
  return { sampleRate, fftSize, ranges };
}

/** Спектр AnalyserNode (дБ на бин) → мощность в каждой полосе. */
export function bandPowers(db: ArrayLike<number>, layout: BandLayout, out: Float64Array): Float64Array {
  for (let i = 0; i < layout.ranges.length; i++) {
    const [a, b] = layout.ranges[i]!;
    let s = 0;
    for (let k = a; k < b; k++) {
      const v = db[k]!;
      if (v > -200) s += Math.pow(10, v / 10); // -Infinity (тишина) и NaN пропускаем
    }
    out[i] = s;
  }
  return out;
}

/**
 * Мощность голоса: из микрофона вычитаются шум и предсказанная музыка, в каждой полосе отдельно.
 * @param music опорный сигнал, уже задержанный и размытый эхом (или null — музыки нет)
 * @param over во сколько раз завысить музыку при вычитании (запас на неточность модели)
 */
export function voicePower(
  mic: ArrayLike<number>,
  noise: ArrayLike<number>,
  music: ArrayLike<number> | null,
  gains: ArrayLike<number> | null,
  over: number,
): number {
  let s = 0;
  for (let b = 0; b < mic.length; b++) {
    let v = mic[b]! - (noise[b] ?? 0);
    if (music && gains) v -= over * (gains[b] ?? 0) * music[b]!;
    if (v > 0) s += v;
  }
  return s;
}

/**
 * История опорного сигнала музыки: размывает его эхом комнаты (экспонента с постоянной τ)
 * и отдаёт значение в любой момент прошлого — так учитывается задержка до микрофона.
 * Одна и та же реализация используется и при калибровке, и в игре.
 */
export class RefHistory {
  private times: number[] = [];
  private values: Float64Array[] = [];
  private readonly state: Float64Array;

  constructor(
    private readonly bands: number,
    private readonly tau: number,
    /** сколько секунд истории хранить */
    private readonly keep = Infinity,
  ) {
    this.state = new Float64Array(bands);
  }

  get length(): number {
    return this.times.length;
  }

  push(t: number, ref: ArrayLike<number>): void {
    const n = this.times.length;
    const last = n ? this.times[n - 1]! : -Infinity;
    if (t <= last) return;
    if (!n || this.tau <= 0) {
      for (let b = 0; b < this.bands; b++) this.state[b] = ref[b] ?? 0;
    } else {
      const k = 1 - Math.exp(-(t - last) / this.tau);
      for (let b = 0; b < this.bands; b++) this.state[b] = this.state[b]! + ((ref[b] ?? 0) - this.state[b]!) * k;
    }
    this.times.push(t);
    this.values.push(Float64Array.from(this.state));
    if (Number.isFinite(this.keep)) {
      let drop = 0;
      while (drop < this.times.length - 2 && t - this.times[drop + 1]! > this.keep) drop++;
      if (drop) {
        this.times.splice(0, drop);
        this.values.splice(0, drop);
      }
    }
  }

  /** Значение в момент t (линейная интерполяция, за краями — крайнее значение). false — истории нет. */
  at(t: number, out: Float64Array): boolean {
    const n = this.times.length;
    if (!n) return false;
    const T = this.times;
    if (t <= T[0]!) {
      out.set(this.values[0]!);
      return true;
    }
    if (t >= T[n - 1]!) {
      out.set(this.values[n - 1]!);
      return true;
    }
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (T[mid]! <= t) lo = mid;
      else hi = mid;
    }
    const w = (t - T[lo]!) / (T[hi]! - T[lo]!);
    const a = this.values[lo]!;
    const b = this.values[hi]!;
    for (let i = 0; i < this.bands; i++) out[i] = a[i]! + (b[i]! - a[i]!) * w;
    return true;
  }
}
