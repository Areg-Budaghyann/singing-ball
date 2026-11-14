/**
 * Калибровка на смоделированной комнате: шум, музыка из динамика (с задержкой и эхом) и голос.
 * Модель комнаты в тесте написана отдельно от кода игры, поэтому проверяет его по-честному.
 */
import { describe, expect, it } from 'vitest';
import type { AudioFrame } from '@/audio/dsp';
import { VoiceMeter } from '@/audio/VoiceMeter';
import { CALIBRATION, VOICE } from '@/config/game';
import { percentile } from '@/lib/math';
import { createRng } from '@/lib/rng';
import { analyzeNoise, calibrateFromRecordings, fitMusic, voiceStepError } from './analysis';

const FPS = 60;
const DT = 1 / FPS;
const B = VOICE.bands;
const zeros = () => new Float64Array(B);

interface Room {
  noise: number[];
  /** передача музыки от программы до микрофона по полосам */
  gains: number[];
  delayFrames: number;
  tau: number;
  /** насколько гуляет шум от кадра к кадру, доля */
  jitter: number;
}

const ROOM: Room = {
  noise: new Array(B).fill(1e-7), // шум зала ≈ −61 дБ
  gains: [2, 1.6, 1.3, 1, 0.8, 0.6, 0.45, 0.3].map(g => g * 6e-4), // музыка у микрофона громче тихого голоса
  delayFrames: 15, // 250 мс: Bluetooth + 5–6 м по воздуху
  tau: 0.1, // эхо зала
  jitter: 0.6,
};

const VOICE_SHAPE = [0.5, 1, 1.4, 1.2, 1, 0.7, 0.4, 0.2];
const VOICE_NORM = VOICE_SHAPE.reduce((a, b) => a + b, 0);
const dbToPower = (db: number) => Math.pow(10, db / 10);

/** Музыка, которую программа отправляет в динамик: ритм с затуханием, у каждой полосы свой. */
function musicRef(seconds: number, seed: number, beat = 0.375): Float64Array[] {
  const rng = createRng(seed);
  const shape = [3, 2.5, 2, 1.5, 1, 0.7, 0.5, 0.4];
  const env = new Float64Array(B);
  const out: Float64Array[] = [];
  let nextBeat = 0;
  for (let k = 0; k < Math.round(seconds * FPS); k++) {
    const t = k * DT;
    for (let b = 0; b < B; b++) env[b] = env[b]! * Math.exp(-DT / 0.09);
    if (t >= nextBeat) {
      for (let b = 0; b < B; b++) env[b] = env[b]! + rng.range(0.3, 1.5);
      nextBeat += beat;
    }
    out.push(Float64Array.from({ length: B }, (_, b) => 1e-2 * shape[b]! * (0.25 + env[b]! + 0.1 * Math.sin(t * 1.9 + b))));
  }
  return out;
}

/** Что услышит микрофон. refs[k] — что играет программа (null — ничего), voiceDb[k] — голос певца. */
function record(t0: number, refs: (Float64Array | null)[], voiceDb: (k: number) => number | null, seed: number, room = ROOM): AudioFrame[] {
  const rng = createRng(seed);
  const smooth = zeros();
  const past: Float64Array[] = [];
  return refs.map((ref, k) => {
    const r = ref ?? zeros();
    const a = k === 0 || room.tau <= 0 ? 1 : 1 - Math.exp(-DT / room.tau);
    for (let b = 0; b < B; b++) smooth[b] = smooth[b]! + (r[b]! - smooth[b]!) * a;
    past.push(Float64Array.from(smooth));
    const heard = past[k - room.delayFrames] ?? zeros();
    const v = voiceDb(k);
    const mic = Float64Array.from({ length: B }, (_, b) => {
      const noise = room.noise[b]! * (1 + room.jitter * (rng.next() * 2 - 1));
      const voice = v === null ? 0 : (dbToPower(v) * VOICE_SHAPE[b]!) / VOICE_NORM;
      return noise + room.gains[b]! * heard[b]! + voice;
    });
    return { t: t0 + k * DT, mic, ref: Float64Array.from(r), peak: 0.2 };
  });
}

