/** Прослушивание плюса или минуса в меню. Один звук за раз. */
type Listener = (playingUrl: string | null) => void;

class PreviewPlayer {
  private el: HTMLAudioElement | null = null;
  private url: string | null = null;
  private listeners = new Set<Listener>();

  get playingUrl(): string | null {
    return this.url;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async toggle(url: string): Promise<void> {
    if (this.url === url) {
      this.stop();
      return;
    }
    this.stop();
    const el = new Audio(url);
    el.addEventListener('ended', () => this.stop());
    this.el = el;
    this.url = url;
    this.emit();
    try {
      await el.play();
    } catch {
      this.stop();
    }
  }

  stop(): void {
    if (this.el) {
      this.el.pause();
      this.el.removeAttribute('src');
      this.el.load();
    }
    this.el = null;
    if (this.url !== null) {
      this.url = null;
      this.emit();
    }
  }

  private emit() {
    for (const fn of this.listeners) fn(this.url);
  }
}

export const preview = new PreviewPlayer();
