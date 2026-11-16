/**
 * Дорожка синхронизации: сверху строки текста, снизу волна минуса, красная линия — ползунок.
 * Строку тянут мышью или пальцем: за середину — меняется начало, за правый край — конец (после него проигрыш).
 * Линейка и волна рисуются на канвасе под строками, строки — обычные элементы поверх него.
 */
import { useEffect, useLayoutEffect, useRef, type PointerEvent } from 'react';
import type { Waveform } from '@/audio/waveform';
import { WORLD } from '@/config/game';
import { onThemeChange, readTheme, type Theme } from '@/game/renderer/theme';
import { useAnimationFrame } from '@/hooks/useAnimationFrame';
import { lineEnd, moveLine, setLineEnd, type SyncLine } from '@/lyrics/sync';

/** Высота линейки и верх волны, px — совпадают с .tl-line в global.css */
const RULER_H = 22;
const WAVE_TOP = 76;
/** Место под полосу прокрутки, px */
const BOTTOM_PAD = 14;
/** Магнит к ползунку и к следующей строке, px */
const SNAP_PX = 8;
/** Сдвиг меньше этого — щелчок, а не перетаскивание, px */
const DRAG_PX = 4;
/** Где держать ползунок, когда музыка играет, — доля ширины */
const FOLLOW_AT = 0.3;
/** Уже этого правый край не ухватить — тянется вся строка, px */
const EDGE_MIN_WIDTH = 28;

interface Props {
  lines: SyncLine[];
  duration: number;
  wave: Waveform | null;
  /** масштаб, пикселей в секунду */
  pps: number;
  selected: number;
  /** меняется — прокрутить дорожку к выделенной строке */
  reveal: number;
  /** строка под ползунком или -1 */
  current: number;
  playing: boolean;
  time(): number;
  onSeek(t: number): void;
  onSelect(i: number): void;
  /** перед первой правкой перетаскиванием — запомнить состояние для «Отменить» */
  onEditStart(): void;
  onEdit(lines: SyncLine[]): void;
  onPlayFrom(t: number): void;
  /** Ctrl + колёсико или щипок на тачпаде */
  onZoom(factor: number): void;
}

