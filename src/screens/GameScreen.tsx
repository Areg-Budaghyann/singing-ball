import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Hud } from '@/components/Hud';
import { LyricsBar } from '@/components/LyricsBar';
import { DIFFICULTIES } from '@/config/game';
import { GameSession, type HudSnapshot } from '@/game/GameSession';
import { selectCurrentSong, useAppStore } from '@/store/appStore';

const LOADING_HUD: HudSnapshot = {
  phase: 'loading', countdown: '', score: 0, combo: 0, lives: 0, maxLives: 0, practice: false,
  lyricKey: '', lyricText: '', lyricSinging: false, nextText: '', progress: 0,
  vocalAvailable: false, vocalOn: false, micActive: false, notice: '', error: '',
};
const noopSubscribe = () => () => {};
const loadingSnapshot = () => LOADING_HUD;

function useHud(session: GameSession | null): HudSnapshot {
  return useSyncExternalStore(session?.subscribe ?? noopSubscribe, session?.getHud ?? loadingSnapshot);
}

export function GameScreen() {
  const run = useAppStore(s => s.run);
  const song = useAppStore(selectCurrentSong);
  const settings = useAppStore(s => s.settings);
  const finishRun = useAppStore(s => s.finishRun);
  const startRun = useAppStore(s => s.startRun);
  const go = useAppStore(s => s.go);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [session, setSession] = useState<GameSession | null>(null);
  const hud = useHud(session);

  // новая сессия на каждый забег (run.id меняется при «Ещё раз» и «Начать заново»)
  useEffect(() => {
    if (!run || !song || !canvasRef.current || !stageRef.current) return;
    const s = new GameSession({
      song,
      difficulty: DIFFICULTIES[settings.difficulty],
      practice: settings.practice,
      tempo: settings.tempo,
      vocalGuide: settings.vocalGuide,
      seed: run.seed,
      onFinish: finishRun,
    });
    s.attach(canvasRef.current, stageRef.current);
    setSession(s);
    s.init()
      .then(() => s.start())
      .catch(() => {
        /* ошибка уже в HUD */
      });
    return () => {
      s.dispose();
      setSession(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.id]);

  // клавиатура и сворачивание вкладки
  useEffect(() => {
    if (!session) return;
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        session.setHold(true);
      } else if (e.code === 'KeyV') session.setVocalHeld(true);
      else if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        session.togglePause();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') session.setHold(false);
      else if (e.code === 'KeyV') session.setVocalHeld(false);
    };
    const hidden = () => document.hidden && session.pause();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [session]);

  const hold = (v: boolean) => () => session?.setHold(v);
  const vocal = (v: boolean) => () => session?.setVocalHeld(v);

  return (
    <main className="screen game">
      <div
        className="stage"
        ref={stageRef}
        onPointerDown={e => !(e.target as HTMLElement).closest('button') && session?.setHold(true)}
        onPointerUp={hold(false)}
        onPointerCancel={hold(false)}
        onPointerLeave={hold(false)}
      >
        <canvas ref={canvasRef} />
        <Hud hud={hud} onPause={() => session?.togglePause()} />

        {hud.countdown && (
          <div className="countdown" key={hud.countdown}>
            {hud.countdown}
          </div>
        )}
        {hud.notice && <div className="pill toast">{hud.notice}</div>}
        {!hud.micActive && hud.phase !== 'loading' && hud.phase !== 'error' && (
          <div className="pill kbd-hint">Без микрофона: удерживайте пробел или палец на поле</div>
        )}

        {hud.vocalAvailable && (
          <button
            className={hud.vocalOn ? 'vocal-btn on' : 'vocal-btn'}
            onPointerDown={vocal(true)}
            onPointerUp={vocal(false)}
            onPointerLeave={vocal(false)}
            onPointerCancel={vocal(false)}
            onContextMenu={e => e.preventDefault()}
          >
            Плюс <kbd>V</kbd>
          </button>
        )}

        {hud.phase === 'loading' && (
          <div className="overlay">
            <p className="muted">Загружаю песню…</p>
          </div>
        )}
        {hud.phase === 'error' && (
          <div className="overlay">
            <div className="ov-card">
              <h2>Не получилось начать</h2>
              <p className="err">{hud.error}</p>
              <button className="btn primary" onClick={() => go('menu')}>
                Вернуться к песням
              </button>
            </div>
          </div>
        )}
        {hud.phase === 'paused' && (
          <div className="overlay">
            <div className="ov-card">
              <h2>Пауза</h2>
              <button className="btn primary" autoFocus onClick={() => session?.resume()}>
                Продолжить
              </button>
              <button className="btn" onClick={() => run && startRun(run.seed)}>
                Начать заново
              </button>
              <button className="btn ghost" onClick={() => go('menu')}>
                Выйти к песням
              </button>
            </div>
          </div>
        )}
      </div>
      <LyricsBar session={session} hud={hud} />
    </main>
  );
}
