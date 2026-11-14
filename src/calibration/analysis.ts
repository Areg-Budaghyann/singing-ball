/**
 * Расчёт калибровки по записанным кадрам. Чистые функции — их проверяют тесты.
 *
 * Шаги: тишина (шум комнаты) → музыка из динамика (как она доходит до микрофона) →
 * тихий голос → громкий голос. Из этого получается:
 *  - шум по полосам — вычитается из микрофона;
 *  - модель музыки (задержка, эхо, передача по полосам) — предсказанная музыка тоже вычитается;
 *  - фон (gate) — что остаётся от шума и музыки после вычитания: всё тише считается тишиной;
 *  - low/high — громкости, при которых шарик внизу и наверху. Подбираются так, чтобы тихий голос
 *    ставил шарик на CALIBRATION.quietTarget, а громкий — на CALIBRATION.loudTarget.
 */
import { DB_FLOOR, RefHistory, sum, toDb, voicePower, type AudioFrame } from '@/audio/dsp';
import { CALIBRATION as C, VOICE } from '@/config/game';
import { clamp, percentile } from '@/lib/math';
import type {
  Calibration,
  CalibrationGrade,
  CalibrationIssue,
  CalibrationMetrics,
  MicProcessing,
  MusicModel,
} from '@/types/calibration';

const B = VOICE.bands;
const round1 = (x: number) => Math.round(x * 10) / 10;
const fmt = (x: number) => String(Math.round(x));

/** Среднее без самых громких кадров (кашель, хлопок, стук). */
function trimmedMean(values: readonly number[], trimTop: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const keep = Math.max(1, Math.round(s.length * (1 - trimTop)));
  let acc = 0;
  for (let i = 0; i < keep; i++) acc += s[i]!;
  return acc / keep;
}

// ---------- тишина ----------

export interface NoiseResult {
  /** мощность шума по полосам */
  noise: number[];
  noiseDb: number;
  /** верхняя граница того, что остаётся от шума после вычитания */
  gateDb: number;
  /** насколько шум менялся (P90 − P10), дБ: большой разброс — кто-то говорил или стучал */
  spreadDb: number;
  frames: number;
}

export function analyzeNoise(frames: readonly AudioFrame[]): NoiseResult {
  const noise = Array.from({ length: B }, (_, b) => trimmedMean(frames.map(f => f.mic[b] ?? 0), 0.1));
  const levels = frames.map(f => toDb(sum(f.mic)));
  const residual = frames.map(f => toDb(voicePower(f.mic, noise, null, null, 1)));
  return {
    noise,
    noiseDb: toDb(sum(noise)),
    gateDb: percentile(residual, C.gatePercentile, DB_FLOOR),
    spreadDb: percentile(levels, 0.9, DB_FLOOR) - percentile(levels, 0.1, DB_FLOOR),
    frames: frames.length,
  };
}

// ---------- музыка ----------

export interface MusicResult {
  /** null — музыку у микрофона не слышно (наушники, другой динамик), вычитать нечего */
  model: MusicModel | null;
  /** громкие места музыки у микрофона, дБ */
  musicDb: number;
  /** что остаётся от музыки после вычитания, дБ */
  residualDb: number;
  /** насколько модель объясняет музыку у микрофона, 0..1 */
  fit: number;
  frames: number;
}

/**
 * Лучшие коэффициенты передачи по полосам для данного опорного сигнала (метод наименьших квадратов).
 * score — доля изменчивости сигнала у микрофона, которую модель не объяснила (0 — идеально).
 * @param syy сумма квадратов сигнала у микрофона по полосам
 * @param sst то же, но за вычетом среднего — по ней нормируется ошибка, чтобы каждая полоса весила одинаково
 */
