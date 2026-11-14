/**
 * Конструкторы фигур. Каждый получает «зону» — вертикальную полосу, свободную от прохода, —
 * и возвращает фигуру, которая целиком (вместе со своим движением) остаётся внутри зоны.
 * Если зона слишком узкая для фигуры, конструктор возвращает null.
 *
 * Чтобы добавить новую фигуру: напишите конструктор, добавьте вид в ObstacleKind,
 * зарегистрируйте в BUILDERS и задайте веса в config/game.ts.
 */
import type { Rng } from '@/lib/rng';
import type { Vec2 } from '@/lib/math';
import { convexHull, rectPoly, rotateAround } from './geometry';
import type { Anchor, ObstacleKind, Part, ShapeBuild, Zone } from './types';

/** насколько прикреплённые фигуры заходят за край экрана */
const OVER = 0.06;

export type Builder = (rng: Rng, zone: Zone, anchor: Anchor) => ShapeBuild | null;

const zoneHeight = (z: Zone) => z.bottom - z.top;

/** Край экрана, к которому крепится фигура, и направление «внутрь поля». */
function edgeOf(zone: Zone, anchor: Anchor) {
  return anchor === 'top' ? { edge: zone.top, dir: 1 } : { edge: zone.bottom, dir: -1 };
}

/** Прямоугольник от края (с заходом за экран) до глубины depth. */
function fromEdge(x0: number, x1: number, edge: number, dir: number, depth: number, extraOver = 0): Vec2[] {
  return rectPoly(x0, edge - dir * (OVER + extraOver), x1, edge + dir * depth);
}

const pillar: Builder = (rng, zone, anchor) => {
  const H = zoneHeight(zone);
  if (H < 0.03) return null;
  const { edge, dir } = edgeOf(zone, anchor);
  const w = rng.range(0.1, 0.16);
  const capH = Math.min(0.022, H * 0.5);
  const over = w * 0.12;
  return {
    kind: 'pillar',
    width: w + over * 2,
    parts: [
      { shape: 'poly', pts: fromEdge(over, over + w, edge, dir, H) },
      { shape: 'poly', pts: rectPoly(0, edge + dir * (H - capH), w + over * 2, edge + dir * H), accent: true },
    ],
  };
};

const spikes: Builder = (rng, zone, anchor) => {
  const H = zoneHeight(zone);
  if (H < 0.05) return null;
  const { edge, dir } = edgeOf(zone, anchor);
  const n = rng.int(2, 4);
  const tallest = rng.int(0, n - 1);
  const parts: Part[] = [];
  let x = 0;
  let width = 0;
  for (let i = 0; i < n; i++) {
    const w = rng.range(0.055, 0.085);
    const depth = Math.max(Math.min(H, 0.05), H * (i === tallest ? rng.range(0.92, 1) : rng.range(0.55, 0.95)));
    parts.push({
      shape: 'poly',
      pts: [
        { x, y: edge - dir * OVER },
        { x: x + w, y: edge - dir * OVER },
        { x: x + w / 2, y: edge + dir * depth },
      ],
    });
    width = Math.max(width, x + w);
    x += w * rng.range(0.82, 1);
  }
  // основание «гребёнки»
  parts.unshift({ shape: 'poly', pts: fromEdge(0, width, edge, dir, Math.min(0.02, H * 0.3)) });
  return { kind: 'spikes', width, parts };
};

const rock: Builder = (rng, zone, anchor) => {
  const H = zoneHeight(zone);
  if (H < 0.05) return null;
  const { edge, dir } = edgeOf(zone, anchor);
  const w = rng.range(0.14, 0.3);
  const reach = H * rng.range(0.78, 1);
  const pts: Vec2[] = [
    { x: 0, y: edge - dir * OVER },
    { x: w, y: edge - dir * OVER },
    { x: rng.range(0.25, 0.75) * w, y: edge + dir * reach },
  ];
  const k = rng.int(3, 6);
  for (let i = 0; i < k; i++) pts.push({ x: rng.range(0, w), y: edge + dir * reach * rng.range(0.1, 1) });
  return { kind: 'rock', width: w, parts: [{ shape: 'poly', pts: convexHull(pts) }] };
};

