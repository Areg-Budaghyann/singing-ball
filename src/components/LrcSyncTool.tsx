/**
 * Разметка времени строк по песне: включаете плюс (или минус), слушаете
 * и нажимаете пробел в начале каждой строки. Получается готовый LRC.
 */
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useAnimationFrame } from '@/hooks/useAnimationFrame';
import { formatLrcTime, plainLines, toLrc } from '@/lyrics/parse';

interface Stamp {
  t: number;
  text: string;
}
interface SyncState {
  stamps: Stamp[];
  idx: number;
}
type SyncAction = { type: 'line'; t: number; text: string } | { type: 'pause'; t: number } | { type: 'undo' } | { type: 'reset' };

function reducer(s: SyncState, a: SyncAction): SyncState {
  switch (a.type) {
    case 'line':
      return { stamps: [...s.stamps, { t: a.t, text: a.text }], idx: s.idx + 1 };
    case 'pause':
      return { ...s, stamps: [...s.stamps, { t: a.t, text: '' }] };
    case 'undo': {
      const last = s.stamps[s.stamps.length - 1];
      if (!last) return s;
      return { stamps: s.stamps.slice(0, -1), idx: last.text ? s.idx - 1 : s.idx };
    }
    case 'reset':
      return { stamps: [], idx: 0 };
  }
}

interface Props {
  lyrics: string;
  audio: Blob | null;
  /** «по плюсу» / «по минусу» */
  audioLabel: string;
  onDone(lrc: string): void;
}

export function LrcSyncTool({ lyrics, audio, audioLabel, onDone }: Props) {
  const lines = useMemo(() => plainLines(lyrics), [lyrics]);
  const [active, setActive] = useState(false);
  const [state, dispatch] = useReducer(reducer, { stamps: [], idx: 0 });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const timeRef = useRef<HTMLSpanElement>(null);

  const now = () => audioRef.current?.currentTime ?? 0;

  const cleanup = () => {
    audioRef.current?.pause();
    audioRef.current = null;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setActive(false);
  };

  useEffect(() => cleanup, []);

  const start = async () => {
    if (!audio) return;
    cleanup();
    (document.activeElement as HTMLElement | null)?.blur();
    urlRef.current = URL.createObjectURL(audio);
    const el = new Audio(urlRef.current);
    el.addEventListener('ended', () => setActive(false));
    audioRef.current = el;
    dispatch({ type: 'reset' });
    setActive(true);
    try {
      await el.play();
    } catch {
      cleanup();
    }
  };

  const finish = (stamps: Stamp[]) => {
    cleanup();
    if (stamps.length) onDone(toLrc(stamps));
  };

  // все строки размечены — сохраняем
  useEffect(() => {
    if (active && lines.length && state.idx >= lines.length) finish(state.stamps);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.idx]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (state.idx < lines.length) dispatch({ type: 'line', t: now(), text: lines[state.idx]! });
      } else if (e.code === 'KeyB') dispatch({ type: 'pause', t: now() });
      else if (e.code === 'Backspace') {
        e.preventDefault();
        dispatch({ type: 'undo' });
      } else if (e.code === 'Escape') cleanup();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, state.idx, lines]);

  useAnimationFrame(() => {
    if (timeRef.current) timeRef.current.textContent = formatLrcTime(now());
  }, active);

  if (!lines.length) return null;

  if (!active) {
    return (
      <div className="sync">
        <div>
          <b>Разметка времени</b>
          <small>
            {audio
              ? `Включите песню ${audioLabel} и нажимайте пробел в начале каждой строки — получится LRC.`
              : 'Добавьте плюс или минус, чтобы разметить время строк по песне.'}
          </small>
        </div>
        <button type="button" className="btn small" disabled={!audio} onClick={start}>
          Разметить
        </button>
      </div>
    );
  }

  const current = lines[state.idx] ?? '';
  const next = lines[state.idx + 1] ?? '';
  return (
    <div className="sync active" role="region" aria-label="Разметка времени">
      <div className="sync-top">
        <span ref={timeRef} className="sync-time">
          00:00.00
        </span>
        <span className="muted">
          {state.idx} из {lines.length}
        </span>
      </div>
      <p className="sync-line">{current}</p>
      <p className="sync-next">{next}</p>
      <div className="row">
        <button type="button" className="btn primary small" onClick={() => dispatch({ type: 'line', t: now(), text: current })}>
          Строка началась <kbd>Пробел</kbd>
        </button>
        <button type="button" className="btn small" onClick={() => dispatch({ type: 'pause', t: now() })}>
          Проигрыш <kbd>B</kbd>
        </button>
        <button type="button" className="btn small" disabled={!state.stamps.length} onClick={() => dispatch({ type: 'undo' })}>
          Отменить <kbd>⌫</kbd>
        </button>
        <button type="button" className="btn small" disabled={!state.stamps.length} onClick={() => finish(state.stamps)}>
          Готово
        </button>
        <button type="button" className="btn small ghost" onClick={cleanup}>
          Отмена
        </button>
      </div>
    </div>
  );
}
