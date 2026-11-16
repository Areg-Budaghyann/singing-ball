/**
 * Синхронизация текста с минусом. Сверху превью как в игре (отсчёт «3, 2, 1», строка с подсветкой),
 * ниже дорожка: строки текста над волной минуса. Строки двигают мышью или ставят нажатием Enter
 * прямо во время музыки. Результат — LRC в поле текста песни.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { loadWaveform, type Waveform } from '@/audio/waveform';
import { WORLD } from '@/config/game';
import { useAnimationFrame } from '@/hooks/useAnimationFrame';
import { clamp } from '@/lib/math';
import { plural } from '@/lib/plural';
import { buildTimeline, formatLrcTime } from '@/lyrics/parse';
import { lineEnd, moveLine, normalizeLyrics, setLineEnd, toLrcText, toSyncLines, type SyncLine } from '@/lyrics/sync';
import { lyricViewAt, type LyricView } from '@/lyrics/view';
import { SyncTimeline } from './SyncTimeline';

interface Props {
  lyrics: string;
  /** через сколько секунд начинаются слова — для обычного текста без меток */
  offset: number;
  minus: Blob | null;
  plus: Blob | null;
  onChange(lyrics: string): void;
}

type Source = 'minus' | 'plus';

const ZOOM_MIN = 15;
const ZOOM_MAX = 400;
const ZOOM_STEP = 1.5;
/** Сдвиг строки стрелками, с (с Shift — крупный) */
const NUDGE = 0.05;
const NUDGE_BIG = 0.5;
/** За сколько секунд до строки включать музыку при проверке */
const LEAD = 2;
const UNDO_LIMIT = 100;
const NO_REPEAT = new Set(['Space', 'Enter', 'NumpadEnter', 'KeyB']);

