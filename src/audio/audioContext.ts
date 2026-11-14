/** Один общий AudioContext на всё приложение: и для микрофона, и для минуса с плюсом. */
import { VOICE } from '@/config/game';

let ctx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!ctx) {
    const Ctor =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error('Web Audio не поддерживается этим браузером');
    ctx = new Ctor();
  }
  return ctx;
}

/** Браузеры запускают звук только после действия пользователя — вызывайте из обработчиков кликов. */
export async function resumeAudio(): Promise<void> {
  const c = getAudioContext();
  if (c.state === 'suspended') await c.resume();
}

export interface MusicBus {
  /** сюда подключается вся музыка игры (минус и плюс) */
  input: GainNode;
  /** опорный сигнал: ровно то, что уходит в динамик, — по нему музыка вычитается из микрофона */
  analyser: AnalyserNode;
}

let bus: MusicBus | null = null;

/** Общая шина музыки. Создаётся при первом обращении. */
export function getMusicBus(): MusicBus {
  if (!bus) {
    const c = getAudioContext();
    const input = c.createGain();
    const analyser = c.createAnalyser();
    analyser.fftSize = VOICE.fftSize;
    analyser.smoothingTimeConstant = 0;
    const mute = c.createGain();
    mute.gain.value = 0; // анализатор должен доходить до выхода, иначе Safari его не обрабатывает
    input.connect(c.destination);
    input.connect(analyser);
    analyser.connect(mute);
    mute.connect(c.destination);
    bus = { input, analyser };
  }
  return bus;
}

/** Шина, если она уже есть (не создаёт её). */
export function peekMusicBus(): MusicBus | null {
  return bus;
}
