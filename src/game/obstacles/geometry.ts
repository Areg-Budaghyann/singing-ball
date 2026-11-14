import type { Vec2 } from '@/lib/math';
import { TAU } from '@/lib/math';
import type { Bounds, Collider, Motion, Part } from './types';

export const rectPoly = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

export function rotateAround(p: Vec2, pivot: Vec2, angle: number): Vec2 {
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const dx = p.x - pivot.x;
  const dy = p.y - pivot.y;
  return { x: pivot.x + dx * c - dy * s, y: pivot.y + dx * s + dy * c };
}

/** Выпуклая оболочка (монотонная цепь Эндрю). Возвращает вершины по порядку обхода. */
export function convexHull(points: readonly Vec2[]): Vec2[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length <= 2) return pts;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function motionOffset(m: Motion | undefined, time: number): { dy: number; angle: number; pivot?: Vec2 } {
  if (!m) return { dy: 0, angle: 0 };
  if (m.type === 'bob') return { dy: m.amp * Math.sin(TAU * m.freq * time + m.phase), angle: 0 };
  return { dy: 0, angle: m.phase + m.speed * time, pivot: m.pivot };
}

/** Часть преграды → коллайдер в мировых координатах в момент time. */
export function transformPart(part: Part, offsetX: number, time: number): Collider {
  const { dy, angle, pivot } = motionOffset(part.motion, time);
  const move = (p: Vec2): Vec2 => {
    const r = pivot && angle ? rotateAround(p, pivot, angle) : p;
    return { x: r.x + offsetX, y: r.y + dy };
  };
  if (part.shape === 'poly') return { shape: 'poly', pts: part.pts.map(move) };
  return { shape: 'circle', c: move(part.c), r: part.r };
}

/** Сдвигает часть по X (используется при центровке фигур внутри преграды). */
export function shiftPart(part: Part, dx: number): Part {
  const sh = (p: Vec2): Vec2 => ({ x: p.x + dx, y: p.y });
  const motion: Motion | undefined =
    part.motion?.type === 'spin' ? { ...part.motion, pivot: sh(part.motion.pivot) } : part.motion;
  if (part.shape === 'poly') return { ...part, pts: part.pts.map(sh), motion };
  return { ...part, c: sh(part.c), motion };
}

/** Габариты части с учётом всего её движения за любое время (консервативно). */
export function partSweptBounds(part: Part): Bounds {
  const m = part.motion;
  if (m?.type === 'spin') {
    const reach =
      part.shape === 'poly'
        ? Math.max(...part.pts.map(p => Math.hypot(p.x - m.pivot.x, p.y - m.pivot.y)))
        : Math.hypot(part.c.x - m.pivot.x, part.c.y - m.pivot.y) + part.r;
    return { minX: m.pivot.x - reach, maxX: m.pivot.x + reach, minY: m.pivot.y - reach, maxY: m.pivot.y + reach };
  }
  const amp = m?.type === 'bob' ? Math.abs(m.amp) : 0;
  if (part.shape === 'circle') {
    return { minX: part.c.x - part.r, maxX: part.c.x + part.r, minY: part.c.y - part.r - amp, maxY: part.c.y + part.r + amp };
  }
  const xs = part.pts.map(p => p.x);
  const ys = part.pts.map(p => p.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys) - amp, maxY: Math.max(...ys) + amp };
}

function distPointSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2)) : 0;
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}

/** Точка внутри выпуклого многоугольника (любое направление обхода). */
export function pointInConvex(p: Vec2, pts: readonly Vec2[]): boolean {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross !== 0) {
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
  }
  return true;
}

export function circleHitsCollider(cx: number, cy: number, r: number, col: Collider): boolean {
  if (col.shape === 'circle') return Math.hypot(cx - col.c.x, cy - col.c.y) < r + col.r;
  const p = { x: cx, y: cy };
  if (pointInConvex(p, col.pts)) return true;
  for (let i = 0; i < col.pts.length; i++) {
    if (distPointSegment(p, col.pts[i]!, col.pts[(i + 1) % col.pts.length]!) < r) return true;
  }
  return false;
}