export function SyncEditor({ lyrics, offset, minus, plus, onChange }: Props) {
  const [source, setSource] = useState<Source>('minus');
  const blob = source === 'plus' ? (plus ?? minus) : (minus ?? plus);
  const [duration, setDuration] = useState(0);
  const [wave, setWave] = useState<Waveform | null>(null);
  const [waveState, setWaveState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [playing, setPlaying] = useState(false);
  const [pps, setPps] = useState(60);
  const [selected, setSelected] = useState(0);
  /** растёт, когда строку выбрали стрелками, — дорожка показывает её */
  const [reveal, setReveal] = useState(0);
  const [current, setCurrent] = useState(-1);
  const [view, setView] = useState<LyricView | null>(null);
  const [canUndo, setCanUndo] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const rangeRef = useRef<HTMLInputElement>(null);
  const fillRef = useRef<HTMLSpanElement>(null);
  const viewRef = useRef<LyricView | null>(null);
  const scrubbing = useRef(false);
  /** где остановиться и играть ли дальше, когда меняется дорожка (минус ↔ плюс, новый файл) */
  const resume = useRef({ t: 0, playing: false });
  const undo = useRef<string[]>([]);
  /** последний текст, который отдал редактор: всё остальное — правки руками в поле текста */
  const emitted = useRef(lyrics);

  const lines = useMemo(() => toSyncLines(lyrics, duration, offset), [lyrics, duration, offset]);
  // то же, что увидит игра после сохранения
  const timeline = useMemo(() => buildTimeline(normalizeLyrics(lyrics), { duration, offset, tempo: 1 }), [lyrics, duration, offset]);
  const sel = Math.min(selected, lines.length - 1);
  const line = sel >= 0 ? lines[sel]! : null;
  const first = lines[0]?.start ?? 0;
  const late = duration > 0 ? lines.filter(l => l.start >= duration).length : 0;

  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const el = new Audio(url);
    el.preload = 'auto';
    const sync = () => setPlaying(!el.paused);
    el.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(el.duration)) setDuration(el.duration);
      el.currentTime = Math.min(resume.current.t, el.duration || 0);
      if (resume.current.playing) el.play().catch(sync);
    });
    el.addEventListener('play', sync);
    el.addEventListener('pause', sync);
    el.addEventListener('ended', sync);
    audioRef.current = el;
    return () => {
      resume.current = { t: el.currentTime, playing: !el.paused };
      el.pause();
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      audioRef.current = null;
      setPlaying(false);
    };
  }, [blob]);

  useEffect(() => {
    if (!blob) return;
    let cancelled = false;
    setWave(null);
    setWaveState('loading');
    loadWaveform(blob)
      .then(w => {
        if (cancelled) return;
        setWave(w);
        setWaveState('ok');
        setDuration(d => d || w.duration);
      })
      .catch(e => {
        console.warn('Не удалось нарисовать волну:', e);
        if (!cancelled) setWaveState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [blob]);

  // текст поправили руками — старые шаги «Отменить» к нему уже не подходят
  useEffect(() => {
    if (lyrics === emitted.current) return;
    emitted.current = lyrics;
    undo.current = [];
    setCanUndo(false);
  }, [lyrics]);

  const now = () => audioRef.current?.currentTime ?? 0;

  const seek = (t: number) => {
    const el = audioRef.current;
    if (el) el.currentTime = duration > 0 ? clamp(t, 0, duration) : Math.max(0, t);
  };
  const play = () => audioRef.current?.play().catch(() => setPlaying(false));
  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) void play();
    else el.pause();
  };
  const playFrom = (t: number) => {
    seek(t);
    void play();
  };

  const emit = (text: string) => {
    emitted.current = text;
    onChange(text);
  };
  const remember = () => {
    undo.current.push(lyrics);
    if (undo.current.length > UNDO_LIMIT) undo.current.shift();
    setCanUndo(true);
  };
  const edit = (next: SyncLine[]) => emit(toLrcText(next));
  const commit = (next: SyncLine[]) => {
    remember();
    edit(next);
  };
  const undoLast = () => {
    const prev = undo.current.pop();
    setCanUndo(undo.current.length > 0);
    if (prev !== undefined) emit(prev);
  };

  /** Выделенная строка начинается там, где ползунок; следующие едут за ней. */
  const tap = () => {
    if (sel < 0) return;
    commit(moveLine(lines, sel, now(), true));
    setSelected(Math.min(sel + 1, lines.length - 1));
  };
  /** Строка перед выделенной заканчивается там, где ползунок; дальше — проигрыш. */
  const markEnd = () => {
    if (sel > 0) commit(setLineEnd(lines, sel - 1, now()));
  };
  const nudge = (d: number) => {
    if (line) commit(moveLine(lines, sel, line.start + d, false));
  };

  const select = (i: number) => {
    setSelected(i);
    setReveal(n => n + 1);
  };

  // клавиши работают на всей странице, кроме полей ввода и кнопок с фокусом
  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const arrow = e.key.startsWith('Arrow');
    const field = target.tagName === 'INPUT' && ((target as HTMLInputElement).type !== 'range' || arrow);
    if (e.defaultPrevented || field || target.isContentEditable || ['BUTTON', 'TEXTAREA', 'SELECT', 'A'].includes(target.tagName)) return;
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      e.preventDefault();
      undoLast();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.repeat && NO_REPEAT.has(e.code)) {
      e.preventDefault();
      return;
    }
    switch (e.code) {
      case 'Space':
        toggle();
        break;
      case 'Enter':
      case 'NumpadEnter':
        tap();
        break;
      case 'KeyB':
        markEnd();
        break;
      case 'ArrowLeft':
        nudge(e.shiftKey ? -NUDGE_BIG : -NUDGE);
        break;
      case 'ArrowRight':
        nudge(e.shiftKey ? NUDGE_BIG : NUDGE);
        break;
      case 'ArrowUp':
        select(Math.max(0, sel - 1));
        break;
      case 'ArrowDown':
        select(Math.min(lines.length - 1, sel + 1));
        break;
      default:
        return;
    }
    e.preventDefault();
  };
  const keyRef = useRef(onKeyDown);
  useLayoutEffect(() => {
    keyRef.current = onKeyDown;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useAnimationFrame(() => {
    const t = now();
    if (timeRef.current) timeRef.current.textContent = formatLrcTime(t);
    if (rangeRef.current && !scrubbing.current) rangeRef.current.value = String(t);
    const v = lyricViewAt(timeline, t);
    const p = viewRef.current;
    if (!p || p.key !== v.key || p.countdown !== v.countdown || p.next !== v.next || p.text !== v.text) {
      viewRef.current = v;
      setView(v);
    }
    fillRef.current?.style.setProperty('--p', `${(v.fill * 100).toFixed(1)}%`);
    const c = lines.findIndex((l, i) => t >= l.start && t < lineEnd(lines, i));
    if (c !== current) setCurrent(c);
  });

  const zoom = (k: number) => setPps(p => clamp(p * k, ZOOM_MIN, ZOOM_MAX));
  /** Кнопки панели не забирают фокус: пробел и Enter продолжают управлять дорожкой. */
  const kf = {
    onMouseDown: (e: MouseEvent) => {
      e.preventDefault();
      rootRef.current?.focus({ preventScroll: true });
    },
  };

  return (
    <div className="sync-editor" ref={rootRef} tabIndex={-1}>
      <div className="sync-bar">
        <button type="button" className="btn primary small" {...kf} onClick={toggle}>
          {playing ? 'Пауза' : 'Слушать'} <kbd>Пробел</kbd>
        </button>
        <span className="sync-time">
          <span ref={timeRef}>00:00.00</span> / {formatLrcTime(duration)}
        </span>
        <button type="button" className="btn small" {...kf} disabled={!lines.length} onClick={() => playFrom(Math.max(0, first - WORLD.countdown - LEAD))}>
          Проверить начало
        </button>
        {minus && plus && (
          <div className="sync-src" role="group" aria-label="Что слушать">
            {(['minus', 'plus'] as const).map(s => (
              <button key={s} type="button" className={source === s ? 'btn small active' : 'btn small'} aria-pressed={source === s} {...kf} onClick={() => setSource(s)}>
                {s === 'minus' ? 'Минус' : 'Плюс'}
              </button>
            ))}
          </div>
        )}
        <span className="grow" />
        <div className="sync-zoom" role="group" aria-label="Масштаб дорожки">
          <button type="button" className="btn small" {...kf} disabled={pps <= ZOOM_MIN} onClick={() => zoom(1 / ZOOM_STEP)} aria-label="Мельче">
            −
          </button>
          <button type="button" className="btn small" {...kf} disabled={pps >= ZOOM_MAX} onClick={() => zoom(ZOOM_STEP)} aria-label="Крупнее">
            +
          </button>
        </div>
      </div>

      <div className="sync-preview" aria-hidden="true">
        {view?.countdown && (
          <div className={view.countdown.length > 1 ? 'sync-count go' : 'sync-count'} key={view.countdown}>
            {view.countdown}
          </div>
        )}
        <div className="lyric-cur">
          <p key={view?.key}>
            {view?.singing ? (
              <span ref={fillRef} className="fill">
                {view.text}
              </span>
            ) : (
              <span className="rest">{view?.text}</span>
            )}
          </p>
        </div>
        <div className="lyric-next">{view?.next}</div>
      </div>

      <SyncTimeline
        lines={lines}
        duration={duration}
        wave={wave}
        pps={pps}
        selected={sel}
        reveal={reveal}
        current={current}
        playing={playing}
        time={now}
        onSeek={seek}
        onSelect={setSelected}
        onEditStart={remember}
        onEdit={edit}
        onPlayFrom={playFrom}
        onZoom={zoom}
      />
      <input
        ref={rangeRef}
        type="range"
        className="sync-range"
        min={0}
        max={duration || 0}
        step={0.01}
        defaultValue={0}
        aria-label="Место в песне"
        onPointerDown={() => {
          scrubbing.current = true;
          window.addEventListener('pointerup', () => (scrubbing.current = false), { once: true });
        }}
        onChange={e => seek(Number(e.currentTarget.value))}
      />

      {line && (
        <div className="sync-sel">
          <div>
            <small>
              Строка {sel + 1} из {lines.length} · начало {formatLrcTime(line.start)}
              {line.end !== null && ` · конец ${formatLrcTime(line.end)}, дальше проигрыш`}
            </small>
            <b>{line.text}</b>
          </div>
          <div className="row">
            <button type="button" className="btn small" {...kf} onClick={() => nudge(-NUDGE)} aria-label="Раньше на 0,05 секунды">
              ← 0,05 с
            </button>
            <button type="button" className="btn small" {...kf} onClick={() => nudge(NUDGE)} aria-label="Позже на 0,05 секунды">
              0,05 с →
            </button>
            <button type="button" className="btn small primary" {...kf} onClick={tap}>
              Начать с ползунка <kbd>Enter</kbd>
            </button>
            <button type="button" className="btn small" {...kf} onClick={() => playFrom(Math.max(0, line.start - LEAD))}>
              Послушать строку
            </button>
            <button type="button" className="btn small ghost" {...kf} disabled={!canUndo} onClick={undoLast}>
              Отменить
            </button>
          </div>
        </div>
      )}

      {waveState === 'loading' && <p className="hint">Рисую волну минуса…</p>}
      {waveState === 'error' && <p className="hint">Не получилось нарисовать волну — слушать и двигать строки всё равно можно.</p>}
      {lines.length > 0 && first < WORLD.countdown && (
        <p className="note">
          Слова начинаются на {formatLrcTime(first)} — раньше, чем успеет пройти отсчёт. В игре перед минусом будет
          пауза {(WORLD.countdown - first).toFixed(1).replace('.', ',')} с, чтобы «1» пришлась ровно на первую строку.
        </p>
      )}
      {late > 0 && (
        <p className="note warn">
          {late} {plural(late, 'строка начинается', 'строки начинаются', 'строк начинаются')} после конца минуса — в игре
          их не будет. Сдвиньте их левее.
        </p>
      )}
      <ul className="sync-keys">
        <li>
          <kbd>Пробел</kbd> играть / пауза
        </li>
        <li>
          <kbd>Enter</kbd> выделенная строка начинается здесь, следующие едут за ней
        </li>
        <li>
          <kbd>B</kbd> предыдущая строка закончилась, дальше проигрыш
        </li>
        <li>
          <kbd>←</kbd> <kbd>→</kbd> сдвиг на 0,05 с, с <kbd>Shift</kbd> — на 0,5 с
        </li>
        <li>
          <kbd>↑</kbd> <kbd>↓</kbd> выбрать строку
        </li>
        <li>мышью: тяните строку (с <kbd>Shift</kbd> — вместе со следующими), правый край — конец строки</li>
        <li>двойной щелчок по строке — послушать её</li>
        <li>
          <kbd>Ctrl</kbd>+<kbd>Z</kbd> отменить
        </li>
      </ul>
    </div>
  );
}
