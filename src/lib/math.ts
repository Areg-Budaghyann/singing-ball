export interface Vec2 {
  x: number;
  y: number;
}

export const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Плавное приближение к цели, не зависящее от частоты кадров. rate — «скорость» в 1/с. */
export const damp = (current: number, target: number, rate: number, dt: number): number =>
  current + (target - current) * (1 - Math.exp(-rate * dt));

export function percentile(values: readonly number[], p: number, fallback = -60): number {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return fallback;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}

export const TAU = Math.PI * 2;