const silent = (n: number) => new Array<Float64Array | null>(n).fill(null);
const frames = (seconds: number) => Math.round(seconds * FPS);

/** Полный проход калибровки, как в CalibrationRun. */
/**
 * Полный проход калибровки по тому же расписанию, что CalibrationRun:
 * тишина; затем музыка играет без перерыва через шаги «Музыка», «Тихий голос», «Громкий голос».
 */
function calibrate(room = ROOM, quietDb = -45, loudDb = -33) {
  const S = CALIBRATION.seconds;
  const cd = CALIBRATION.countdown;
  const T0 = 100;
  const silence = record(T0, silent(frames(cd + S.silence)), () => null, 1, room);

  const T = 110;
  const musicOn = cd + 0.1; // отсчёт, затем музыка запускается
  const quietOn = musicOn + S.music + cd;
  const loudOn = quietOn + S.quiet + cd;
  const end = loudOn + S.loud;
  const sing = (k: number) => {
    const s = k * DT;
    if (s >= quietOn + 0.2 && s < quietOn + S.quiet) return quietDb;
    if (s >= loudOn + 0.2 && s < loudOn + S.loud) return loudDb;
    return null;
  };
  const all = record(T, [...silent(frames(musicOn)), ...musicRef(end - musicOn, 2)], sing, 3, room);
  const slice = (a: number, b: number) => all.filter(f => f.t >= T + a && f.t < T + b);

  const r = calibrateFromRecordings(
    {
      silence: { frames: silence, from: T0 + cd + CALIBRATION.settle },
      music: { frames: slice(0, musicOn + S.music), from: T + musicOn + CALIBRATION.musicSettle },
      quiet: { frames: slice(musicOn + S.music, quietOn + S.quiet), from: T + quietOn + CALIBRATION.settle },
      loud: { frames: slice(quietOn + S.quiet, end), from: T + loudOn + CALIBRATION.settle },
    },
    { now: 0 },
  );
  return { ...r, music: r.music!, cal: r.calibration };
}

describe('калибровка: шум', () => {
  it('находит уровень шума и порог фона рядом с ним', () => {
    const { noise } = calibrate();
    expect(noise.noiseDb).toBeCloseTo(10 * Math.log10(8e-7), 0);
    expect(noise.gateDb).toBeLessThan(noise.noiseDb + 1);
    expect(noise.spreadDb).toBeLessThan(5);
  });
});

describe('калибровка: музыка из динамика', () => {
  it('находит задержку, эхо и передачу по полосам', () => {
    const { music } = calibrate();
    const m = music.model!;
    expect(m).not.toBeNull();
    expect(m.delay).toBeCloseTo(0.25, 1);
    expect(Math.abs(m.delay - 0.25)).toBeLessThanOrEqual(0.02);
    expect(m.tau).toBe(0.1);
    m.gains.forEach((g, b) => expect(Math.abs(g / ROOM.gains[b]! - 1)).toBeLessThan(0.15));
    expect(music.fit).toBeGreaterThan(0.9);
    // музыка гасится сильно: остаток не выше шума зала
    expect(music.musicDb - music.residualDb).toBeGreaterThan(CALIBRATION.musicTargetCut);
  });

  it('если музыку у микрофона не слышно (наушники) — вычитать нечего', () => {
    const { music, cal } = calibrate({ ...ROOM, gains: new Array(B).fill(0) });
    expect(music.model).toBeNull();
    expect(cal.music).toBeNull();
  });

  it('если у микрофона другая музыка — модель это замечает', () => {
    const noise = analyzeNoise(record(0, silent(frames(3)), () => null, 1));
    // программа играет одно, а из динамика звучит другое
    const played = musicRef(8, 2);
    const other = musicRef(8, 99, 0.29); // другая песня — свой темп
    const heard = record(10, other, () => null, 3);
    const mixed = heard.map((f, k) => ({ ...f, ref: Float64Array.from(played[k]!) }));
    const music = fitMusic(mixed, noise.noise, 11, noise.gateDb);
    expect(music.fit).toBeLessThan(0.2);
  });
});

