/**
 * Кадр микрофона → уровень голоса 0..1, который управляет высотой шарика.
 *
 * Из того, что слышит микрофон, по полосам вычитаются шум комнаты и музыка из динамика
 * (по модели из калибровки), остаток — голос. Его громкость в дБ переводится в уровень:
 * calibration.low → 0 (шарик внизу), calibration.high → 1 (под потолком).
 */
import { VOICE } from '@/config/game';
import { clamp } from '@/lib/math';
import type { Calibration } from '@/types/calibration';
import { DB_FLOOR, RefHistory, sum, toDb, voicePower, type AudioFrame } from './dsp';

/** Пока калибровки нет: без вычитания шума и музыки, пороги по умолчанию. */
export const DEFAULT_CALIBRATION: Calibration = {
  version: 2,
  bands: VOICE.bands,
  noise: new Array<number>(VOICE.bands).fill(0),
  music: null,
  gate: DB_FLOOR,
  low: VOICE.defaultLow,
  high: VOICE.defaultHigh,
  createdAt: 0,
};

/** Калибровка подходит к текущим настройкам анализа (старый формат или другое число полос — нет). */
export function isUsableCalibration(c: Calibration | null | undefined): c is Calibration {
  return (
    !!c &&
    c.version === 2 &&
    c.bands === VOICE.bands &&
    Array.isArray(c.noise) &&
    c.noise.length === VOICE.bands &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.high) &&
    (!c.music ||
      (Array.isArray(c.music.gains) && c.music.gains.length === VOICE.bands && Number.isFinite(c.music.over)))
  );
}

export class VoiceMeter {
  private cal: Calibration = DEFAULT_CALIBRATION;
  /** −12…+12 дБ: больше — легче поднять шарик */
  sensitivity = 0;
  /** сглаженная громкость голоса после вычитания шума и музыки, дБ */
  db = DB_FLOOR;
  /** всё, что слышит микрофон в полосе голоса, без вычитаний, дБ */
  micDb = DB_FLOOR;
  level = 0;
  /** запасное управление без микрофона (пробел / касание) */
  hold = false;
  private holdLevel = 0;
  private history: RefHistory | null = null;
  private readonly delayed = new Float64Array(VOICE.bands);

  get calibration(): Calibration {
    return this.cal;
  }

  get calibrated(): boolean {
    return this.cal !== DEFAULT_CALIBRATION;
  }

  setCalibration(c: Calibration | null): void {
    const next = isUsableCalibration(c) ? c : DEFAULT_CALIBRATION;
    if (next === this.cal) return;
    this.cal = next;
    this.history = null;
  }

  /** frame = null — микрофона нет, работаем от hold. */
  update(dt: number, frame: AudioFrame | null): number {
    if (!frame) {
      this.holdLevel = clamp(this.holdLevel + (this.hold ? VOICE.holdRise : -VOICE.holdFall) * dt, 0, 1);
      this.level = this.holdLevel;
      return this.level;
    }
    const cal = this.cal;
    this.micDb = toDb(sum(frame.mic));

    let music: Float64Array | null = null;
    if (cal.music && frame.ref) {
      this.history ??= new RefHistory(VOICE.bands, cal.music.tau, cal.music.delay + 0.5);
      this.history.push(frame.t, frame.ref);
      if (this.history.at(frame.t - cal.music.delay, this.delayed)) music = this.delayed;
    }

    const power = voicePower(frame.mic, cal.noise, music, cal.music?.gains ?? null, cal.music?.over ?? 1);
    const raw = Math.max(toDb(power), cal.low - VOICE.floorBelowLow);
    if (this.db <= DB_FLOOR) this.db = raw;
    else {
      const tau = raw > this.db ? VOICE.attack : VOICE.release;
      this.db += (raw - this.db) * (1 - Math.exp(-dt / tau));
    }
    const high = cal.high - this.sensitivity;
    this.level = clamp((this.db - cal.low) / Math.max(4, high - cal.low), 0, 1);
    return this.level;
  }

  /** Уровень (0..1), который дала бы громкость db — для отметок на шкале. */
  levelFor(db: number): number {
    const high = this.cal.high - this.sensitivity;
    return clamp((db - this.cal.low) / Math.max(4, high - this.cal.low), 0, 1);
  }

  reset(): void {
    this.db = DB_FLOOR;
    this.micDb = DB_FLOOR;
    this.level = 0;
    this.holdLevel = 0;
    this.hold = false;
    this.history = null;
  }
}

export const voiceMeter = new VoiceMeter();
