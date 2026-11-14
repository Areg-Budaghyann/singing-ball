/**
 * Отрисовка игры на Canvas 2D. Ничего не знает о React и звуке — только читает состояние движка.
 * Включите ?debug=1 в адресе, чтобы видеть гарантированные проходы и FPS.
 */
import { WORLD } from '@/config/game';
import { clamp } from '@/lib/math';
import type { GameEngine } from '../engine/GameEngine';
import { transformPart } from '../obstacles/geometry';
import type { Collider } from '../obstacles/types';
import { onThemeChange, readTheme, type Theme } from './theme';

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export class CanvasRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private theme: Theme = readTheme();
  private readonly offTheme: () => void;
  private W = 0;
  private H = 0;
  private dpr = 1;
  /** высота игрового поля в пикселях */
  private U = 0;
  /** отступ поля сверху, если экран вытянут по вертикали */
  private oy = 0;
  private fps = 60;
  readonly debug: boolean;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D недоступен');
    this.ctx = ctx;
    this.offTheme = onThemeChange(() => (this.theme = readTheme()));
    this.debug = new URLSearchParams(window.location.search).has('debug');
  }

  /** ширина экрана в единицах поля */
  get viewUnits(): number {
    return this.U > 0 ? this.W / this.U : 1.6;
  }

  resize(width: number, height: number, dpr = window.devicePixelRatio || 1): void {
    this.dpr = Math.min(dpr, 2);
    this.W = width;
    this.H = height;
    this.canvas.width = Math.max(1, Math.round(width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(height * this.dpr));
    this.U = Math.min(height, width / WORLD.minAspect);
    this.oy = (height - this.U) / 2;
  }

  dispose(): void {
    this.offTheme();
  }

  draw(e: GameEngine, level: number, dt: number): void {
    const { ctx, W, H, U, theme: c } = this;
    if (U <= 0) return;
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, W, H);

    const sh = e.shake > 0 && !reduceMotion() ? e.shake * 22 : 0;
    ctx.save();
    ctx.translate((Math.random() - 0.5) * sh, this.oy + (Math.random() - 0.5) * sh);

    this.drawStage(e);
    this.drawObstacles(e);
    this.drawTrail(e);
    this.drawBall(e, level);
    this.drawMeter(level);
    this.drawFloaters(e);
    if (this.debug) this.drawDebug(e);

    ctx.restore();
  }

  private X(e: GameEngine, x: number): number {
    return (x - e.scroll) * this.U;
  }

  private drawStage(e: GameEngine): void {
    const { ctx, W, U, theme: c } = this;
    const g = ctx.createLinearGradient(0, 0, 0, U);
    g.addColorStop(0, c.stageTop);
    g.addColorStop(1, c.stageBottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, U);

    // нотный стан и тактовые черты — мир «едет» по нотам
    ctx.strokeStyle = c.staff;
    ctx.lineWidth = 1.5;
    for (let k = 0; k < 5; k++) {
      const y = Math.round((0.32 + k * 0.09) * U) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    const bar = 1.5;
    for (let x = Math.floor(e.scroll / bar) * bar; x < e.scroll + e.viewUnits + bar; x += bar) {
      const px = Math.round(this.X(e, x)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(px, 0.32 * U);
      ctx.lineTo(px, 0.68 * U);
      ctx.stroke();
    }
  }

  private pathCollider(e: GameEngine, col: Collider): void {
    const { ctx, U } = this;
    ctx.beginPath();
    if (col.shape === 'circle') {
      ctx.arc(this.X(e, col.c.x), col.c.y * U, col.r * U, 0, Math.PI * 2);
      return;
    }
    col.pts.forEach((p, i) => {
      const px = this.X(e, p.x);
      const py = p.y * U;
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.closePath();
  }

  private drawObstacles(e: GameEngine): void {
    const { ctx, W, U, theme: c } = this;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.5, U * 0.004);
    for (const o of e.obstacles) {
      const left = this.X(e, o.x);
      if (left > W + 40 || left + o.width * U < -40) continue;
      for (const part of o.parts) {
        const col = transformPart(part, o.x, e.clock);
        this.pathCollider(e, col);
        ctx.fillStyle = o.hit ? c.danger : part.accent ? (part.motion ? c.hazard : c.pipeEdge) : c.pipe;
        ctx.fill();
        ctx.strokeStyle = o.hit ? c.danger : c.pipeEdge;
        ctx.stroke();
      }
    }
  }

  private drawTrail(e: GameEngine): void {
    const { ctx, U, theme: c } = this;
    if (e.trail.length < 2) return;
    const bx = e.ballScreenX * U;
    const g = ctx.createLinearGradient(0, 0, bx, 0);
    g.addColorStop(0, withAlpha(c.ball, 0));
    g.addColorStop(1, withAlpha(c.ball, 0.85));
    ctx.strokeStyle = g;
    ctx.lineWidth = Math.max(2, WORLD.ballR * U * 0.45);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    e.trail.forEach((p, i) => {
      const px = this.X(e, p.x);
      const py = p.y * U;
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.stroke();
  }

  private drawBall(e: GameEngine, level: number): void {
    const { ctx, U, theme: c } = this;
    if (e.invulnerable && Math.floor(e.clock * 12) % 2 === 0) return; // мигание после удара
    const x = e.ballScreenX * U;
    const y = e.ballY * U;
    const r = WORLD.ballR * U;
    ctx.save();
    ctx.shadowColor = c.ball;
    ctx.shadowBlur = 6 + level * 26;
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, c.ballHi);
    g.addColorStop(0.55, c.ball);
    g.addColorStop(1, c.ball);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = c.ballInk;
    ctx.lineWidth = Math.max(2, r * 0.14);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  private drawMeter(level: number): void {
    const { ctx, W, U, theme: c } = this;
    const x = W - 16;
    const top = Math.max(72, U * 0.16);
    const bottom = U - 16;
    const h = Math.max(10, bottom - top);
    roundRect(ctx, x - 3, top, 6, h, 3);
    ctx.fillStyle = c.staff;
    ctx.fill();
    const fh = h * clamp(level, 0, 1);
    if (fh > 1) {
      roundRect(ctx, x - 3, bottom - fh, 6, fh, 3);
      ctx.fillStyle = c.ball;
      ctx.fill();
    }
  }

  private drawFloaters(e: GameEngine): void {
    const { ctx, U, theme: c } = this;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.max(13, Math.round(U * 0.04))}px Unbounded, "Arial Black", sans-serif`;
    for (const f of e.floaters) {
      const age = e.clock - f.born;
      ctx.globalAlpha = clamp(1 - age / 0.9, 0, 1);
      ctx.fillStyle = f.kind === 'ok' ? c.ok : c.danger;
      ctx.fillText(f.text, this.X(e, f.x) + 0.04 * U, (f.y - age * 0.09) * U);
    }
    ctx.globalAlpha = 1;
  }

  private drawDebug(e: GameEngine): void {
    const { ctx, U, theme: c } = this;
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = c.ok;
    for (const o of e.obstacles) {
      const { center, half } = o.corridor;
      ctx.fillRect(this.X(e, o.x), (center - half) * U, o.width * U, half * 2 * U);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = c.muted;
    ctx.font = '600 12px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`fps ${this.fps.toFixed(0)} · t ${e.t.toFixed(2)} · seed ${e.seed} · obstacles ${e.obstacles.length}`, 12, U - 10);
    ctx.restore();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** '#rrggbb' + прозрачность → 'rgba(...)'. Другие форматы возвращаются как есть. */
function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