interface Drag {
  kind: 'move' | 'end' | 'seek';
  i: number;
  x0: number;
  /** время, которое тянем: начало или конец строки */
  t0: number;
  origin: SyncLine[];
  moved: boolean;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function SyncTimeline(props: Props) {
  const { lines, duration, wave, pps, selected, reveal, current, playing, time } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const theme = useRef<Theme | null>(null);
  const drag = useRef<Drag | null>(null);
  const dirty = useRef(true);
  const lastT = useRef(-1);
  const prevPps = useRef(pps);
  const propsRef = useRef(props);

  const total = Math.max(10, duration, lines.length ? lineEnd(lines, lines.length - 1) + 2 : 0);
  const first = lines[0]?.start;

  useLayoutEffect(() => {
    propsRef.current = props;
    dirty.current = true;
  });

  // при смене масштаба ползунок остаётся на том же месте экрана
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || prevPps.current === pps) return;
    const t = time();
    el.scrollLeft = t * pps - (t * prevPps.current - el.scrollLeft);
    prevPps.current = pps;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pps]);

  // выбрали строку стрелками — показать её
  useEffect(() => {
    const el = scrollRef.current;
    const l = lines[selected];
    if (!reveal || !el || !l || playing) return;
    const x = l.start * pps;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 60) el.scrollLeft = x - el.clientWidth * FOLLOW_AT;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);

  useEffect(() => {
    const update = () => {
      theme.current = readTheme();
      dirty.current = true;
    };
    update();
    const ro = new ResizeObserver(() => (dirty.current = true));
    if (wrapRef.current) ro.observe(wrapRef.current);
    const off = onThemeChange(update);
    return () => {
      off();
      ro.disconnect();
    };
  }, []);

  // колёсико мыши листает дорожку вбок, Ctrl + колёсико — масштаб
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        propsRef.current.onZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
        return;
      }
      if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? el.clientWidth : 1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useAnimationFrame(() => {
    const el = scrollRef.current;
    const t = time();
    if (el && !drag.current) {
      const x = t * pps;
      if (playing) el.scrollLeft = x - el.clientWidth * FOLLOW_AT;
      else if (t !== lastT.current && (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth))
        el.scrollLeft = x - el.clientWidth * FOLLOW_AT;
    }
    if (headRef.current) headRef.current.style.transform = `translateX(${t * pps}px)`;
    if (!dirty.current && t === lastT.current && !playing) return;
    dirty.current = false;
    lastT.current = t;
    draw(t);
  });

  const draw = (t: number) => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    const el = scrollRef.current;
    const th = theme.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !wrap || !el || !th || !ctx) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const left = el.scrollLeft;
    const xOf = (s: number) => s * pps - left;
    const waveH = h - WAVE_TOP - BOTTOM_PAD;
    const mid = WAVE_TOP + waveH / 2;

    // после конца минуса строк в игре не будет
    if (duration > 0 && xOf(duration) < w) {
      ctx.fillStyle = th.surface2;
      ctx.fillRect(Math.max(0, xOf(duration)), 0, w, h);
    }

    // отсчёт «3, 2, 1» перед первой строкой
    if (first !== undefined) {
      const a = xOf(Math.max(0, first - WORLD.countdown));
      ctx.fillStyle = th.ball;
      ctx.globalAlpha = 0.2;
      ctx.fillRect(a, WAVE_TOP, xOf(first) - a, waveH);
      ctx.globalAlpha = 1;
    }

    // линейка
    ctx.fillStyle = th.line;
    ctx.fillRect(0, RULER_H - 1, w, 1);
    const t0 = left / pps;
    const t1 = (left + w) / pps;
    const step = [1, 2, 5, 10, 15, 30, 60].find(s => s * pps >= 64) ?? 120;
    if (pps >= 14 && step > 1) {
      for (let s = Math.floor(t0); s <= t1; s++) ctx.fillRect(Math.round(xOf(s)), RULER_H - 5, 1, 4);
    }
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    for (let s = Math.floor(t0 / step) * step; s <= t1; s += step) {
      const x = Math.round(xOf(s));
      ctx.fillStyle = th.line;
      ctx.fillRect(x, RULER_H - 9, 1, 8);
      ctx.fillStyle = th.muted;
      ctx.fillText(mmss(s), x + 4, 4);
    }

    // волна: до ползунка — цветом акцента
    ctx.fillStyle = th.line;
    ctx.fillRect(0, Math.round(mid), w, 1);
    if (wave) {
      const { peaks, rate } = wave;
      const playX = xOf(t);
      const amp = waveH / 2 - 2;
      const played = new Path2D();
      const rest = new Path2D();
      for (let x = 0; x < w; x++) {
        const a = Math.floor(((left + x) / pps) * rate);
        if (a >= peaks.length) break;
        const b = Math.min(peaks.length, Math.max(a + 1, Math.floor(((left + x + 1) / pps) * rate)));
        let m = 0;
        for (let k = Math.max(0, a); k < b; k++) if (peaks[k]! > m) m = peaks[k]!;
        const v = Math.max(0.5, Math.pow(m, 0.7) * amp);
        (x < playX ? played : rest).rect(x, mid - v, 1, v * 2);
      }
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = th.accent;
      ctx.fill(played);
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = th.muted;
      ctx.fill(rest);
      ctx.globalAlpha = 1;
    }

    // начала строк — тонкие линии через волну: видно, на какой звук попадает строка
    lines.forEach((l, i) => {
      const x = Math.round(xOf(l.start));
      if (x < -2 || x > w + 2) return;
      ctx.fillStyle = i === selected ? th.accent : th.text;
      ctx.globalAlpha = i === selected ? 0.9 : 0.22;
      ctx.fillRect(x, WAVE_TOP - 6, i === selected ? 2 : 1, waveH + 6);
    });
    ctx.globalAlpha = 1;
  };

  const seekAt = (clientX: number) => {
    const rect = contentRef.current?.getBoundingClientRect();
    if (rect) props.onSeek(Math.max(0, (clientX - rect.left) / pps));
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const block = target.closest<HTMLElement>('[data-line]');
    // захват на самой строке: так до неё доходит двойной щелчок
    (block ?? e.currentTarget).setPointerCapture(e.pointerId);
    if (!block) {
      drag.current = { kind: 'seek', i: -1, x0: e.clientX, t0: 0, origin: lines, moved: true };
      seekAt(e.clientX);
      return;
    }
    const i = Number(block.dataset.line);
    const kind = target.closest('[data-edge]') ? 'end' : 'move';
    props.onSelect(i);
    drag.current = { kind, i, x0: e.clientX, t0: kind === 'end' ? lineEnd(lines, i) : lines[i]!.start, origin: lines, moved: false };
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'seek') return seekAt(e.clientX);
    const dx = e.clientX - d.x0;
    if (!d.moved) {
      if (Math.abs(dx) < DRAG_PX) return;
      d.moved = true;
      props.onEditStart();
    }
    let t = d.t0 + dx / pps;
    const head = time();
    const next = d.origin[d.i + 1];
    if (Math.abs(t - head) * pps < SNAP_PX) t = head;
    else if (d.kind === 'end' && next && Math.abs(t - next.start) * pps < SNAP_PX) t = next.start;
    props.onEdit(d.kind === 'move' ? moveLine(d.origin, d.i, t, e.shiftKey) : setLineEnd(d.origin, d.i, t));
  };

  const onUp = () => {
    drag.current = null;
  };

  return (
    <div className="tl" ref={wrapRef}>
      <canvas ref={canvasRef} className="tl-canvas" />
      <div className="tl-scroll" ref={scrollRef} onScroll={() => (dirty.current = true)}>
        <div
          className="tl-content"
          ref={contentRef}
          style={{ width: Math.ceil(total * pps) }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          {first !== undefined &&
            Array.from({ length: WORLD.countdown }, (_, k) => {
              const n = WORLD.countdown - k;
              const a = Math.max(0, first - n);
              const b = first - n + 1;
              if (b <= 0) return null;
              return (
                <div key={n} className="tl-count" style={{ left: a * pps, width: (b - a) * pps }}>
                  {n}
                </div>
              );
            })}
          {lines.map((l, i) => {
            const width = Math.max(6, (lineEnd(lines, i) - l.start) * pps - (l.end === null && i < lines.length - 1 ? 2 : 0));
            const cls = ['tl-line', i === selected && 'sel', i === current && 'now', duration > 0 && l.start >= duration && 'out'];
            return (
              <div
                key={i}
                data-line={i}
                className={cls.filter(Boolean).join(' ')}
                style={{ left: l.start * pps, width }}
                title={l.text}
                onDoubleClick={() => props.onPlayFrom(Math.max(0, l.start - 2))}
              >
                <span>{l.text}</span>
                {width >= EDGE_MIN_WIDTH && <i className="tl-edge" data-edge="" title="Конец строки: после него проигрыш" />}
              </div>
            );
          })}
          <div className="tl-head" ref={headRef} />
        </div>
      </div>
    </div>
  );
}
