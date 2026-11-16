import { describe, expect, it } from 'vitest';
import {
  buildTimeline,
  formatLrcTime,
  isLrc,
  isSingingAt,
  lineIndexAt,
  nextSungIndex,
  parseLrc,
  parsePlain,
  readLrcLine,
  songEndTime,
  toLrc,
} from './parse';

describe('LRC', () => {
  const lrc = `[ti:Тест]
[ar:Кто-то]
[00:05.00] Первая строка
[00:09.50][00:30.00] Повтор
[00:20:00]
[00:31.00]<00:31.00>Слово <00:31.50>за <00:32.00>словом`;

  it('распознаёт формат', () => {
    expect(isLrc(lrc)).toBe(true);
    expect(isLrc('просто текст\nещё строка')).toBe(false);
  });

  it('разбирает метки, повторы, проигрыши и пословные метки', () => {
    const lines = parseLrc(lrc);
    expect(lines.map(l => l.t0)).toEqual([5, 9.5, 20, 30, 31]);
    expect(lines[0]!.t1).toBe(9.5);
    expect(lines[2]!.text).toBe('');
    expect(lines[2]!.sing).toBe(0);
    expect(lines[3]!.text).toBe('Повтор');
    expect(lines[4]!.text).toBe('Слово за словом');
  });

  it('sing не выходит за пределы строки', () => {
    for (const l of parseLrc(lrc)) expect(l.t0 + l.sing).toBeLessThanOrEqual(l.t1);
  });

  it('перед проигрышем строка поётся до его метки', () => {
    const lines = parseLrc('[00:01.00]Ла\n[00:07.50]\n[00:12.00]Ла');
    expect(lines[0]!.sing).toBeCloseTo(6.5, 5);
  });
});

describe('обычный текст', () => {
  const text = 'Строка один\nСтрока два\n\nСтрока три';

  it('пустая строка превращается в паузу', () => {
    const items = parsePlain(text);
    expect(items.map(i => i.text)).toEqual(['Строка один', 'Строка два', '', 'Строка три']);
  });

  it('растягивается на длину аудио с учётом сдвига', () => {
    const lines = buildTimeline(text, { duration: 60, offset: 10, tempo: 1 });
    expect(lines[0]!.t0).toBe(10);
    expect(lines[lines.length - 1]!.t1).toBeCloseTo(60 - 1.5, 5);
  });

  it('без аудио темп меняет длительность', () => {
    const slow = buildTimeline(text, { duration: 0, offset: 0, tempo: 1 });
    const fast = buildTimeline(text, { duration: 0, offset: 0, tempo: 2 });
    expect(fast[fast.length - 1]!.t1).toBeLessThan(slow[slow.length - 1]!.t1);
  });
});

describe('поиск по времени', () => {
  const lines = buildTimeline('[00:02.00]А-а-а\n[00:06.00]\n[00:10.00]О-о-о', { duration: 0, offset: 0, tempo: 1 });

  it('lineIndexAt', () => {
    expect(lineIndexAt(lines, 0)).toBe(-1);
    expect(lineIndexAt(lines, 3)).toBe(0);
    expect(lineIndexAt(lines, 7)).toBe(1);
    expect(lineIndexAt(lines, 10.5)).toBe(2);
  });

  it('isSingingAt и nextSungIndex', () => {
    expect(isSingingAt(lines, 2.5)).toBe(true);
    expect(isSingingAt(lines, 7)).toBe(false);
    expect(nextSungIndex(lines, 3)).toBe(2);
    expect(nextSungIndex(lines, 11)).toBe(-1);
  });

  it('конец песни не раньше конца аудио', () => {
    expect(songEndTime(lines, 100)).toBe(100);
    expect(songEndTime(lines, 0)).toBeGreaterThan(10);
  });
});


describe('разметка LRC', () => {
  it('readLrcLine отделяет метки от текста', () => {
    expect(readLrcLine('[00:01.00][01:02.50] Раз <00:01.20>два')).toEqual({ stamps: [1, 62.5], text: 'Раз два' });
    expect(readLrcLine('[ti:Песня]')).toEqual({ stamps: [], text: '[ti:Песня]' });
  });
  it('formatLrcTime и toLrc', () => {
    expect(formatLrcTime(83.456)).toBe('01:23.46');
    const lrc = toLrc([{ t: 5, text: 'Б' }, { t: 1.5, text: 'А' }, { t: 9, text: '' }]);
    expect(lrc).toBe('[00:01.50]А\n[00:05.00]Б\n[00:09.00]');
    expect(parseLrc(lrc).map(l => l.text)).toEqual(['А', 'Б', '']);
  });
});
