import { describe, expect, it } from 'vitest';
import { DIFFICULTIES, WORLD } from '@/config/game';
import { ObstacleGenerator } from './generator';
import { circleHitsCollider, convexHull, partSweptBounds, pointInConvex, transformPart } from './geometry';
import type { Obstacle } from './types';

function generate(seed: number, diffId: keyof typeof DIFFICULTIES, count: number): Obstacle[] {
  const gen = new ObstacleGenerator(DIFFICULTIES[diffId], seed);
  const out: Obstacle[] = [];
  let x = 0;
  for (let i = 0; i < count; i++) {
    const o = gen.create(x, { rest: i % 7 === 3 });
    out.push(o);
    x += o.width + gen.nextGap();
  }
  return out;
}

describe('генератор преград', () => {
  for (const diffId of Object.keys(DIFFICULTIES) as (keyof typeof DIFFICULTIES)[]) {
    it(`${diffId}: фигуры никогда не заходят в гарантированный проход`, () => {
      const eps = 1e-9;
      for (let seed = 1; seed <= 250; seed++) {
        for (const o of generate(seed, diffId, 40)) {
          const { center, half } = o.corridor;
          expect(o.parts.length).toBeGreaterThan(0);
          for (const part of o.parts) {
            const b = partSweptBounds(part);
            // по X фигура не выходит за ширину преграды
            expect(b.minX).toBeGreaterThanOrEqual(-eps);
            expect(b.maxX).toBeLessThanOrEqual(o.width + eps);
            // по Y — целиком выше или целиком ниже прохода
            const above = b.maxY <= center - half + eps;
            const below = b.minY >= center + half - eps;
            expect(above || below).toBe(true);
          }
        }
      }
    });

    it(`${diffId}: шарик помещается в проход и может до него дотянуться`, () => {
      const r = WORLD.ballR;
      const ballTop = WORLD.margin + r;
      const ballBottom = 1 - WORLD.margin - r;
      for (let seed = 1; seed <= 100; seed++) {
        for (const o of generate(seed, diffId, 40)) {
          const { center, half } = o.corridor;
          const lo = Math.max(center - half + r, ballTop);
          const hi = Math.min(center + half - r, ballBottom);
          expect(hi - lo).toBeGreaterThan(0.02);
        }
      }
    });
  }

  it('во время паузы проход у самого низа: молчащий шарик проходит', () => {
    const gen = new ObstacleGenerator(DIFFICULTIES.hard, 42);
    const restY = 1 - WORLD.margin - WORLD.ballR;
    for (let i = 0; i < 200; i++) {
      const o = gen.create(i, { rest: true });
      for (const p of o.parts) {
        for (const t of [0, 0.3, 0.9, 1.7]) {
          for (let k = 0; k <= 10; k++) {
            const col = transformPart(p, o.x, t);
            expect(circleHitsCollider(o.x + (o.width * k) / 10, restY, WORLD.ballR, col)).toBe(false);
          }
        }
      }
    }
  });

  it('один и тот же seed даёт одну и ту же трассу', () => {
    expect(JSON.stringify(generate(7, 'normal', 30))).toBe(JSON.stringify(generate(7, 'normal', 30)));
    expect(JSON.stringify(generate(7, 'normal', 30))).not.toBe(JSON.stringify(generate(8, 'normal', 30)));
  });

  it('встречаются все виды фигур', () => {
    const kinds = new Set(generate(3, 'hard', 600).flatMap(o => o.kinds));
    for (const k of ['pillar', 'spikes', 'rock', 'piston', 'sweeper', 'orb', 'crystal', 'spinner']) expect(kinds.has(k as never)).toBe(true);
  });
});

describe('геометрия', () => {
  const square = convexHull([
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
    { x: 0.5, y: 0.5 },
  ]);

  it('выпуклая оболочка отбрасывает внутренние точки', () => {
    expect(square).toHaveLength(4);
  });

  it('точка в многоугольнике и столкновение круга', () => {
    expect(pointInConvex({ x: 0.5, y: 0.5 }, square)).toBe(true);
    expect(pointInConvex({ x: 1.5, y: 0.5 }, square)).toBe(false);
    expect(circleHitsCollider(1.05, 0.5, 0.1, { shape: 'poly', pts: square })).toBe(true);
    expect(circleHitsCollider(1.2, 0.5, 0.1, { shape: 'poly', pts: square })).toBe(false);
    expect(circleHitsCollider(0, 0, 0.1, { shape: 'circle', c: { x: 0.15, y: 0 }, r: 0.1 })).toBe(true);
  });
});
