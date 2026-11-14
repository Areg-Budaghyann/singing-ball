/**
 * Текст песни → таймлайн строк.
 *
 * Поддерживаются два формата:
 *  1. LRC: `[мм:сс.сс] строка` — точная синхронизация с минусом.
 *     Несколько меток в одной строке, метаданные [ar:], [ti:] и пословные метки <мм:сс.сс> тоже понимаются.
 *     Пустая строка с меткой — проигрыш.
 *  2. Обычный текст: каждая строка — строчка караоке, пустая строка — пауза.
 *     Длительность строк оценивается по числу слогов и растягивается на длину минуса.
 */

export interface LyricLine {
  /** начало строки, с */
  t0: number;
  /** начало следующей строки, с */
  t1: number;
  /** сколько секунд от t0 строка поётся (после — вдох или проигрыш) */
  sing: number;
  /** '' — проигрыш */
  text: string;
}

export interface TimelineOptions {
  /** длительность аудио, с (0 — аудио нет) */
  duration: number;
  /** через сколько секунд от начала аудио начинаются слова (для обычного текста) */
  offset: number;
  /** множитель темпа для песен без аудио: 1.2 — на 20% быстрее */
  tempo: number;
}

// гласные: русский, английский, армянский
const VOWELS = /[аеёиоуыэюяaeiouyաեէըիոօ]/gi;
const TIME_TAG = /^\s*\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/;
const WORD_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

/** Пауза в начале песни без аудио, с */
export const NO_AUDIO_LEAD_IN = 1.5;
const LINE_GAP = 0.4;
const STANZA_PAUSE = 1.8;

export function syllables(text: string): number {
  const m = text.match(VOWELS);
  return Math.max(2, m ? m.length : 0);
}

/** Примерная длительность пропевания строки, с */
export function lineWeight(text: string): number {
  return 0.8 + syllables(text) * 0.34;
}

export function isLrc(text: string): boolean {
  return text.split(/\r?\n/).some(line => TIME_TAG.test(line));
}

export function parseLrc(text: string): LyricLine[] {
  const raw: { t0: number; text: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    let rest = line;
    const stamps: number[] = [];
    let m: RegExpMatchArray | null;
    while ((m = rest.match(TIME_TAG))) {
      stamps.push(Number(m[1]) * 60 + parseFloat(m[2]!.replace(':', '.')));
      rest = rest.slice(m[0].length);
    }
    if (!stamps.length) continue; // метаданные и мусор
    const clean = rest.replace(WORD_TAG, '').replace(/\s+/g, ' ').trim();
    for (const t0 of stamps) raw.push({ t0, text: clean });
  }
  raw.sort((a, b) => a.t0 - b.t0);
  return raw.map((l, i) => {
    const next = raw[i + 1];
    const t1 = next ? next.t0 : l.t0 + lineWeight(l.text) + 1;
    const len = Math.max(0, t1 - l.t0);
    const sing = l.text ? Math.min(Math.max(0.5, len - 0.15), Math.max(1.5, lineWeight(l.text) * 1.4)) : 0;
    return { t0: l.t0, t1, sing, text: l.text };
  });
}

interface PlainItem {
  text: string;
  weight: number;
}

export function parsePlain(text: string): PlainItem[] {
  const items: PlainItem[] = [];
  let blank = false;
  for (const raw of text.split(/\r?\n/)) {
    const s = raw.trim();
    if (!s) {
      blank = true;
      continue;
    }
    if (blank && items.length) items.push({ text: '', weight: STANZA_PAUSE });
    blank = false;
    items.push({ text: s, weight: lineWeight(s) });
  }
  return items;
}

/** Расставляет время строкам. total > 0 — растянуть ровно на total секунд, иначе по темпу. */
export function timePlain(items: PlainItem[], start: number, total: number, tempo: number): LyricLine[] {
  const sum = items.reduce((acc, it) => acc + it.weight + (it.text ? LINE_GAP : 0), 0) || 1;
  const k = total > 0 ? Math.max(0.35, total / sum) : 1 / Math.max(0.2, tempo);
  const out: LyricLine[] = [];
  let t = start;
  for (const it of items) {
    const sing = it.weight * k;
    const len = sing + (it.text ? LINE_GAP * k : 0);
    out.push({ t0: t, t1: t + len, sing: it.text ? sing : 0, text: it.text });
    t += len;
  }
  return out;
}

export function buildTimeline(text: string, opts: TimelineOptions): LyricLine[] {
  if (!text.trim()) return [];
  if (isLrc(text)) return parseLrc(text);
  const items = parsePlain(text);
  if (opts.duration > 0) {
    const off = Math.max(0, opts.offset);
    return timePlain(items, off, Math.max(5, opts.duration - off - 1.5), 1);
  }
  return timePlain(items, NO_AUDIO_LEAD_IN, 0, opts.tempo);
}

/** Индекс строки, в которой находится момент t, или -1. Бинарный поиск: строки отсортированы. */
export function lineIndexAt(lines: readonly LyricLine[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.t0 <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found >= 0 && t < lines[found]!.t1 ? found : -1;
}

/** Поёт ли игрок в момент t (а не молчит в проигрыше или на вдохе). */
export function isSingingAt(lines: readonly LyricLine[], t: number): boolean {
  const i = lineIndexAt(lines, t);
  if (i < 0) return false;
  const l = lines[i]!;
  return l.text !== '' && t < l.t0 + l.sing;
}

/** Первая строка с текстом, начинающаяся строго после t, или -1. */
export function nextSungIndex(lines: readonly LyricLine[], t: number): number {
  for (let i = 0; i < lines.length; i++) if (lines[i]!.text && lines[i]!.t0 > t) return i;
  return -1;
}

export function firstSungTime(lines: readonly LyricLine[]): number {
  return lines.find(l => l.text)?.t0 ?? 0;
}

/** Когда заканчивается песня: конец последней пропетой строки (+запас) или конец аудио. */
export function songEndTime(lines: readonly LyricLine[], duration: number): number {
  const sung = lines.filter(l => l.text);
  const last = sung[sung.length - 1] ?? lines[lines.length - 1];
  const byLyrics = last ? last.t0 + (last.sing || last.t1 - last.t0) + 2 : 0;
  return Math.max(byLyrics, duration);
}

/** Строки текста без меток времени и пустых строк — для разметки LRC. */
export function plainLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(line => {
      let rest = line;
      let m: RegExpMatchArray | null;
      while ((m = rest.match(TIME_TAG))) rest = rest.slice(m[0].length);
      return rest.replace(WORD_TAG, '').trim();
    })
    .filter(line => line && !/^\[[a-z]+:.*\]$/i.test(line));
}

/** 83.456 → '01:23.46' */
export function formatLrcTime(t: number): string {
  const cs = Math.max(0, Math.round(t * 100));
  const mm = Math.floor(cs / 6000);
  const ss = Math.floor((cs % 6000) / 100);
  const cc = cs % 100;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cc).padStart(2, '0')}`;
}

export function toLrc(entries: readonly { t: number; text: string }[]): string {
  return [...entries]
    .sort((a, b) => a.t - b.t)
    .map(e => `[${formatLrcTime(e.t)}]${e.text}`)
    .join('\n');
}