function fitGains(X: readonly Float64Array[], Y: readonly Float64Array[], syy: readonly number[], sst: readonly number[]) {
  const sxx = new Array<number>(B).fill(0);
  const sxy = new Array<number>(B).fill(0);
  for (let k = 0; k < X.length; k++) {
    const x = X[k]!;
    const y = Y[k]!;
    for (let b = 0; b < B; b++) {
      sxx[b] = sxx[b]! + x[b]! * x[b]!;
      sxy[b] = sxy[b]! + x[b]! * y[b]!;
    }
  }
  const maxSxx = Math.max(...sxx);
  const gains = new Array<number>(B);
  let score = 0;
  let used = 0;
  for (let b = 0; b < B; b++) {
    if (syy[b]! <= 0) {
      gains[b] = 0; // у микрофона в этой полосе ничего нет
      continue;
    }
    const scored = sst[b]! > syy[b]! * 1e-9;
    if (scored) used++;
    if (sxx[b]! <= 0 || sxx[b]! < maxSxx * 1e-6) {
      gains[b] = NaN; // в музыке нет этой полосы — коэффициент возьмём от соседей
      if (scored) score += 1;
      continue;
    }
    const g = Math.max(0, sxy[b]! / sxx[b]!);
    gains[b] = g;
    if (scored) score += Math.max(0, syy[b]! - 2 * g * sxy[b]! + g * g * sxx[b]!) / sst[b]!;
  }
  return { gains, score: used ? score / used : 1 };
}

function buildHistory(frames: readonly AudioFrame[], tau: number): RefHistory {
  const h = new RefHistory(B, tau);
  for (const f of frames) if (f.ref) h.push(f.t, f.ref);
  return h;
}

/**
 * Подбирает задержку, эхо и передачу по полосам так, чтобы опорный сигнал лучше всего
 * объяснял то, что слышит микрофон, пока играет музыка и все молчат.
 * @param from с какого момента (часы AudioContext) учитывать кадры
 * @param gateDb фон после шага «Тишина»
 */
export function fitMusic(frames: readonly AudioFrame[], noise: readonly number[], from: number, gateDb: number): MusicResult {
  const fit = frames.filter(f => f.t >= from && f.ref);
  const Y = fit.map(f => Float64Array.from({ length: B }, (_, b) => Math.max(0, f.mic[b]! - (noise[b] ?? 0))));
  const musicDb = percentile(
    Y.map(y => toDb(sum(y))),
    0.9,
    DB_FLOOR,
  );
  const none: MusicResult = { model: null, musicDb, residualDb: DB_FLOOR, fit: 0, frames: fit.length };
  if (fit.length < 30 || musicDb < gateDb + C.voicedMargin) return none;

  const syy = Array.from({ length: B }, (_, b) => Y.reduce((acc, y) => acc + y[b]! * y[b]!, 0));
  const sst = Array.from({ length: B }, (_, b) => {
    const mean = Y.reduce((acc, y) => acc + y[b]!, 0) / Y.length;
    return Y.reduce((acc, y) => acc + (y[b]! - mean) ** 2, 0);
  });
  const X = fit.map(() => new Float64Array(B));
  const steps = Math.round(C.maxDelay / C.delayStep);
  let best = { score: Infinity, delay: 0, tau: 0, gains: new Array<number>(B).fill(0) };
  for (const tau of C.taus) {
    const hist = buildHistory(frames, tau);
    for (let s = 0; s <= steps; s++) {
      const delay = s * C.delayStep;
      for (let k = 0; k < fit.length; k++) hist.at(fit[k]!.t - delay, X[k]!);
      const r = fitGains(X, Y, syy, sst);
      if (r.score < best.score) best = { ...r, delay, tau };
    }
  }

  const valid = best.gains.filter(Number.isFinite);
  const fallback = percentile(valid, 0.5, 0);
  const gains = best.gains.map(g => (Number.isFinite(g) ? g : fallback));
  const delay = Math.round(best.delay * 1000) / 1000;

  // Предварительный запас — наименьший, при котором музыка гасится на musicTargetCut дБ.
  // Окончательный подбирается по тихому голосу (tuneOverSubtraction), когда он будет записан.
  const model: MusicModel = { delay, tau: best.tau, gains, over: C.overSubtract[C.overSubtract.length - 1]! };
  let residualDb = musicResidualDb(frames, from, noise, model);
  for (const over of C.overSubtract) {
    const r = musicResidualDb(frames, from, noise, { ...model, over });
    if (musicDb - r >= C.musicTargetCut) {
      model.over = over;
      residualDb = r;
      break;
    }
  }

  return { model, musicDb, residualDb, fit: clamp(1 - best.score, 0, 1), frames: fit.length };
}

