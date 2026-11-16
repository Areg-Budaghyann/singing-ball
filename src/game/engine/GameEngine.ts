/**
 * Логика игры без DOM, звука и React: время, прокрутка, шарик, преграды, очки.
 * Каждый кадр вызывается update(dt, level, trackTime). Это ядро удобно переносить
 * в Unity почти один к одному (MonoBehaviour.Update ↔ update).
 */
import { SCORING, WORLD, type Difficulty } from '@/config/game';
import { damp, type Vec2 } from '@/lib/math';
import { isSingingAt, type LyricLine } from '@/lyrics/parse';
import { ObstacleGenerator } from '../obstacles/generator';
import { circleHitsCollider, transformPart } from '../obstacles/geometry';
import type { Obstacle } from '../obstacles/types';

export type EngineState = 'countdown' | 'playing' | 'over';

export interface Floater {
  x: number;
  y: number;
  text: string;
  kind: 'ok' | 'bad';
  born: number;
}

export type EngineEvent =
  | { type: 'start' }
  | { type: 'pass'; points: number }
  | { type: 'hit'; livesLeft: number }
  | { type: 'finish'; win: boolean };

export interface EngineOptions {
  difficulty: Difficulty;
  practice: boolean;
  lines: LyricLine[];
  endTime: number;
  seed: number;
  /** тишина до старта минуса, с (по умолчанию — весь отсчёт) */
  preroll?: number;
}

export interface RunStats {
  win: boolean;
  score: number;
  clean: number;
  hits: number;
  maxCombo: number;
  accuracy: number;
  seed: number;
}

/** Высота шарика (0 — верх) для уровня голоса 0..1. */
export function ballYForLevel(level: number): number {
  const top = WORLD.margin + WORLD.ballR;
  const bottom = 1 - WORLD.margin - WORLD.ballR;
  return bottom - level * (bottom - top);
}

export class GameEngine {
  readonly diff: Difficulty;
  readonly practice: boolean;
  readonly lines: LyricLine[];
  readonly endTime: number;
  readonly seed: number;

  state: EngineState = 'countdown';
  /** время песни, с (отрицательное, пока минус ещё не начался) */
  t: number;
  /** игровые часы: идут только когда игра не на паузе; от них зависит движение фигур */
  clock = 0;
  /** пройденное расстояние = левый край экрана в мировых координатах */
  scroll = 0;
  /** ширина экрана в единицах поля (задаёт рендер) */
  viewUnits = 1.6;

  ballY = ballYForLevel(0);
  obstacles: Obstacle[] = [];
  floaters: Floater[] = [];
  trail: Vec2[] = [];

  lives: number;
  score = 0;
  combo = 0;
  maxCombo = 0;
  clean = 0;
  hits = 0;
  invulnUntil = -1;
  shake = 0;
  win = false;

  private readonly gen: ObstacleGenerator;
  private nextSpawn: number | null = null;
  private spawnDone = false;
  private events: EngineEvent[] = [];

  constructor(opts: EngineOptions) {
    this.diff = opts.difficulty;
    this.practice = opts.practice;
    this.lines = opts.lines;
    this.endTime = opts.endTime;
    this.seed = opts.seed;
    this.t = -(opts.preroll ?? WORLD.countdown);
    this.lives = opts.difficulty.lives;
    this.gen = new ObstacleGenerator(opts.difficulty, opts.seed);
  }

  /** X шарика на экране, в единицах поля от левого края. */
  get ballScreenX(): number {
    return WORLD.ballXFrac * this.viewUnits;
  }

  /** X шарика в мировых координатах. */
  get ballX(): number {
    return this.scroll + this.ballScreenX;
  }

  get invulnerable(): boolean {
    return this.clock < this.invulnUntil;
  }

  setViewUnits(units: number): void {
    if (Number.isFinite(units) && units > 0) this.viewUnits = units;
  }

