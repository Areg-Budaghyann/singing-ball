/**
 * Ход калибровки: шаги, обратный отсчёт, запись кадров, музыка на шаге «Музыка».
 * Экран вызывает tick() каждый кадр и подписывается на снимок состояния —
 * он меняется примерно раз в секунду, поэтому React не перерисовывается каждый кадр.
 */
import { getAudioContext } from '@/audio/audioContext';
import type { AudioFrame } from '@/audio/dsp';
import { TrackPlayer } from '@/audio/TrackPlayer';
import { CALIBRATION as C } from '@/config/game';
import { clamp } from '@/lib/math';
import type { Calibration, MicProcessing } from '@/types/calibration';
import {
  analyzeNoise,
  backgroundDb,
  calibrateFromRecordings,
  fitMusic,
  measureVoice,
  voiceStepError,
  type MusicResult,
  type NoiseResult,
  type Recording,
  type VoiceResult,
} from './analysis';

export type StepId = 'silence' | 'music' | 'quiet' | 'loud';

export interface StepInfo {
  id: StepId;
  title: string;
  /** крупная надпись — её должно быть видно издалека */
  prompt: string;
  detail: string;
}

const STEP_TEXT: Record<StepId, Omit<StepInfo, 'id'>> = {
  silence: {
    title: 'Тишина',
    prompt: 'Тишина в зале',
    detail: 'Никто не говорит и не поёт — игра слушает шум комнаты.',
  },
  music: {
    title: 'Музыка',
    prompt: 'Молчите — играет музыка',
    detail: 'Игра запоминает, как музыка из динамика звучит у микрофона, чтобы потом её не путать с голосом.',
  },
  quiet: {
    title: 'Тихий голос',
    prompt: 'Пойте тихо',
    detail: 'Протяжное «А-а-а» в микрофон — так тихо, как будете петь в тихих местах. Не шёпотом.',
  },
  loud: {
    title: 'Громкий голос',
    prompt: 'Пойте громко!',
    detail: 'Протяжное «А-а-а» в полный голос, как на припеве.',
  },
};

/** Когда есть музыка, голос записывается под неё — как в игре. */
const WITH_MUSIC: Partial<Record<StepId, string>> = {
  quiet: 'Музыка играет дальше. Пойте под неё протяжное «А-а-а» — так тихо, как будете петь в тихих местах. Не шёпотом.',
  loud: 'Музыка играет дальше. Пойте под неё «А-а-а» в полный голос, как на припеве.',
};

/** Сколько секунд музыки нужно от начала шага «Музыка» до конца калибровки. */
const MUSIC_SPAN = C.seconds.music + C.seconds.quiet + C.seconds.loud + 2 * C.countdown + 1;

export type RunPhase = 'idle' | 'countdown' | 'starting' | 'measure' | 'failed' | 'done';

export interface RunSnapshot {
  phase: RunPhase;
  steps: StepInfo[];
  index: number;
  /** целых секунд до начала замера (отсчёт) или до его конца (замер) */
  count: number;
  error: string;
  /** замечание, которое не останавливает калибровку */
  notice: string;
}

export interface RunOptions {
  /** минус (или плюс) песни для шага «Музыка»; null — шага не будет */
  musicUrl: string | null;
  processing: MicProcessing;
  deviceId: string;
  onDone(cal: Calibration): void;
}

/** Сколько секунд займёт калибровка. */
export function calibrationSeconds(withMusic: boolean): number {
  const s = C.seconds;
  const steps = withMusic ? [s.silence, s.music, s.quiet, s.loud] : [s.silence, s.quiet, s.loud];
  return steps.reduce((acc, x) => acc + x + C.countdown, 0);
}

