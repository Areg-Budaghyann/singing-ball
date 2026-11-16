/**
 * Связывает всё вместе на время одного забега: песню, звук, микрофон, движок и рендер.
 * React-экран создаёт сессию, подписывается на HUD и уничтожает её при выходе.
 */
import { mic } from '@/audio/MicInput';
import { audioSampler } from '@/audio/sampler';
import { TrackPlayer } from '@/audio/TrackPlayer';
import { voiceMeter } from '@/audio/VoiceMeter';
import type { Difficulty } from '@/config/game';
import { clamp } from '@/lib/math';
import { buildTimeline, songEndTime } from '@/lyrics/parse';
import { lyricViewAt, prerollFor } from '@/lyrics/view';
import { loadSong } from '@/songs/repository';
import type { VocalGuide } from '@/store/appStore';
import type { LoadedSong, SongSummary } from '@/types/song';
import { GameEngine, type EngineEvent, type RunStats } from './engine/GameEngine';
import { CanvasRenderer } from './renderer/CanvasRenderer';

export interface SessionOptions {
  song: SongSummary;
  difficulty: Difficulty;
  practice: boolean;
  tempo: number;
  vocalGuide: VocalGuide;
  seed: number;
  onFinish(stats: RunStats): void;
}

export type SessionPhase = 'loading' | 'countdown' | 'playing' | 'paused' | 'over' | 'error';

export interface HudSnapshot {
  phase: SessionPhase;
  countdown: string;
  score: number;
  combo: number;
  lives: number;
  maxLives: number;
  practice: boolean;
  lyricKey: string;
  lyricText: string;
  lyricSinging: boolean;
  nextText: string;
  progress: number;
  vocalAvailable: boolean;
  vocalOn: boolean;
  micActive: boolean;
  notice: string;
  error: string;
}

const INITIAL_HUD: HudSnapshot = {
  phase: 'loading',
  countdown: '',
  score: 0,
  combo: 0,
  lives: 0,
  maxLives: 0,
  practice: false,
  lyricKey: '',
  lyricText: '',
  lyricSinging: false,
  nextText: '',
  progress: 0,
  vocalAvailable: false,
  vocalOn: false,
  micActive: false,
  notice: '',
  error: '',
};

export class GameSession {
  private engine: GameEngine | null = null;
  private renderer: CanvasRenderer | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly player = new TrackPlayer();
  private loaded: LoadedSong | null = null;
  private raf = 0;
  private lastFrame = 0;
  private paused = false;
  private disposed = false;
  private trackStarted = false;
  private vocalHeld = false;
  private hud: HudSnapshot = INITIAL_HUD;
  private notice = '';
  private noticeUntil = 0;
  private readonly hudListeners = new Set<() => void>();
  private readonly frameListeners = new Set<(fill: number) => void>();

  constructor(private readonly opts: SessionOptions) {}

  // ---------- подписки для React ----------
  subscribe = (fn: () => void): (() => void) => {
    this.hudListeners.add(fn);
    return () => this.hudListeners.delete(fn);
  };

  getHud = (): HudSnapshot => this.hud;

  /** Каждый кадр: прогресс подсветки текущей строки 0..1 (без перерисовки React). */
  onFrame(fn: (fill: number) => void): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  // ---------- жизненный цикл ----------
  attach(canvas: HTMLCanvasElement, container: HTMLElement): void {
    this.renderer = new CanvasRenderer(canvas);
    const fit = () => {
      const r = container.getBoundingClientRect();
      this.renderer?.resize(r.width, r.height);
    };
    fit();
    this.resizeObserver = new ResizeObserver(fit);
    this.resizeObserver.observe(container);
  }

