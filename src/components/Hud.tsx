import type { HudSnapshot } from '@/game/GameSession';

export function Hud({ hud, onPause }: { hud: HudSnapshot; onPause(): void }) {
  return (
    <div className="hud">
      <div>
        <div className="score">{hud.score.toLocaleString('ru-RU')}</div>
        <div className="combo">{hud.combo >= 3 ? `серия ×${hud.combo}` : ''}</div>
      </div>
      <div className="hud-right">
        {hud.practice ? (
          <div className="lives practice">тренировка</div>
        ) : (
          <div className="lives" aria-label={`Жизни: ${hud.lives}`}>
            {'♥'.repeat(Math.max(0, hud.lives))}
            {'♡'.repeat(Math.max(0, hud.maxLives - hud.lives))}
          </div>
        )}
        <button className="icon-btn" onClick={onPause} aria-label="Пауза">
          ❚❚
        </button>
      </div>
    </div>
  );
}