describe('калибровка: голос и итог', () => {
  it('тихий голос ставит шарик низко, громкий — высоко', () => {
    const { quiet, loud, cal } = calibrate();
    expect(quiet.db).toBeCloseTo(-45, 0);
    expect(loud.db).toBeCloseTo(-33, 0);
    expect(quiet.voiced).toBeGreaterThan(0.95);

    const meter = new VoiceMeter();
    meter.setCalibration(cal);
    expect(meter.levelFor(quiet.db)).toBeCloseTo(CALIBRATION.quietTarget, 2);
    expect(meter.levelFor(loud.db)).toBeCloseTo(CALIBRATION.loudTarget, 2);
    expect(cal.metrics!.grade).toBe('good');
  });

  it('тихий голос тонет в шуме — честно говорит, что точность низкая', () => {
    // шум зала ≈ −61 дБ; вычитание шума вытягивает голос даже на его уровне, но не ниже
    const { cal } = calibrate(ROOM, -64, -40);
    expect(cal.low).toBeGreaterThanOrEqual(cal.gate + CALIBRATION.gateMargin - 0.05);
    expect(cal.metrics!.grade).toBe('poor');
    expect(cal.metrics!.issues.some(i => i.level === 'bad' && i.text.includes('запас'))).toBe(true);
  });

  it('маленький диапазон голоса (компрессор на пульте) — предупреждение', () => {
    const { cal } = calibrate(ROOM, -40, -37);
    expect(cal.metrics!.issues.some(i => i.text.includes('компрессор'))).toBe(true);
  });

  it('шаг с голосом не засчитывается, если голоса не слышно или громкий не громче тихого', () => {
    const { quiet } = calibrate();
    expect(voiceStepError('quiet', { ...quiet, voiced: 0.1 })).toMatch(/Не слышу/);
    expect(voiceStepError('loud', { ...quiet, db: quiet.db + 1 }, quiet)).toMatch(/не громче/);
    expect(voiceStepError('loud', { ...quiet, db: quiet.db + 8 }, quiet)).toBeNull();
  });
});

describe('игра после калибровки', () => {
  const { cal } = calibrate();
  const songLen = 12;
  const song = musicRef(songLen, 7); // другой фрагмент музыки, чем на калибровке

  function play(voiceDb: (k: number) => number | null): number[] {
    const meter = new VoiceMeter();
    meter.setCalibration(cal);
    const fr = record(500, song, voiceDb, 11);
    return fr.map(f => meter.update(DT, f)).slice(frames(1.5));
  }

  it('музыка из динамика сама не поднимает шарик', () => {
    const levels = play(() => null);
    expect(Math.max(...levels)).toBeLessThan(0.05);
  });

  it('без вычитания та же музыка подняла бы шарик', () => {
    const meter = new VoiceMeter();
    meter.setCalibration({ ...cal, music: null });
    const fr = record(500, song, () => null, 11);
    const levels = fr.map(f => meter.update(DT, f)).slice(frames(1.5));
    expect(percentile(levels, 0.5)).toBeGreaterThan(0.2);
  });

  it('тихий и громкий голос поверх музыки ставят шарик туда же, что и на калибровке', () => {
    const quiet = play(() => -45);
    const loud = play(() => -33);
    expect(percentile(quiet, 0.5)).toBeCloseTo(CALIBRATION.quietTarget, 1);
    expect(percentile(loud, 0.5)).toBeGreaterThan(0.8);
  });
});
