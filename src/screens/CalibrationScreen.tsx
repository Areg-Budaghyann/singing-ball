import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { resumeAudio } from '@/audio/audioContext';
import { mic } from '@/audio/MicInput';
import { audioSampler } from '@/audio/sampler';
import { voiceMeter } from '@/audio/VoiceMeter';
import { CalibrationRun, calibrationSeconds, type RunSnapshot } from '@/calibration/CalibrationRun';
import { CALIBRATION } from '@/config/game';
import { useAnimationFrame } from '@/hooks/useAnimationFrame';
import { clamp } from '@/lib/math';
import { loadSong } from '@/songs/repository';
import { selectCurrentSong, useAppStore } from '@/store/appStore';
import type { CalibrationMetrics } from '@/types/calibration';

type MicStatus = 'pending' | 'ok' | 'error';

const IDLE: RunSnapshot = { phase: 'idle', steps: [], index: 0, count: 0, error: '', notice: '' };
const noopSubscribe = () => () => {};
const idleSnapshot = () => IDLE;

/** Шкала «что слышит микрофон» во время замеров, дБ (до калибровки другой шкалы нет). */
const RAW_MIN = -85;
const RAW_MAX = -25;

export function CalibrationScreen() {
  const song = useAppStore(selectCurrentSong);
  const calibration = useAppStore(s => s.calibration);
  const sensitivity = useAppStore(s => s.sensitivity);
  const setCalibration = useAppStore(s => s.setCalibration);
  const setSensitivity = useAppStore(s => s.setSensitivity);
  const startRun = useAppStore(s => s.startRun);
  const go = useAppStore(s => s.go);

  const songHasAudio = !!song && (song.hasMinus || song.hasPlus);
  const [status, setStatus] = useState<MicStatus>(mic.ok ? 'ok' : 'pending');
  const [musicUrl, setMusicUrl] = useState<string | null>(null);
  const [musicLoading, setMusicLoading] = useState(songHasAudio);
  const [run, setRun] = useState<CalibrationRun | null>(null);
  const snap = useSyncExternalStore(run?.subscribe ?? noopSubscribe, run?.getSnapshot ?? idleSnapshot);

  const fillRef = useRef<HTMLDivElement>(null);
  const dbRef = useRef<HTMLSpanElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);

  const requestMic = async () => {
    setStatus('pending');
    setStatus((await mic.start()) ? 'ok' : 'error');
  };

  useEffect(() => {
    void requestMic();
  }, []);

  // минус песни — для шага «Музыка»: калибруем на той же музыке, что будет в игре
  useEffect(() => {
    if (!song || !songHasAudio) {
      setMusicLoading(false);
      return;
    }
    let cancelled = false;
    let release = () => {};
    setMusicLoading(true);
    loadSong(song)
      .then(loaded => {
        if (cancelled) return loaded.release();
        release = loaded.release;
        setMusicUrl(loaded.minusUrl ?? loaded.plusUrl ?? null);
      })
      .catch(e => {
        console.warn(e);
        if (!cancelled) setMusicUrl(null);
      })
      .finally(() => !cancelled && setMusicLoading(false));
    return () => {
      cancelled = true;
      release();
    };
  }, [song, songHasAudio]);

  useEffect(() => () => run?.dispose(), [run]);

  const measuring = snap.phase === 'countdown' || snap.phase === 'starting' || snap.phase === 'measure';

  useAnimationFrame(dt => {
    const frame = audioSampler.read();
    voiceMeter.update(dt, frame);
    run?.tick(dt, frame);

    const raw = clamp((voiceMeter.micDb - RAW_MIN) / (RAW_MAX - RAW_MIN), 0, 1);
    const value = measuring ? raw : voiceMeter.level;
    if (fillRef.current) fillRef.current.style.width = `${(value * 100).toFixed(1)}%`;
    if (dbRef.current) {
      dbRef.current.textContent = !frame ? 'нет микрофона' : measuring ? `${Math.round(voiceMeter.micDb)} дБ` : `голос ${Math.round(voiceMeter.db)} дБ`;
    }
    if (progressRef.current) progressRef.current.style.width = `${((run?.progress ?? 0) * 100).toFixed(1)}%`;
  });

  const begin = () => {
    void resumeAudio();
    run?.dispose();
    const r = new CalibrationRun({
      musicUrl,
      processing: mic.processing,
      deviceId: mic.deviceId,
      onDone: cal => setCalibration(cal),
    });
    setRun(r);
    r.start();
  };

  const onPlay = () => {
    void resumeAudio();
    startRun();
  };

  const meter = (
    <>
      <div className="meter" aria-hidden="true">
        <div className="meter-fill" ref={fillRef} />
        {!measuring && (
          <>
            <span className="meter-mark" style={{ left: `${CALIBRATION.quietTarget * 100}%` }} />
            <span className="meter-mark" style={{ left: `${CALIBRATION.loudTarget * 100}%` }} />
          </>
        )}
      </div>
      <div className="meter-labels">
        <span>{measuring ? 'тихо' : 'шарик внизу'}</span>
        <span ref={dbRef}>—</span>
        <span>{measuring ? 'громко' : 'шарик наверху'}</span>
      </div>
    </>
  );

  // ---------- идёт калибровка: крупно, чтобы было видно издалека ----------
  if (run && (measuring || snap.phase === 'failed')) {
    const step = snap.steps[snap.index]!;
    const failed = snap.phase === 'failed';
    let big: ReactNode = null;
    let small = '';
    if (snap.phase === 'countdown') {
      big = <span className="calib-count">{snap.count}</span>;
      small = 'Приготовьтесь';
    } else if (snap.phase === 'starting') {
      small = 'Включаю музыку…';
    } else if (snap.phase === 'measure') {
      small = `Слушаю… ${snap.count} с`;
    }

    return (
      <main className="screen scroll">
        <div className={`calib-stage step-${step.id}${failed ? ' failed' : ''}`} aria-live="polite">
          <ol className="calib-steps">
            {snap.steps.map((s, i) => (
              <li key={s.id} className={i < snap.index ? 'done' : i === snap.index ? 'on' : ''}>
                {s.title}
              </li>
            ))}
          </ol>
          <p className="calib-prompt">{failed ? `${step.title}: ещё раз` : step.prompt}</p>
          <p className="calib-detail">{failed ? <span className="err">{snap.error}</span> : step.detail}</p>
          <div className="calib-big">{big}</div>
          <p className="calib-small">{small}</p>
          <div className="calib-progress" aria-hidden="true">
            <div ref={progressRef} />
          </div>
          {meter}
          <div className="row center">
            {failed ? (
              <>
                <button className="btn primary" autoFocus onClick={() => run.retry()}>
                  Повторить шаг
                </button>
                <button className="btn" onClick={begin}>
                  Начать сначала
                </button>
                <button className="btn ghost" onClick={() => run.cancel()}>
                  Отменить
                </button>
              </>
            ) : (
              <button className="btn ghost" onClick={() => run.cancel()}>
                Отменить калибровку
              </button>
            )}
          </div>
        </div>
      </main>
    );
  }

  // ---------- подготовка и итог ----------
  const metrics = calibration?.metrics ?? null;
  const fresh = snap.phase === 'done';
  const withMusic = !!musicUrl;
  const warnings: string[] = [];
  if (status === 'ok') {
    const p = mic.processing;
    const forced = [p.autoGainControl && 'автоусиление', p.noiseSuppression && 'шумоподавление', p.echoCancellation && 'эхоподавление'].filter(Boolean);
    if (forced.length) warnings.push(`Браузер оставил включённым ${forced.join(', ')} микрофона — точность будет ниже. Лучше всего Chrome или Edge на компьютере.`);
    if (calibration?.deviceId && mic.deviceId && calibration.deviceId !== mic.deviceId) {
      warnings.push('Сейчас другой микрофон, чем при прошлой калибровке, — откалибруйте заново.');
    }
  }
  if (songHasAudio && !musicLoading && !musicUrl) warnings.push('Не удалось открыть музыку песни — калибровка пройдёт без шага «Музыка».');
  if (snap.notice) warnings.push(snap.notice);

  let message: ReactNode;
  if (status === 'pending') message = 'Запрашиваю доступ к микрофону…';
  else if (status === 'error') {
    message = (
      <>
        <span className="err">{mic.error}</span> Без микрофона можно играть пробелом или касанием поля.
      </>
    );
  } else if (fresh) message = 'Калибровка готова. Спойте тихо и громко: шарик на полоске должен ходить между отметками.';
  else if (calibration) message = 'Настройка сохранена с прошлого раза. Если что-то поменялось — место, динамик, громкость, певец — откалибруйте заново.';
  else message = null;

  return (
    <main className="screen scroll">
      <div className="calib">
        <button className="btn ghost back" onClick={() => go('menu')}>
          Назад к песням
        </button>
        <h2 className="screen-title">Настройка голоса</h2>
        {song && <p className="muted">Дальше: «{song.title}»</p>}
        {message && (
          <p className="calib-msg" aria-live="polite">
            {message}
          </p>
        )}
        {warnings.map(w => (
          <p key={w} className="note warn">
            {w}
          </p>
        ))}

        {metrics ? (
          <CalibrationReport m={metrics} />
        ) : (
          status !== 'error' && (
            <section className="panel calib-intro">
              <h3>Как подготовиться</h3>
              <ol>
                <li>Поставьте устройство туда, где оно будет стоять во время игры, и не двигайте его.</li>
                <li>
                  Включите микрофон певца и динамик на той громкости, с которой будете играть. После калибровки громкость не
                  меняйте.
                </li>
                <li>
                  Калибровка займёт около {calibrationSeconds(withMusic)} секунд: тишина →{withMusic ? ' музыка →' : ''} тихий
                  голос → громкий голос. Подсказки будут крупно на экране.
                </li>
              </ol>
            </section>
          )
        )}

        {meter}
        <label className="field">
          <span>
            Чувствительность <b>{sensitivity > 0 ? `+${sensitivity}` : sensitivity}</b>
          </span>
          <input type="range" min={-12} max={12} step={1} value={sensitivity} onChange={e => setSensitivity(Number(e.target.value))} />
        </label>

        <div className="row">
          {status === 'error' ? (
            <button className="btn" onClick={requestMic}>
              Запросить микрофон снова
            </button>
          ) : (
            <button className={calibration ? 'btn' : 'btn primary'} disabled={status !== 'ok' || musicLoading} onClick={begin}>
              {musicLoading ? 'Готовлю музыку…' : calibration ? 'Откалибровать заново' : 'Начать калибровку'}
            </button>
          )}
          <button className={calibration || status === 'error' ? 'btn primary' : 'btn'} disabled={status === 'pending'} onClick={onPlay}>
            {status === 'error' ? 'Играть без микрофона' : calibration ? 'Петь' : 'Петь без калибровки'}
          </button>
        </div>
      </div>
    </main>
  );
}

