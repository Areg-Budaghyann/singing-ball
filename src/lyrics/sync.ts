/**
 * Строки для редактора синхронизации: у каждой строки есть начало и, если после неё проигрыш, конец.
 * В редакторе строки двигают по дорожке минуса, а сохраняется обычный LRC:
 * `[начало]строка`, а после строки с проигрышем — пустая метка `[конец]`.
 */
import { buildTimeline, isLrc, lineWeight, readLrcLine, toLrc, type LyricLine } from './parse';

export interface SyncLine {
  text: string;
  /** начало строки, с */
  start: number;
  /** конец строки, если после неё проигрыш; null — строка длится до начала следующей */
  end: number | null;
}

/** Самая короткая строка, с */
export const MIN_LINE = 0.3;
/** Шаг для строк без меток, если опереться не на что, с */
const UNTIMED_STEP = 3;
const META = /^\[[a-z]+:.*\]$/i;

/** Конец строки: свой, начало следующей или (у последней) оценка по числу слогов. */
export function lineEnd(lines: readonly SyncLine[], i: number): number {
  const l = lines[i]!;
  return l.end ?? lines[i + 1]?.start ?? l.start + lineWeight(l.text) + 1;
}

/** Обычный текст, разложенный игрой по минусу, → строки редактора. */
function fromTimeline(lines: readonly LyricLine[]): SyncLine[] {
  const out: SyncLine[] = [];
  lines.forEach((l, i) => {
    if (!l.text) return;
    const next = lines[i + 1];
    out.push({ text: l.text, start: l.t0, end: next?.text ? null : l.t1 });
  });
  return out;
}

/**
 * Текст → строки редактора. Обычный текст раскладывается по минусу так же, как в игре.
 * В LRC строки без меток (например, дописанные позже) встают поровну между соседними метками.
 */
export function toSyncLines(text: string, duration: number, offset: number): SyncLine[] {
  if (!isLrc(text)) return fromTimeline(buildTimeline(text, { duration, offset, tempo: 1 }));

  const rows: { text: string; times: number[] }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const { stamps, text: clean } = readLrcLine(raw);
    if (!stamps.length && (!clean || META.test(clean))) continue;
    rows.push({ text: clean, times: stamps });
  }

  for (let i = 0; i < rows.length; i++) {
    if (rows[i]!.times.length) continue;
    let j = i;
    while (j < rows.length && !rows[j]!.times.length) j++;
    const k = j - i;
    const before = rows[i - 1]?.times[0];
    const after = rows[j]?.times[0];
    const from = before ?? Math.max(0, (after ?? 0) - (k + 1) * UNTIMED_STEP);
    const to = after !== undefined && after > from ? after : from + (k + 1) * UNTIMED_STEP;
    for (let m = 0; m < k; m++) rows[i + m]!.times = [from + ((to - from) * (m + 1)) / (k + 1)];
    i = j;
  }

  const entries = rows.flatMap(r => r.times.map(t => ({ t, text: r.text }))).sort((a, b) => a.t - b.t);
  const out: SyncLine[] = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (e.text) out.push({ text: e.text, start: e.t, end: null });
    else if (last && last.end === null && e.t > last.start) last.end = e.t;
  }
  // проигрыш, который начинается ровно со следующей строкой, — не проигрыш
  return out.map((l, i) => {
    const next = out[i + 1];
    return next && l.end !== null && l.end >= next.start ? { ...l, end: null } : l;
  });
}

/** Строки редактора → LRC. После строки с проигрышем и после последней строки — пустая метка её конца. */
export function toLrcText(lines: readonly SyncLine[]): string {
  const entries: { t: number; text: string }[] = [];
  lines.forEach((l, i) => {
    entries.push({ t: l.start, text: l.text });
    const next = lines[i + 1];
    const end = lineEnd(lines, i);
    if (!next || end < next.start) entries.push({ t: end, text: '' });
  });
  return toLrc(entries);
}

/** Текст для сохранения: в LRC строки без меток получают время, иначе игра бы их пропустила. */
export function normalizeLyrics(text: string): string {
  return isLrc(text) ? toLrcText(toSyncLines(text, 0, 0)) : text;
}

/**
 * Новое начало строки i. Строка не заходит на предыдущую и не короче MIN_LINE.
 * withFollowing — следующие строки едут вместе с ней; иначе её держит следующая строка.
 * Строка с проигрышем после неё двигается целиком, строка без проигрыша тянется до следующей.
 */
export function moveLine(lines: readonly SyncLine[], i: number, start: number, withFollowing: boolean): SyncLine[] {
  const cur = lines[i];
  if (!cur) return [...lines];
  const prev = lines[i - 1];
  const next = lines[i + 1];
  const lo = prev ? prev.start + MIN_LINE : 0;
  const hi = !withFollowing && next ? next.start - MIN_LINE : Infinity;
  if (hi < lo) return [...lines];
  const s = Math.min(Math.max(start, lo), hi);
  const d = s - cur.start;
  return lines.map((l, j) => {
    // предыдущая строка заканчивалась позже нового начала — теперь она длится до него
    if (j === i - 1) return l.end !== null && l.end > s ? { ...l, end: null } : l;
    if (j < i || (j > i && !withFollowing)) return l;
    if (l.end === null) return { ...l, start: l.start + d };
    const end = l.end + d;
    return { ...l, start: l.start + d, end: j === i && !withFollowing && next && end >= next.start ? null : end };
  });
}

/** Новый конец строки i: после него проигрыш. Дотянули до следующей строки — проигрыша нет. */
export function setLineEnd(lines: readonly SyncLine[], i: number, end: number): SyncLine[] {
  const cur = lines[i];
  if (!cur) return [...lines];
  const next = lines[i + 1];
  const e = Math.max(end, cur.start + MIN_LINE);
  return lines.map((l, j) => (j === i ? { ...l, end: next && e >= next.start ? null : e } : l));
}
