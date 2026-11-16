import { describe, expect, it } from 'vitest';
import { buildTimeline } from './parse';
import { lyricViewAt, prerollFor } from './view';

const opts = { duration: 0, offset: 0, tempo: 1 };
const lines = buildTimeline('[00:10.00]Первая строка\n[00:14.00]\n[00:20.00]Вторая строка', opts);

describe('отсчёт и строка караоке', () => {
  it('«3, 2, 1» заканчивается ровно на первой строке, потом «Поехали!»', () => {
    expect(lyricViewAt(lines, 6.5).countdown).toBe('');
    expect(lyricViewAt(lines, 7.0).countdown).toBe('3');
    expect(lyricViewAt(lines, 8.5).countdown).toBe('2');
    expect(lyricViewAt(lines, 9.99).countdown).toBe('1');
    expect(lyricViewAt(lines, 10).countdown).toBe('Поехали!');
    expect(lyricViewAt(lines, 11).countdown).toBe('');
  });

  it('до первой строки — «Приготовьтесь…» и первая строка следующей', () => {
    const v = lyricViewAt(lines, 8);
    expect(v.singing).toBe(false);
    expect(v.text).toBe('Приготовьтесь…');
    expect(v.next).toBe('Первая строка');
  });

  it('строка поётся и подсвечивается', () => {
    const v = lyricViewAt(lines, 12);
    expect(v.singing).toBe(true);
    expect(v.text).toBe('Первая строка');
    expect(v.fill).toBeCloseTo(0.5, 5);
  });

  it('в проигрыше — маленький отсчёт до следующей строки', () => {
    expect(lyricViewAt(lines, 17.5).text).toBe('♪ ♪ ♪ 3');
    expect(lyricViewAt(lines, 17.5).countdown).toBe('');
  });

  it('тишина перед минусом — только если вступление короче отсчёта', () => {
    expect(prerollFor(lines)).toBe(0);
    expect(prerollFor(buildTimeline('[00:01.00]Сразу', opts))).toBe(2);
    expect(prerollFor([])).toBe(3);
  });
});