/** Что остаётся от музыки после вычитания по модели — ровно так, как будет в игре (верхний перцентиль), дБ. */
export function musicResidualDb(frames: readonly AudioFrame[], from: number, noise: readonly number[], model: MusicModel): number {
  const hist = buildHistory(frames, model.tau);
  const x = new Float64Array(B);
  const levels: number[] = [];
  for (const f of frames) {
    if (f.t < from || !f.ref) continue;
    hist.at(f.t - model.delay, x);
    levels.push(toDb(voicePower(f.mic, noise, x, model.gains, model.over)));
  }
  return percentile(levels, C.gatePercentile, DB_FLOOR);
}

// ---------- голос ----------

export interface VoiceResult {
  /**
   * Типичная громкость голоса — медиана всех кадров замера, дБ. Именно её увидит измеритель в игре:
   * если отбрасывать кадры, где голос заглушила музыка, оценка завысится и шарик в игре сядет ниже цели.
   */
  db: number;
  /** доля времени, когда голос был слышен над фоном */
  voiced: number;
  /** насколько громкость гуляла (P90 − P10), дБ */
  spreadDb: number;
  /** доля кадров с перегрузом микрофона */
  clipped: number;
  frames: number;
}

export function measureVoice(
  frames: readonly AudioFrame[],
  from: number,
  noise: readonly number[],
  music: MusicModel | null,
  gateDb: number,
): VoiceResult {
  const hist = music ? buildHistory(frames, music.tau) : null;
  const x = new Float64Array(B);
  const use = frames.filter(f => f.t >= from);
  const levels = use.map(f => {
    const m = hist && music && hist.at(f.t - music.delay, x) ? x : null;
    return toDb(voicePower(f.mic, noise, m, music?.gains ?? null, music?.over ?? 1));
  });
  const voiced = levels.filter(l => l > gateDb + C.voicedMargin);
  return {
    db: percentile(levels, 0.5, DB_FLOOR),
    voiced: use.length ? voiced.length / use.length : 0,
    spreadDb: voiced.length ? percentile(voiced, 0.9, 0) - percentile(voiced, 0.1, 0) : 0,
    clipped: use.length ? use.filter(f => f.peak >= 0.98).length / use.length : 0,
    frames: use.length,
  };
}

/** Фон, над которым должен быть слышен голос: шум комнаты и остаток музыки. */
export function backgroundDb(noise: NoiseResult, music: MusicResult | null): number {
  return Math.max(noise.gateDb, music?.model ? music.residualDb : DB_FLOOR);
}

/** Проверка шага с голосом: null — можно идти дальше, иначе — что сказать певцу. */
export function voiceStepError(step: 'quiet' | 'loud', v: VoiceResult, quiet?: VoiceResult | null): string | null {
  if (v.frames < 20) return 'Слишком мало данных. Не сворачивайте вкладку во время калибровки.';
  if (v.voiced < C.minVoiced) {
    return step === 'quiet'
      ? 'Не слышу голос. Пойте чуть громче — или прибавьте громкость микрофона певца на динамике.'
      : 'Не слышу громкий голос. Пойте в полный голос — или прибавьте громкость микрофона певца на динамике.';
  }
  if (step === 'loud' && quiet && v.db < quiet.db + 2) {
    return `Громкий голос получился не громче тихого (разница ${fmt(v.db - quiet.db)} дБ). Повторите: в полный голос, как на припеве.`;
  }
  return null;
}

// ---------- итог ----------

