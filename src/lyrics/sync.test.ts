import { describe, expect, it } from 'vitest';
import { parseLrc } from './parse';
import { MIN_LINE, lineEnd, moveLine, normalizeLyrics, setLineEnd, toLrcText, toSyncLines, type SyncLine } from './sync';

const L = (text: string, start: number, end: number | null = null): SyncLine => ({ text, start, end });

describe('текст → строки редактора', () => {
  it('обычный текст раскладывается по минусу, пустая строка — проигрыш', () => {
    const lines = toSyncLines('Раз\nДва\n\nТри', 60, 5);
    expect(lines.map(l => l.text)).toEqual(['Раз', 'Два', 'Три']);
    expect(lines[0]!.start).toBe(5);
    expect(lines[0]!.end).toBeNull();
    expect(lines[1]!.end).not.toBeNull();
    expect(lines[1]!.end!).toBeLessThan(lines[2]!.start);
  });

  it('LRC: пустая метка — конец строки, метаданные пропускаются', () => {
    const lines = toSyncLines('[ti:Песня]\n[00:02.00]Раз\n[00:05.00]Два\n[00:08.00]\n[00:12.00]Три', 0, 0);
    expect(lines).toEqual([L('Раз', 2), L('Два', 5, 8), L('Три', 12)]);
  });

  it('LRC: строки без меток встают между соседними', () => {
    const lines = toSyncLines('[00:10.00]Раз\nДва\nТри\n[00:16.00]Четыре', 0, 0);
    expect(lines.map(l => l.start)).toEqual([10, 12, 14, 16]);
    expect(normalizeLyrics('[00:10.00]Раз\nДва').split('\n')[1]).toMatch(/^\[00:1\d\.\d\d\]Два$/);
  });

  it('проигрыш ровно на начале следующей строки — не проигрыш', () => {
    expect(toSyncLines('[00:02.00]Раз\n[00:05.00]\n[00:05.00]Два', 0, 0)[0]!.end).toBeNull();
  });
});

describe('строки редактора → LRC', () => {
  it('туда и обратно без потерь', () => {
    const lines = [L('Раз', 1.5), L('Два', 4, 7.25), L('Три', 10, 13)];
    const lrc = toLrcText(lines);
    expect(lrc).toBe('[00:01.50]Раз\n[00:04.00]Два\n[00:07.25]\n[00:10.00]Три\n[00:13.00]');
    expect(toSyncLines(lrc, 0, 0)).toEqual(lines);
  });

  it('конец последней строки всегда записывается', () => {
    const lrc = toLrcText([L('Раз', 1)]);
    expect(parseLrc(lrc).map(l => l.text)).toEqual(['Раз', '']);
  });

  it('конец строки берётся у следующей строки', () => {
    const lines = [L('Раз', 1), L('Два', 4, 6)];
    expect(lineEnd(lines, 0)).toBe(4);
    expect(lineEnd(lines, 1)).toBe(6);
  });
});

describe('правка строк', () => {
  const lines = [L('Раз', 2), L('Два', 5, 8), L('Три', 12)];

  it('одна строка: её держат соседи', () => {
    expect(moveLine(lines, 1, 3, false)[1]!.start).toBe(3);
    expect(moveLine(lines, 1, 0, false)[1]!.start).toBe(2 + MIN_LINE);
    expect(moveLine(lines, 1, 30, false)[1]!.start).toBe(12 - MIN_LINE);
    // остальные строки на месте
    expect(moveLine(lines, 1, 3, false).map(l => l.start)).toEqual([2, 3, 12]);
  });

  it('строка с проигрышем двигается целиком, а у следующей строки проигрыш пропадает', () => {
    expect(moveLine(lines, 1, 6, false)[1]).toEqual(L('Два', 6, 9));
    expect(moveLine(lines, 1, 10, false)[1]).toEqual(L('Два', 10, null));
  });

  it('вместе со следующими строками', () => {
    const out = moveLine(lines, 1, 7, true);
    expect(out.map(l => l.start)).toEqual([2, 7, 14]);
    expect(out[1]!.end).toBe(10);
  });

  it('предыдущая строка с проигрышем укорачивается', () => {
    const out = moveLine(lines, 2, 7, true);
    expect(out[1]!.end).toBeNull();
    expect(out[2]!.start).toBe(7);
  });

  it('конец строки: проигрыш появляется и пропадает', () => {
    expect(setLineEnd(lines, 0, 4)[0]!.end).toBe(4);
    expect(setLineEnd(lines, 0, 6)[0]!.end).toBeNull();
    expect(setLineEnd(lines, 0, 1)[0]!.end).toBe(2 + MIN_LINE);
  });
});
