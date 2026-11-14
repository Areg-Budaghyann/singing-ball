/** Микрофон → анализатор спектра. Один экземпляр на приложение (mic). */
import { VOICE } from '@/config/game';
import type { MicProcessing } from '@/types/calibration';
import { getAudioContext, resumeAudio } from './audioContext';

function describeError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Доступ к микрофону запрещён. Разрешите его в настройках сайта в браузере и попробуйте снова.';
  if (name === 'NotFoundError') return 'Микрофон не найден. Подключите его и попробуйте снова.';
  if (name === 'NotReadableError') return 'Микрофон занят другим приложением. Закройте его и попробуйте снова.';
  const msg = e instanceof Error ? e.message : String(e);
  return `Микрофон недоступен: ${msg}.`;
}

export class MicInput {
  ok = false;
  error = '';
  /** какая обработка браузера осталась включённой, хотя мы просили её выключить */
  processing: MicProcessing = {};
  deviceId = '';
  label = '';
  private node: AnalyserNode | null = null;
  private stream: MediaStream | null = null;
  private pending: Promise<boolean> | null = null;

  get analyser(): AnalyserNode | null {
    return this.node;
  }

  /** Запрашивает доступ. Повторные вызовы безопасны. */
  start(): Promise<boolean> {
    if (this.ok) return Promise.resolve(true);
    if (!this.pending) this.pending = this.open().finally(() => (this.pending = null));
    return this.pending;
  }

  private async open(): Promise<boolean> {
    try {
      const ctx = getAudioContext(); // создаём до await, пока действует клик пользователя
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error('браузер не даёт доступ к микрофону на этой странице — откройте её по https или с localhost');
      this.stream = await navigator.mediaDevices.getUserMedia({
        // Вся обработка выключена. Автоусиление само выравнивает громкость — управление теряет смысл.
        // Шумо- и эхоподавление «съедают» голос, когда играет музыка, и громкость начинает прыгать.
        // Шум и музыку игра вычитает сама — по калибровке.
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
      await resumeAudio();
      const track = this.stream.getAudioTracks()[0];
      const s = track?.getSettings() ?? {};
      this.processing = {
        echoCancellation: s.echoCancellation === true,
        noiseSuppression: s.noiseSuppression === true,
        autoGainControl: s.autoGainControl === true,
      };
      this.deviceId = s.deviceId ?? '';
      this.label = track?.label ?? '';

      const src = ctx.createMediaStreamSource(this.stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = VOICE.fftSize;
      analyser.smoothingTimeConstant = 0; // сглаживаем сами, по времени, а не по кадрам анализатора
      const mute = ctx.createGain();
      mute.gain.value = 0; // граф должен доходить до выхода, иначе Safari его не обрабатывает
      src.connect(analyser);
      analyser.connect(mute);
      mute.connect(ctx.destination);
      this.node = analyser;
      this.ok = true;
      this.error = '';
      return true;
    } catch (e) {
      this.ok = false;
      this.error = describeError(e);
      return false;
    }
  }

  stop(): void {
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.node = null;
    this.ok = false;
  }
}

export const mic = new MicInput();