export interface CalibrationInput {
  noise: NoiseResult;
  /** null — шаг «Музыка» не проводился (у песни нет аудио) */
  music: MusicResult | null;
  quiet: VoiceResult;
  loud: VoiceResult;
  processing?: MicProcessing;
  deviceId?: string;
  now?: number;
}

/** Кадры одного шага и момент, с которого их учитывать. */
export interface Recording {
  frames: readonly AudioFrame[];
  from: number;
}

export interface Recordings {
  silence: Recording;
  /** null — шаг «Музыка» не проводился */
  music: Recording | null;
  /** тихий и громкий голос пишутся, пока играет музыка (если она есть) — как в игре */
  quiet: Recording;
  loud: Recording;
}

export interface CalibrationResult {
  calibration: Calibration;
  noise: NoiseResult;
  music: MusicResult | null;
  quiet: VoiceResult;
  loud: VoiceResult;
}

/**
 * Запас при вычитании музыки, при котором тихий голос (спетый под музыку) дальше всего от фона.
 * Маленький запас — остаток музыки громче; большой — голос занижается. Выбираем по реальным записям.
 */
export function tuneOverSubtraction(music: MusicResult, musicRec: Recording, quietRec: Recording, noise: NoiseResult): MusicResult {
  if (!music.model) return music;
  let best: { over: number; residualDb: number; margin: number } | null = null;
  for (const over of C.overSubtract) {
    const model = { ...music.model, over };
    const residualDb = musicResidualDb(musicRec.frames, musicRec.from, noise.noise, model);
    const gate = Math.max(noise.gateDb, residualDb);
    const quiet = measureVoice(quietRec.frames, quietRec.from, noise.noise, model, gate);
    const margin = quiet.db - gate;
    // меньший запас меньше искажает голос — больший берём, только если он заметно лучше
    if (!best || margin > best.margin + 0.5) best = { over, residualDb, margin };
  }
  return best ? { ...music, model: { ...music.model, over: best.over }, residualDb: best.residualDb } : music;
}

/** Полный расчёт калибровки по записям всех шагов. */
export function calibrateFromRecordings(
  rec: Recordings,
  extra: Pick<CalibrationInput, 'processing' | 'deviceId' | 'now'> = {},
): CalibrationResult {
  const noise = analyzeNoise(rec.silence.frames.filter(f => f.t >= rec.silence.from));
  let music = rec.music ? fitMusic(rec.music.frames, noise.noise, rec.music.from, noise.gateDb) : null;
  if (music && rec.music) music = tuneOverSubtraction(music, rec.music, rec.quiet, noise);
  const gate = backgroundDb(noise, music);
  const model = music?.model ?? null;
  const quiet = measureVoice(rec.quiet.frames, rec.quiet.from, noise.noise, model, gate);
  const loud = measureVoice(rec.loud.frames, rec.loud.from, noise.noise, model, gate);
  const calibration = buildCalibration({ noise, music, quiet, loud, ...extra });
  return { calibration, noise, music, quiet, loud };
}

export function buildCalibration(input: CalibrationInput): Calibration {
  const { noise, music, quiet, loud } = input;
  const gate = backgroundDb(noise, music);
  const span = Math.max(loud.db - quiet.db, VOICE.minRange) / (C.loudTarget - C.quietTarget);
  const low = Math.max(quiet.db - C.quietTarget * span, gate + C.gateMargin);
  const high = Math.max(quiet.db + (1 - C.quietTarget) * span, low + VOICE.minRange);
  return {
    version: 2,
    bands: B,
    noise: [...noise.noise],
    music: music?.model ?? null,
    gate: round1(gate),
    low: round1(low),
    high: round1(high),
    deviceId: input.deviceId || undefined,
    createdAt: input.now ?? Date.now(),
    metrics: assess(input, gate),
  };
}

