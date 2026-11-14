import { useEffect, useRef } from 'react';
import type { GameSession, HudSnapshot } from '@/game/GameSession';

/** Караоке-строка: подсветка двигается каждый кадр через CSS-переменную, без перерисовки React. */
export function LyricsBar({ session, hud }: { session: GameSession | null; hud: HudSnapshot }) {
  const fillRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!session) return;
    return session.onFrame(fill => fillRef.current?.style.setProperty('--p', `${(fill * 100).toFixed(1)}%`));
  }, [session]);

  return (
    <div className="lyrics">
      <div className="lyric-cur">
        <p key={hud.lyricKey}>
          {hud.lyricSinging ? (
            <span ref={fillRef} className="fill">
              {hud.lyricText}
            </span>
          ) : (
            <span className="rest">{hud.lyricText}</span>
          )}
        </p>
      </div>
      <div className="lyric-next">{hud.nextText}</div>
      <div className="prog" aria-hidden="true">
        <div style={{ width: `${hud.progress * 100}%` }} />
      </div>
    </div>
  );
}
