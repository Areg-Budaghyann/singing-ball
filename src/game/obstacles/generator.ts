/**
 * Генератор случайных преград.
 *
 * Идея: для каждой преграды сначала выбирается «гарантированный проход» (corridor) —
 * вертикальный интервал, который плавно гуляет от преграды к преграде. Потом сверху и снизу
 * от прохода ставятся случайные фигуры случайных размеров. Фигуры никогда не заходят в проход,
 * поэтому трасса всегда проходима — и при этом ни одна песня не требует ручной разметки.
 *
 * Если шарик долетит до преграды во время паузы в песне, проход уходит к самому низу:
 * можно молчать и отдыхать.
 */
import { WORLD, type Difficulty } from '@/config/game';
import { clamp } from '@/lib/math';
import { createRng, type Rng } from '@/lib/rng';
import { shiftPart } from './geometry';
import { BUILDERS } from './shapes';
import type { Anchor, Obstacle, ObstacleKind, ShapeBuild, Zone } from './types';

export interface SpawnContext {
  rest: boolean;
}

export class ObstacleGenerator {
  private readonly rng: Rng;
  private lastCenter = 0.62;
  private nextId = 1;

  constructor(
    private readonly diff: Difficulty,
    seed: number,
  ) {
    this.rng = createRng(seed);
  }

  /** Расстояние до следующей преграды. */
  nextGap(): number {
    return this.rng.range(this.diff.gapMin, this.diff.gapMax);
  }

  create(x: number, ctx: SpawnContext): Obstacle {
    const { rng, diff } = this;
    const half = (diff.corridor * rng.range(0.92, 1.1)) / 2;
    const center = ctx.rest ? 1 - half : this.pickCenter(half);
    this.lastCenter = center;

    const topZone: Zone = { top: 0, bottom: center - half - WORLD.pad };
    const bottomZone: Zone = { top: center + half + WORLD.pad, bottom: 1 };

    let top: ShapeBuild | null = null;
    let bottom: ShapeBuild | null = null;
    for (let attempt = 0; attempt < 6 && !top && !bottom; attempt++) {
      top = this.buildSide(topZone, 'top');
      bottom = ctx.rest ? null : this.buildSide(bottomZone, 'bottom');
    }
    if (!top && !bottom) {
      top = BUILDERS.pillar(rng, topZone, 'top');
      if (!top) bottom = BUILDERS.pillar(rng, bottomZone, 'bottom');
    }

    const builds = [top, bottom].filter((b): b is ShapeBuild => b !== null);
    const width = Math.max(0.05, ...builds.map(b => b.width));
    const parts = builds.flatMap(b => b.parts.map(p => shiftPart(p, (width - b.width) / 2)));

    return {
      id: this.nextId++,
      x,
      width,
      kinds: builds.map(b => b.kind),
      parts,
      corridor: { center, half },
      rest: ctx.rest,
      passed: false,
      hit: false,
      ghost: false,
    };
  }

  private pickCenter(half: number): number {
    const { rng, diff } = this;
    const lo = half + 0.06;
    const hi = 1 - half - 0.06;
    if (this.lastCenter > hi) return hi - rng.range(0, diff.drift * 0.5); // мягкий выход из паузы
    if (diff.jumpChance > 0 && rng.chance(diff.jumpChance)) return rng.range(lo, hi);
    let step = rng.range(-diff.drift, diff.drift);
    if (Math.abs(step) < 0.05) step = rng.sign() * 0.05;
    return clamp(this.lastCenter + step, lo, hi);
  }

  private buildSide(zone: Zone, anchor: Anchor): ShapeBuild | null {
    const kind = this.rng.weighted<ObstacleKind | 'none'>(this.diff.weights);
    if (kind === 'none') return null;
    return BUILDERS[kind](this.rng, zone, anchor);
  }
}