const GRADE_TEXT: Record<CalibrationMetrics['grade'], string> = {
  good: 'Точность хорошая',
  ok: 'Точность средняя',
  poor: 'Точность низкая',
};

type Tone = 'good' | 'warn' | 'bad' | 'none';

function CalibrationReport({ m }: { m: CalibrationMetrics }) {
  const margin = Math.round(m.quietDb - m.gateDb);
  const range = Math.round(m.loudDb - m.quietDb);
  const tone = (v: number, bad: number, warn: number): Tone => (v < bad ? 'bad' : v < warn ? 'warn' : 'good');

  let music: [string, string, Tone];
  if (m.musicDb === null) music = ['не замеряли', 'у песни нет аудио', 'none'];
  else if (m.musicResidualDb === null) music = ['не слышна', 'у микрофона музыки нет — вычитать нечего', 'good'];
  else {
    const cut = Math.round(m.musicDb - m.musicResidualDb);
    music = [`−${cut} дБ`, `вычитается; задержка звука ${m.musicDelayMs} мс`, tone(cut, 6, 12)];
  }

  const cells: [string, string, string, Tone][] = [
    ['Запас над фоном', `${margin} дБ`, 'тихий голос громче шума и музыки', tone(margin, 5, 10)],
    ['Диапазон голоса', `${range} дБ`, 'от тихого до громкого', tone(range, 6, 10)],
    ['Музыка из динамика', ...music],
  ];

  return (
    <section className={`panel calib-report grade-${m.grade}`}>
      <h3>{GRADE_TEXT[m.grade]}</h3>
      <div className="metrics">
        {cells.map(([label, value, hint, t]) => (
          <div key={label} className={`metric ${t}`}>
            <span>{label}</span>
            <b>{value}</b>
            <small>{hint}</small>
          </div>
        ))}
      </div>
      {m.issues.length > 0 && (
        <ul className="issues">
          {m.issues.map(i => (
            <li key={i.text} className={i.level}>
              {i.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