  async init(): Promise<void> {
    try {
      const song = await loadSong(this.opts.song);
      if (this.disposed) return song.release();
      this.loaded = song;

      let duration = 0;
      if (song.minusUrl || song.plusUrl) {
        try {
          duration = await this.player.load({ minusUrl: song.minusUrl, plusUrl: song.plusUrl });
        } catch (e) {
          console.warn(e);
          this.showNotice('Не удалось открыть аудио — играем без музыки, по подсказкам текста.');
        }
        if (this.disposed) return;
      }
      this.player.onEnded = () => this.engine?.state === 'playing' && this.engine.finish(true);

      const lines = buildTimeline(song.lyrics, { duration, offset: song.summary.offset, tempo: this.opts.tempo });
      // минус начинается сразу, а отсчёт «3, 2, 1» идёт поверх вступления и заканчивается на первой строке;
      // тишина перед минусом нужна, только если вступление короче отсчёта
      this.engine = new GameEngine({
        difficulty: this.opts.difficulty,
        practice: this.opts.practice,
        lines,
        endTime: songEndTime(lines, duration) || 30,
        seed: this.opts.seed,
        preroll: prerollFor(lines),
      });
      voiceMeter.reset();
    } catch (e) {
      console.error(e);
      this.setHud({ ...this.hud, phase: 'error', error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }

  start(): void {
    if (this.disposed || !this.engine) return;
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  pause(): void {
    const s = this.engine?.state;
    if (this.paused || (s !== 'countdown' && s !== 'playing')) return;
    this.paused = true;
    this.player.pause();
    this.emitHud();
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    if (this.trackStarted) this.player.resume().catch(() => this.showNotice('Браузер не дал запустить звук.'));
    this.emitHud();
  }

  togglePause(): void {
    if (this.paused) this.resume();
    else this.pause();
  }

  /** Удержание кнопки «Плюс». */
  setVocalHeld(held: boolean): void {
    this.vocalHeld = held;
    this.applyVocalMix();
  }

  /** Запасное управление без микрофона. */
  setHold(held: boolean): void {
    voiceMeter.hold = held;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.renderer?.dispose();
    this.player.dispose();
    this.loaded?.release();
    this.hudListeners.clear();
    this.frameListeners.clear();
    voiceMeter.hold = false;
  }

  // ---------- кадр ----------
  private frame = (now: number): void => {
    if (this.disposed || !this.engine || !this.renderer) return;
    const dt = Math.min(0.05, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const e = this.engine;

    // голос = микрофон − шум комнаты − музыка из динамика (по калибровке)
    const level = voiceMeter.update(dt, audioSampler.read());
    e.setViewUnits(this.renderer.viewUnits);

    if (!this.paused && e.state !== 'over') {
      const trackTime = this.trackStarted && this.player.isPlaying && this.player.currentTime > 0 ? this.player.currentTime : null;
      e.update(dt, level, trackTime);
      for (const ev of e.drainEvents()) this.handle(ev);
      this.player.tick();
    }

    this.renderer.draw(e, level, dt);
    this.emitHud();
    this.raf = requestAnimationFrame(this.frame);
  };

  private handle(ev: EngineEvent): void {
    const e = this.engine!;
    if (ev.type === 'start' && this.player.hasAudio) {
      this.trackStarted = true;
      this.applyVocalMix();
      this.player.play(0).catch(() => this.showNotice('Браузер не дал запустить звук. Поставьте паузу и продолжите.'));
    }
    if (ev.type === 'finish') {
      this.player.pause();
      const stats = e.stats();
      window.setTimeout(() => !this.disposed && this.opts.onFinish(stats), ev.win ? 500 : 900);
    }
  }

  private applyVocalMix(): void {
    const g = this.opts.vocalGuide;
    this.player.setVocalMix(g === 'always' ? 1 : g === 'off' ? 0 : this.vocalHeld ? 1 : 0);
  }

  private showNotice(text: string): void {
    this.notice = text;
    this.noticeUntil = performance.now() + 5000;
    this.emitHud();
  }

  // ---------- HUD ----------
  private emitHud(): void {
    const e = this.engine;
    if (!e) return;
    const t = e.t;
    const view = lyricViewAt(e.lines, t);
    if (view.singing) for (const fn of this.frameListeners) fn(view.fill);

    const phase: SessionPhase = this.paused ? 'paused' : e.state;
    if (this.notice && performance.now() > this.noticeUntil) this.notice = '';

    this.setHud({
      phase,
      countdown: e.state === 'over' ? '' : view.countdown,
      score: e.score,
      combo: e.combo,
      lives: e.lives,
      maxLives: e.diff.lives,
      practice: e.practice,
      lyricKey: view.key,
      lyricText: view.text,
      lyricSinging: view.singing,
      nextText: view.next,
      progress: Math.round(clamp(t / Math.max(1, e.endTime), 0, 1) * 200) / 200,
      vocalAvailable: this.player.canSwitchVocal && this.opts.vocalGuide === 'hold',
      vocalOn: this.player.canSwitchVocal && (this.opts.vocalGuide === 'always' || (this.opts.vocalGuide === 'hold' && this.vocalHeld)),
      micActive: mic.ok,
      notice: this.notice,
      error: '',
    });
  }

  /** Новый объект создаётся только при изменении — так React не перерисовывается каждый кадр. */
  private setHud(next: HudSnapshot): void {
    const prev = this.hud;
    let changed = false;
    for (const k in next) {
      if (next[k as keyof HudSnapshot] !== prev[k as keyof HudSnapshot]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    this.hud = next;
    for (const fn of this.hudListeners) fn();
  }
}
