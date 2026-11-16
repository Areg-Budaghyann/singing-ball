import { describe, expect, it } from 'vitest';
import { DIFFICULTIES } from '@/config/game';
import { buildTimeline } from '@/lyrics/parse';
import { GameEngine, ballYForLevel } from './GameEngine';

const lines = buildTimeline('[00:01.00]Ла-ла-ла\n[00:06.00]\n[00:12.00]Ла-ла-ла', { duration: 0, offset: 0, tempo: 1 });

describe('GameEngine', () => {
  it('отсчёт → игра → конец песни', () => {
    const e = new GameEngine({ difficulty: DIFFICULTIES.easy, practice: true, lines, endTime: 20, seed: 1 });
    const seen: string[] = [];
    for (let i = 0; i < 60 * 30 && e.state !== 'over'; i++) {
      e.update(1 / 60, 0.5, null);
      for (const ev of e.drainEvents()) seen.push(ev.type);
    }
    expect(seen[0]).toBe('start');
    expect(seen[seen.length - 1]).toBe('finish');
    expect(e.state).toBe('over');
    expect(e.win).toBe(true);
    expect(e.clean + e.hits).toBeGreaterThan(0);
  });

  it('без тренировки удары отнимают жизни и могут закончить игру', () => {
    const e = new GameEngine({ difficulty: DIFFICULTIES.hard, practice: false, lines, endTime: 120, seed: 5 });
    // шарик всё время под потолком — рано или поздно врежется
    for (let i = 0; i < 60 * 120 && e.state !== 'over'; i++) e.update(1 / 60, 1, null);
    expect(e.hits).toBeGreaterThan(0);
    expect(e.lives).toBeLessThan(DIFFICULTIES.hard.lives);
  });

  it('без тишины перед минусом игра начинается сразу', () => {
    const e = new GameEngine({ difficulty: DIFFICULTIES.easy, practice: true, lines, endTime: 20, seed: 1, preroll: 0 });
    e.update(1 / 60, 0, null);
    expect(e.drainEvents()[0]?.type).toBe('start');
    expect(e.state).toBe('playing');
  });

  it('уровень голоса 0 — низ, 1 — верх', () => {
    expect(ballYForLevel(0)).toBeGreaterThan(ballYForLevel(1));
  });
});
