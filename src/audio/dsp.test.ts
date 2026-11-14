import { describe, expect, it } from 'vitest';
import { VOICE } from '@/config/game';
import { bandPowers, DB_FLOOR, makeBandLayout, RefHistory, toDb, voicePower } from './dsp';

describe('полосы частот', () => {
  it('делят полосу голоса на соседние непустые полосы', () => {
    for (const sr of [44100, 48000]) {
      const layout = makeBandLayout(sr, VOICE.fftSize);
      expect(layout.ranges).toHaveLength(VOICE.bands);
      const binHz = sr / VOICE.fftSize;
      expect(layout.ranges[0]![0] * binHz).toBeCloseTo(VOICE.bandMin, -1.5);
      expect(layout.ranges[VOICE.bands - 1]![1] * binHz).toBeCloseTo(VOICE.bandMax, -1.5);
      layout.ranges.forEach(([a, b], i) => {
        expect(b).toBeGreaterThan(a);
        if (i) expect(a).toBe(layout.ranges[i - 1]![1]);
      });
    }
  });

  it('спектр в дБ → мощность по полосам, тишина (-Infinity) не ломает сумму', () => {
    const layout = makeBandLayout(48000, VOICE.fftSize);
    const db = new Float32Array(VOICE.fftSize / 2).fill(-Infinity);
    const [a] = layout.ranges[3]!;
    db[a] = 0; // 0 дБ → мощность 1
    db[a + 1] = -10; // → 0.1
    const p = bandPowers(db, layout, new Float64Array(VOICE.bands));
    expect(p[3]).toBeCloseTo(1.1, 6);
    expect(p[0]).toBe(0);
    expect(toDb(0)).toBe(DB_FLOOR);
  });
});

describe('вычитание шума и музыки', () => {
  it('голос = микрофон − шум − музыка, по полосам и не меньше нуля', () => {
    const mic = [10, 5, 1];
    const noise = [1, 1, 1];
    const music = [2, 10, 0];
    const gains = [2, 1, 1];
    // полоса 0: 10−1−4 = 5; полоса 1: 5−1−10 < 0 → 0; полоса 2: 1−1 = 0
    expect(voicePower(mic, noise, music, gains, 1)).toBeCloseTo(5);
    expect(voicePower(mic, noise, null, null, 1)).toBeCloseTo(9 + 4);
    expect(voicePower(mic, noise, music, gains, 1.5)).toBeCloseTo(3);
  });
});

describe('история опорного сигнала', () => {
  it('без эха отдаёт значение с задержкой и интерполирует между кадрами', () => {
    const h = new RefHistory(1, 0);
    for (let k = 0; k <= 100; k++) h.push(k * 0.01, [k]);
    const out = new Float64Array(1);
    h.at(0.5 - 0.2, out);
    expect(out[0]).toBeCloseTo(30, 6);
    h.at(0.305, out);
    expect(out[0]).toBeCloseTo(30.5, 6);
    h.at(-5, out); // раньше истории — первое значение
    expect(out[0]).toBe(0);
  });

  it('эхо размывает скачок по экспоненте с постоянной τ', () => {
    const tau = 0.1;
    const h = new RefHistory(1, tau);
    h.push(0, [0]);
    for (let k = 1; k <= 60; k++) h.push(k / 60, [1]);
    const out = new Float64Array(1);
    h.at(tau, out);
    expect(out[0]).toBeCloseTo(1 - Math.exp(-1), 2);
  });

  it('хранит не больше, чем просили', () => {
    const h = new RefHistory(1, 0, 0.5);
    for (let k = 0; k < 600; k++) h.push(k / 60, [k]);
    expect(h.length).toBeLessThan(40);
  });
});