  drainEvents(): EngineEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /**
   * @param dt — секунды с прошлого кадра
   * @param level — громкость голоса 0..1
   * @param trackTime — время минусовки, если она играет (тогда оно главнее своих часов)
   */
  update(dt: number, level: number, trackTime: number | null): void {
    if (this.state === 'over') return;
    this.clock += dt;
    this.t = trackTime ?? this.t + dt;

    if (this.state === 'countdown' && this.t >= 0) {
      this.state = 'playing';
      this.t = 0;
      this.events.push({ type: 'start' });
    }

    this.scroll += this.diff.speed * dt;
    if (this.state === 'playing') this.spawn();

    this.ballY = damp(this.ballY, ballYForLevel(level), WORLD.follow, dt);
    this.collide();
    if (this.state !== 'playing' && this.state !== 'countdown') return;

    this.trail.push({ x: this.ballX, y: this.ballY });
    while (this.trail.length && this.ballX - this.trail[0]!.x > this.ballScreenX + 0.05) this.trail.shift();
    this.floaters = this.floaters.filter(f => this.clock - f.born < 0.9);
    this.shake = Math.max(0, this.shake - dt);

    if (this.state === 'playing' && this.t >= this.endTime) this.finish(true);
  }

  /** Завершить досрочно (например, закончилась минусовка). */
  finish(win: boolean): void {
    if (this.state === 'over') return;
    this.state = 'over';
    this.win = win;
    this.events.push({ type: 'finish', win });
  }

  stats(): RunStats {
    const total = this.clean + this.hits;
    return {
      win: this.win,
      score: this.score,
      clean: this.clean,
      hits: this.hits,
      maxCombo: this.maxCombo,
      accuracy: total ? Math.round((100 * this.clean) / total) : 0,
      seed: this.seed,
    };
  }

  private spawn(): void {
    if (this.spawnDone) return;
    const edge = this.scroll + this.viewUnits + 0.4;
    let x: number = this.nextSpawn ?? this.scroll + this.viewUnits + 0.1;
    const span = 0.25 / this.diff.speed; // сколько секунд шарик проходит сквозь преграду (с запасом)
    while (x < edge) {
      const tArrive = this.t + (x + 0.1 - this.ballX) / this.diff.speed;
      if (tArrive > this.endTime - 0.6) {
        this.spawnDone = true;
        return;
      }
      const rest =
        !isSingingAt(this.lines, tArrive - span) &&
        !isSingingAt(this.lines, tArrive) &&
        !isSingingAt(this.lines, tArrive + span);
      const o = this.gen.create(x, { rest });
      this.obstacles.push(o);
      x = o.x + o.width + this.gen.nextGap();
    }
    this.nextSpawn = x;
  }

  private collide(): void {
    const bx = this.ballX;
    const by = this.ballY;
    const r = WORLD.ballR;
    for (const o of this.obstacles) {
      const right = o.x + o.width;
      if (!o.hit && right > bx - r && o.x < bx + r) {
        const touch = o.parts.some(p => circleHitsCollider(bx, by, r, transformPart(p, o.x, this.clock)));
        if (touch) {
          if (this.invulnerable) o.ghost = true;
          else {
            this.onHit(o);
            if (this.state === 'over') return;
          }
        }
      }
      if (!o.passed && right < bx - r) {
        o.passed = true;
        if (!o.hit && !o.ghost) this.onPass();
      }
    }
    this.obstacles = this.obstacles.filter(o => o.x + o.width > this.scroll - 0.4);
  }

  private onHit(o: Obstacle): void {
    o.hit = true;
    this.hits++;
    this.combo = 0;
    this.invulnUntil = this.clock + WORLD.invuln;
    this.shake = 0.35;
    if (this.practice) {
      this.score = Math.max(0, this.score - SCORING.practicePenalty);
      this.floater(`−${SCORING.practicePenalty}`, 'bad');
    } else {
      this.lives--;
      this.floater('−♥', 'bad');
    }
    this.events.push({ type: 'hit', livesLeft: this.lives });
    if (!this.practice && this.lives <= 0) this.finish(false);
  }

  private onPass(): void {
    this.clean++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    const points = Math.round(SCORING.pass * (1 + Math.min(this.combo - 1, SCORING.comboCap) * SCORING.comboStep));
    this.score += points;
    this.floater(`+${points}`, 'ok');
    this.events.push({ type: 'pass', points });
  }

  private floater(text: string, kind: Floater['kind']): void {
    this.floaters.push({ x: this.ballX, y: this.ballY - 0.08, text, kind, born: this.clock });
  }
}