function assess(input: CalibrationInput, gate: number): CalibrationMetrics {
  const { noise, music, quiet, loud, processing } = input;
  const issues: CalibrationIssue[] = [];
  const margin = quiet.db - gate;
  const range = loud.db - quiet.db;
  const model = music?.model ?? null;

  const forced = [
    processing?.autoGainControl && 'автоусиление',
    processing?.noiseSuppression && 'шумоподавление',
    processing?.echoCancellation && 'эхоподавление',
  ].filter(Boolean);
  if (forced.length) {
    issues.push({
      level: 'warn',
      text: `Браузер не дал выключить ${forced.join(', ')} микрофона — громкость может «плавать». Точнее всего работает Chrome или Edge на компьютере.`,
    });
  }

  if (margin < 5) {
    issues.push({
      level: 'bad',
      text: `Тихий голос почти не отличается от фона: запас ${fmt(margin)} дБ. Прибавьте громкость микрофона певца на динамике${model ? ' или убавьте музыку' : ''}, либо поставьте устройство ближе к динамику.`,
    });
  } else if (margin < 10) {
    issues.push({ level: 'warn', text: `Запас тихого голоса над фоном небольшой (${fmt(margin)} дБ): в тихих местах шарик может проваливаться вниз.` });
  }

  if (range < 6) {
    issues.push({
      level: 'bad',
      text: `Тихий и громкий голос различаются всего на ${fmt(range)} дБ. Если на пульте или караоке-системе включены компрессор или «авто-громкость» микрофона — выключите их и повторите.`,
    });
  } else if (range < 10) {
    issues.push({
      level: 'warn',
      text: `Диапазон голоса ${fmt(range)} дБ — управление будет чувствительным. Если шарик дёргается, откалибруйте заново: тихо — тише, громко — громче.`,
    });
  }

  if (music && model) {
    // В гулком зале совпадение 0.3–0.5 — норма, вычитание всё равно работает (проверено в браузере).
    // Почти нулевое совпадение при громкой музыке — признак того, что у микрофона другая музыка.
    if (music.fit < 0.2 && music.musicDb - noise.gateDb > 10) {
      issues.push({
        level: 'warn',
        text: 'Музыка у микрофона почти не совпадает с тем, что играет программа. Возможно, музыка идёт из другого источника или динамик сам сильно меняет звук (эквалайзер, компрессор).',
      });
    } else if (music.musicDb - music.residualDb < 6) {
      issues.push({
        level: 'warn',
        text: `Музыку удаётся вычесть только на ${fmt(music.musicDb - music.residualDb)} дБ — в громких местах песни шарик может подниматься сам.`,
      });
    }
  }

  if (loud.clipped > 0.02) {
    issues.push({ level: 'warn', text: 'На громком голосе микрофон перегружается — убавьте громкость динамика или отодвиньте устройство.' });
  }
  if (quiet.voiced < 0.6 || loud.voiced < 0.6) {
    issues.push({ level: 'warn', text: 'Голос прерывался. На калибровке тяните один звук ровно, без пауз.' });
  }
  if (quiet.spreadDb > 12 || loud.spreadDb > 12) {
    issues.push({ level: 'warn', text: 'Громкость голоса сильно гуляла во время замера — пойте ровнее.' });
  }
  if (noise.spreadDb > 10) {
    issues.push({ level: 'warn', text: 'Во время тишины был посторонний шум. Если в зале всегда шумно — это нормально, иначе лучше повторить.' });
  }

  const grade: CalibrationGrade = issues.some(i => i.level === 'bad') ? 'poor' : issues.length ? 'ok' : 'good';
  return {
    noiseDb: round1(noise.noiseDb),
    gateDb: round1(gate),
    musicDb: music ? round1(music.musicDb) : null,
    musicResidualDb: model && music ? round1(music.residualDb) : null,
    musicDelayMs: model ? Math.round(model.delay * 1000) : null,
    musicFit: model && music ? Math.round(music.fit * 100) / 100 : null,
    quietDb: round1(quiet.db),
    loudDb: round1(loud.db),
    grade,
    issues,
  };
}
