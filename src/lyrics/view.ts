/**
 * Что показывать в момент t: строку караоке с подсветкой, подсказку в проигрыше и большой отсчёт
 * «3, 2, 1», который заканчивается ровно на первой строке. Общее для игры и редактора песен —
 * в редакторе видно то же, что потом в игре.
 */
import { WORLD } from '@/config/game';
import { clamp } from '@/lib/math';
import { firstSungTime, lineIndexAt, nextSungIndex, type LyricLine } from './parse';

export interface LyricView {
  /** меняется вместе со строкой */
  key: string;
  text: string;
  /** строка поётся — показываем подсветку */
  singing: boolean;
  /** подсветка строки 0..1 */
  fill: number;
  next: string;
  /** '3', '2', '1', 'Поехали!' или '' */
  countdown: string;
}

/** Сколько ещё показывать «Поехали!» после отсчёта, с */
const GO_TIME = 0.8;

/** Сколько секунд тишины нужно перед минусом, чтобы отсчёт успел закончиться к первой строке. */
export function prerollFor(lines: readonly LyricLine[]): number {
  return Math.max(0, WORLD.countdown - firstSungTime(lines));
}

export function lyricViewAt(lines: readonly LyricLine[], t: number): LyricView {
  const first = firstSungTime(lines);
  const toFirst = first - t;
  const countdown =
    toFirst > 0 && toFirst <= WORLD.countdown ? String(Math.ceil(toFirst)) : toFirst <= 0 && toFirst > -GO_TIME ? 'Поехали!' : '';

  const i = lineIndexAt(lines, t);
  const line = i >= 0 ? lines[i]! : null;
  const n = nextSungIndex(lines, t);
  const next = n >= 0 ? lines[n]!.text : '';

  if (line && line.text !== '' && t < line.t0 + line.sing + 0.3) {
    const fill = clamp((t - line.t0) / Math.max(0.2, line.sing), 0, 1);
    return { key: `L${i}`, text: line.text, singing: true, fill, next, countdown };
  }
  // до первой строки считает большой отсчёт, в проигрышах — маленький в строке
  const left = n >= 0 ? lines[n]!.t0 - t : Infinity;
  const sec = t >= first && left > 0 && left <= 3.2 ? ` ${Math.ceil(left)}` : '';
  const label = !lines.length ? '♪' : t < first ? 'Приготовьтесь…' : n >= 0 ? '♪ ♪ ♪' : '♪';
  return { key: `R${label}${sec}`, text: label + sec, singing: false, fill: 0, next, countdown };
}
