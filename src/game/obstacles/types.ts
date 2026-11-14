import type { Vec2 } from '@/lib/math';

/**
 * Виды фигур.
 * Прикреплённые к краю поля: pillar (столб), spikes (шипы), rock (скала случайной формы),
 * piston (поршень, ходит вверх-вниз), sweeper (лопасть, вращается у края).
 * Парящие: orb (шар), crystal (кристалл случайной формы), spinner (вращающаяся планка).
 */
export type ObstacleKind = 'pillar' | 'spikes' | 'rock' | 'piston' | 'sweeper' | 'orb' | 'crystal' | 'spinner';

export type Motion =
  /** вращение вокруг точки, рад/с */
  | { type: 'spin'; pivot: Vec2; speed: number; phase: number }
  /** покачивание по вертикали: amp — амплитуда, freq — Гц */
  | { type: 'bob'; amp: number; freq: number; phase: number };

/** Часть фигуры в локальных координатах преграды (x от 0 до width). */
export type Part =
  | { shape: 'poly'; pts: Vec2[]; motion?: Motion; accent?: boolean }
  | { shape: 'circle'; c: Vec2; r: number; motion?: Motion; accent?: boolean };

/** Часть фигуры в мировых координатах в конкретный момент времени. */
export type Collider = { shape: 'poly'; pts: Vec2[] } | { shape: 'circle'; c: Vec2; r: number };

/** Гарантированный проход: в нём точно нет фигур. */
export interface Corridor {
  center: number;
  half: number;
}

/** Вертикальная полоса, где можно ставить фигуры: от top до bottom. */
export interface Zone {
  top: number;
  bottom: number;
}

export type Anchor = 'top' | 'bottom';

export interface ShapeBuild {
  kind: ObstacleKind;
  width: number;
  parts: Part[];
}

export interface Obstacle {
  id: number;
  /** левая граница в мировых координатах */
  x: number;
  width: number;
  kinds: ObstacleKind[];
  parts: Part[];
  corridor: Corridor;
  /** преграда пришлась на паузу в песне: проход внизу, можно молчать */
  rest: boolean;
  passed: boolean;
  hit: boolean;
  /** задета во время неуязвимости — без очков, но и без штрафа */
  ghost: boolean;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}