export class CalibrationRun {
  readonly steps: StepInfo[];
  private index = 0;
  private phase: RunPhase = 'idle';
  private t = 0;
  private frames: AudioFrame[] = [];
  private noise: NoiseResult | null = null;
  private music: MusicResult | null = null;
  private quiet: VoiceResult | null = null;
  private recordings: Partial<Record<StepId, Recording>> = {};
  private player: TrackPlayer | null = null;
  private playerReady: Promise<number> | null = null;
  /** музыка включена и должна играть до конца калибровки */
  private musicOn = false;
  /** откуда в песне начинается фрагмент для калибровки, с */
  private musicFrom = 0;
  private musicStart = 0;
  /** время первого кадра замера по часам AudioContext */
  private measureT0: number | null = null;
  private error = '';
  private notice = '';
  private disposed = false;
  /** ?debug=1 в адресе — замеры каждого шага пишутся в консоль браузера */
  private readonly debug = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');
  private snap: RunSnapshot;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly opts: RunOptions) {
    const ids: StepId[] = opts.musicUrl ? ['silence', 'music', 'quiet', 'loud'] : ['silence', 'quiet', 'loud'];
    this.steps = ids.map(id => ({
      id,
      ...STEP_TEXT[id],
      detail: (opts.musicUrl && WITH_MUSIC[id]) || STEP_TEXT[id].detail,
    }));
    this.snap = this.makeSnap();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): RunSnapshot => this.snap;

  get step(): StepInfo {
    return this.steps[this.index]!;
  }

  /** Доля пройденного замера 0..1 — для полоски прогресса без перерисовки React. */
  get progress(): number {
    if (this.phase === 'measure') return clamp(this.t / this.duration, 0, 1);
    return this.phase === 'done' ? 1 : 0;
  }

  /** Идёт отсчёт или замер. */
  get busy(): boolean {
    return this.phase === 'countdown' || this.phase === 'starting' || this.phase === 'measure';
  }

  private get duration(): number {
    return C.seconds[this.step.id];
  }

  start(): void {
    this.index = 0;
    this.noise = null;
    this.music = null;
    this.quiet = null;
    this.recordings = {};
    this.notice = '';
    this.stopMusic();
    if (this.opts.musicUrl) this.prepareMusic(this.opts.musicUrl); // грузим заранее, пока идёт «Тишина»
    this.beginStep();
  }

  /** Повторить текущий шаг после ошибки. */
  retry(): void {
    if (this.phase !== 'failed') return;
    this.ensureMusic();
    this.beginStep();
  }

  cancel(): void {
    this.stopMusic();
    this.phase = 'idle';
    this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.stopMusic();
    this.listeners.clear();
  }

  tick(dt: number, frame: AudioFrame | null): void {
    if (this.disposed) return;
    if (this.phase === 'countdown') {
      // кадры отсчёта тоже пишем: опорному сигналу музыки нужна история (задержка, эхо)
      if (frame) this.frames.push(frame);
      this.t += dt;
      if (this.t >= C.countdown) {
        if (this.step.id === 'music') void this.startMusic();
        else this.beginMeasure();
      }
    } else if (this.phase === 'starting') {
      if (frame) this.frames.push(frame);
    } else if (this.phase === 'measure') {
      if (frame) {
        this.measureT0 ??= frame.t;
        this.frames.push(frame);
      }
      this.t += dt;
      if (this.t >= this.duration) this.finishStep();
    }
    this.emit();
  }

  // ---------- шаги ----------

  private beginStep(): void {
    this.phase = 'countdown';
    this.t = 0;
    this.error = '';
    this.frames = [];
    this.emit();
  }

  private beginMeasure(): void {
    this.phase = 'measure';
    this.t = 0;
    this.measureT0 = null;
  }

  /**
   * Конец замера. Здесь — быстрая проверка шага, чтобы сразу попросить повторить.
   * Окончательный расчёт — по записям всех шагов вместе (calibrateFromRecordings).
   */
  private finishStep(): void {
    const id = this.step.id;
    const from = id === 'music' ? this.musicStart + C.musicSettle : (this.measureT0 ?? Infinity) + C.settle;
    const rec: Recording = { frames: this.frames, from };

    if (id === 'silence') {
      const use = this.frames.filter(f => f.t >= from);
      if (use.length < 20) return this.fail('Слишком мало данных. Не сворачивайте вкладку во время калибровки.');
      this.noise = analyzeNoise(use);
      this.log(id, { ...this.noise, noise: undefined });
    } else if (id === 'music') {
      const noise = this.noise!;
      this.music = fitMusic(this.frames, noise.noise, from, noise.gateDb);
      this.log(id, { ...this.music, model: this.music.model && { ...this.music.model, gains: undefined } });
      if (this.music.frames < 30) {
        this.notice = 'Музыку не удалось замерить — она не будет вычитаться из микрофона.';
        this.music = null;
        this.stopMusic();
      }
    } else {
      const gate = backgroundDb(this.noise!, this.music);
      const v = measureVoice(this.frames, from, this.noise!.noise, this.music?.model ?? null, gate);
      this.log(id, { ...v, gate });
      const err = voiceStepError(id, v, this.quiet);
      if (err) return this.fail(err);
      if (id === 'quiet') this.quiet = v;
    }
    this.recordings[id] = rec;
    this.next();
  }

  private next(): void {
    if (this.index < this.steps.length - 1) {
      this.index++;
      this.ensureMusic();
      this.beginStep();
      return;
    }
    this.stopMusic();
    const r = this.recordings;
    const { calibration } = calibrateFromRecordings(
      { silence: r.silence!, music: this.music ? (r.music ?? null) : null, quiet: r.quiet!, loud: r.loud! },
      { processing: this.opts.processing, deviceId: this.opts.deviceId },
    );
    this.log('итог', { ...calibration, noise: undefined, music: calibration.music && { ...calibration.music, gains: undefined } });
    this.phase = 'done';
    this.emit();
    this.opts.onDone(calibration);
  }

  private log(step: string, data: unknown): void {
    if (this.debug) console.info(`[калибровка] ${step}: ${JSON.stringify(data, (_, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v))}`);
  }

  private fail(text: string): void {
    this.phase = 'failed';
    this.error = text;
    this.player?.pause(); // пока певец читает подсказку, музыка не нужна
    this.emit();
  }

  // ---------- музыка ----------

  private prepareMusic(url: string): void {
    if (this.playerReady) return;
    this.player = new TrackPlayer();
    this.playerReady = this.player.load({ minusUrl: url });
    this.playerReady.catch(() => {}); // ошибку покажем, когда дойдём до шага
  }

  private async startMusic(): Promise<void> {
    this.phase = 'starting';
    this.t = 0;
    this.emit();
    try {
      if (!this.playerReady && this.opts.musicUrl) this.prepareMusic(this.opts.musicUrl);
      const duration = await this.playerReady!;
      if (this.disposed || this.phase !== 'starting') return this.stopMusic();
      this.musicFrom = duration > MUSIC_SPAN ? Math.min(duration * C.musicFrom, duration - MUSIC_SPAN) : 0;
      await this.player!.play(this.musicFrom);
      if (this.disposed || this.phase !== 'starting') return this.stopMusic();
      this.musicOn = true;
      this.musicStart = getAudioContext().currentTime;
      this.beginMeasure();
      this.emit();
    } catch (e) {
      console.warn(e);
      this.stopMusic();
      if (this.disposed || this.phase !== 'starting') return;
      this.notice = 'Музыку включить не удалось — шаг «Музыка» пропущен, музыка из динамика не будет вычитаться.';
      this.music = null;
      this.next();
    }
  }

  /** Музыка должна играть (шаги с голосом после «Музыки»): продолжить после паузы или начать фрагмент заново. */
  private ensureMusic(): void {
    const p = this.player;
    if (!this.musicOn || !p || p.isPlaying) return;
    (p.ended ? p.play(this.musicFrom) : p.resume()).catch(e => console.warn(e));
  }

  private stopMusic(): void {
    this.player?.dispose();
    this.player = null;
    this.playerReady = null;
    this.musicOn = false;
  }

  // ---------- снимок для React ----------

  private makeSnap(): RunSnapshot {
    const left = this.phase === 'countdown' ? C.countdown - this.t : this.phase === 'measure' ? this.duration - this.t : 0;
    return {
      phase: this.phase,
      steps: this.steps,
      index: this.index,
      count: Math.max(0, Math.ceil(left - 1e-6)),
      error: this.error,
      notice: this.notice,
    };
  }

  private emit(): void {
    const next = this.makeSnap();
    const prev = this.snap;
    if (
      next.phase === prev.phase &&
      next.index === prev.index &&
      next.count === prev.count &&
      next.error === prev.error &&
      next.notice === prev.notice
    ) {
      return;
    }
    this.snap = next;
    for (const fn of this.listeners) fn();
  }
}
