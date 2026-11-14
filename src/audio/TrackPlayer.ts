/**
 * Проигрывает минус и плюс синхронно и плавно переключается между ними.
 * mix = 0 — звучит минус, mix = 1 — плюс (с голосом исполнителя).
 * Если есть только одна дорожка — играет она, переключение недоступно.
 */
import { getAudioContext, getMusicBus, resumeAudio } from './audioContext';

export interface TrackSources {
  minusUrl?: string;
  plusUrl?: string;
}

interface Channel {
  el: HTMLAudioElement;
  gain: GainNode;
  source: MediaElementAudioSourceNode;
}

const LOAD_TIMEOUT_MS = 20000;
const DRIFT_LIMIT = 0.06;

function loadElement(url: string): Promise<HTMLAudioElement> {
  return new Promise((resolve, reject) => {
    const el = new Audio();
    el.preload = 'auto';
    const timer = window.setTimeout(() => fail(new Error('аудио грузится слишком долго')), LOAD_TIMEOUT_MS);
    const done = () => {
      cleanup();
      resolve(el);
    };
    const fail = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onError = () => fail(new Error('браузер не смог открыть аудиофайл'));
    const cleanup = () => {
      window.clearTimeout(timer);
      el.removeEventListener('loadedmetadata', done);
      el.removeEventListener('error', onError);
    };
    el.addEventListener('loadedmetadata', done);
    el.addEventListener('error', onError);
    el.src = url;
    el.load();
  });
}

export class TrackPlayer {
  private main: Channel | null = null;
  private vocal: Channel | null = null;
  private mix = 0;
  private started = false;
  duration = 0;
  onEnded: (() => void) | null = null;

  get hasAudio(): boolean {
    return this.main !== null;
  }

  /** Можно ли переключаться на плюс (есть и минус, и плюс). */
  get canSwitchVocal(): boolean {
    return this.vocal !== null;
  }

  get currentTime(): number {
    return this.main?.el.currentTime ?? 0;
  }

  get isPlaying(): boolean {
    return !!this.main && !this.main.el.paused && !this.main.el.ended;
  }

  get ended(): boolean {
    return !!this.main?.el.ended;
  }

  /** Загружает дорожки, возвращает длительность в секундах (0 — аудио нет). */
  async load(src: TrackSources): Promise<number> {
    this.dispose();
    const mainUrl = src.minusUrl ?? src.plusUrl;
    if (!mainUrl) return 0;
    const vocalUrl = src.minusUrl && src.plusUrl ? src.plusUrl : undefined;
    const [mainEl, vocalEl] = await Promise.all([loadElement(mainUrl), vocalUrl ? loadElement(vocalUrl) : null]);
    this.main = this.connect(mainEl, 1);
    this.vocal = vocalEl ? this.connect(vocalEl, 0) : null;
    mainEl.addEventListener('ended', () => this.onEnded?.());
    this.duration = Number.isFinite(mainEl.duration) ? mainEl.duration : 0;
    return this.duration;
  }

  private connect(el: HTMLAudioElement, gainValue: number): Channel {
    const ctx = getAudioContext();
    const source = ctx.createMediaElementSource(el);
    const gain = ctx.createGain();
    gain.gain.value = gainValue;
    // через общую шину: игра знает, что именно звучит из динамика, и вычитает это из микрофона
    source.connect(gain).connect(getMusicBus().input);
    return { el, gain, source };
  }

  async play(from = 0): Promise<void> {
    if (!this.main) return;
    await resumeAudio();
    for (const ch of [this.main, this.vocal]) if (ch) ch.el.currentTime = from;
    this.started = true;
    await Promise.all([this.main.el.play(), this.vocal?.el.play()]);
  }

  pause(): void {
    this.main?.el.pause();
    this.vocal?.el.pause();
  }

  async resume(): Promise<void> {
    if (!this.main || !this.started || this.main.el.ended) return;
    await resumeAudio();
    if (this.vocal) this.vocal.el.currentTime = this.main.el.currentTime;
    await Promise.all([this.main.el.play(), this.vocal?.el.play()]);
  }

  /** 0 — минус, 1 — плюс. Переход плавный (~150 мс). */
  setVocalMix(target: number): void {
    const v = Math.max(0, Math.min(1, target));
    if (!this.vocal || !this.main || v === this.mix) return;
    this.mix = v;
    const now = getAudioContext().currentTime;
    this.main.gain.gain.setTargetAtTime(1 - v, now, 0.05);
    this.vocal.gain.gain.setTargetAtTime(v, now, 0.05);
  }

  /** Вызывайте каждый кадр: подтягивает плюс к минусу, если они разошлись. */
  tick(): void {
    if (!this.main || !this.vocal || this.main.el.paused) return;
    if (Math.abs(this.vocal.el.currentTime - this.main.el.currentTime) > DRIFT_LIMIT) {
      this.vocal.el.currentTime = this.main.el.currentTime;
    }
  }

  dispose(): void {
    for (const ch of [this.main, this.vocal]) {
      if (!ch) continue;
      ch.el.pause();
      ch.source.disconnect();
      ch.gain.disconnect();
      ch.el.removeAttribute('src');
      ch.el.load();
    }
    this.main = null;
    this.vocal = null;
    this.mix = 0;
    this.started = false;
    this.duration = 0;
  }
}