const piston: Builder = (rng, zone, anchor) => {
  const H = zoneHeight(zone);
  if (H < 0.12) return null;
  const { edge, dir } = edgeOf(zone, anchor);
  const w = rng.range(0.09, 0.13);
  const amp = rng.range(0.03, Math.min(0.09, H * 0.35));
  const depth = H - amp; // крайнее положение = depth + amp = H, не задевает проход
  const motion = { type: 'bob' as const, amp, freq: rng.range(0.45, 1.1), phase: rng.range(0, Math.PI * 2) };
  const capH = 0.022;
  const over = w * 0.15;
  return {
    kind: 'piston',
    width: w + over * 2,
    parts: [
      { shape: 'poly', pts: fromEdge(over, over + w, edge, dir, depth, amp), motion, accent: true },
      { shape: 'poly', pts: rectPoly(0, edge + dir * (depth - capH), w + over * 2, edge + dir * depth), motion },
    ],
  };
};

const sweeper: Builder = (rng, zone, anchor) => {
  const H = zoneHeight(zone);
  if (H < 0.1) return null;
  const { edge } = edgeOf(zone, anchor);
  const t = 0.028;
  const reach = Math.min(H, 0.24) * rng.range(0.8, 1); // радиус заметания ≤ H
  const len = Math.sqrt(Math.max(0, reach * reach - (t * t) / 4));
  const pivot = { x: reach, y: edge };
  const motion = { type: 'spin' as const, pivot, speed: rng.sign() * rng.range(1.3, 2.4), phase: rng.range(0, Math.PI) };
  return {
    kind: 'sweeper',
    width: reach * 2,
    parts: [
      { shape: 'poly', pts: rectPoly(pivot.x - len, edge - t / 2, pivot.x + len, edge + t / 2), motion, accent: true },
      { shape: 'circle', c: { x: pivot.x, y: edge }, r: Math.min(0.022, H * 0.2) },
    ],
  };
};

const orb: Builder = (rng, zone) => {
  const H = zoneHeight(zone);
  if (H < 0.09) return null;
  const r = rng.range(0.035, Math.min(0.085, H / 2 - 0.005));
  const free = (H - 2 * r) / 2;
  let amp = 0;
  if (free > 0.015 && rng.chance(0.45)) amp = rng.range(0.01, Math.min(0.06, free));
  const cy = rng.range(zone.top + r + amp, zone.bottom - r - amp);
  const motion = amp ? { type: 'bob' as const, amp, freq: rng.range(0.4, 0.9), phase: rng.range(0, Math.PI * 2) } : undefined;
  return { kind: 'orb', width: 2 * r, parts: [{ shape: 'circle', c: { x: r, y: cy }, r, motion, accent: !!motion }] };
};

const crystal: Builder = (rng, zone) => {
  const H = zoneHeight(zone);
  if (H < 0.1) return null;
  const R = rng.range(0.045, Math.min(0.1, H / 2 - 0.005));
  const center = { x: R, y: rng.range(zone.top + R, zone.bottom - R) };
  const n = rng.int(5, 8);
  const pts: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rng.range(-0.3, 0.3);
    pts.push(rotateAround({ x: center.x + R * rng.range(0.6, 1), y: center.y }, center, a));
  }
  const motion = rng.chance(0.5)
    ? { type: 'spin' as const, pivot: center, speed: rng.sign() * rng.range(0.6, 1.5), phase: 0 }
    : undefined;
  return { kind: 'crystal', width: 2 * R, parts: [{ shape: 'poly', pts: convexHull(pts), motion, accent: !!motion }] };
};

const spinner: Builder = (rng, zone) => {
  const H = zoneHeight(zone);
  if (H < 0.14) return null;
  const t = 0.026;
  const reach = rng.range(0.06, Math.min(0.13, H / 2 - 0.005));
  const len = Math.sqrt(Math.max(0, reach * reach - (t * t) / 4));
  const pivot = { x: reach, y: rng.range(zone.top + reach, zone.bottom - reach) };
  const motion = { type: 'spin' as const, pivot, speed: rng.sign() * rng.range(1.2, 2.4), phase: rng.range(0, Math.PI) };
  return {
    kind: 'spinner',
    width: reach * 2,
    parts: [
      { shape: 'poly', pts: rectPoly(pivot.x - len, pivot.y - t / 2, pivot.x + len, pivot.y + t / 2), motion, accent: true },
      { shape: 'circle', c: { ...pivot }, r: 0.018 },
    ],
  };
};

export const BUILDERS: Record<ObstacleKind, Builder> = { pillar, spikes, rock, piston, sweeper, orb, crystal, spinner };
