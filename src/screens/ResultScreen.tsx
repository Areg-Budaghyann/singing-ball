import { useAppStore } from '@/store/appStore';

export function ResultScreen() {
  const result = useAppStore(s => s.lastResult);
  const startRun = useAppStore(s => s.startRun);
  const go = useAppStore(s => s.go);
  if (!result) return null;

  const fmt = (n: number) => n.toLocaleString('ru-RU');
  const title = !result.win ? 'Шарик разбился' : result.record ? 'Новый рекорд!' : 'Песня спета!';
  const stats: [string, string, boolean?][] = [
    ['Очки', fmt(result.score), result.record],
    ['Чистых проходов', String(result.clean)],
    ['Столкновений', String(result.hits)],
    ['Лучшая серия', String(result.maxCombo)],
    ['Точность', `${result.accuracy}%`],
    ['Рекорд', fmt(result.best)],
  ];

  return (
    <main className="screen scroll">
      <div className="result">
        <p className="song-name">{result.songTitle}</p>
        <h2>{title}</h2>
        <div className="stats">
          {stats.map(([label, value, hl]) => (
            <div key={label} className={hl ? 'stat hl' : 'stat'}>
              <b>{value}</b>
              <span>{label}</span>
            </div>
          ))}
        </div>
        <div className="row center">
          <button className="btn primary" autoFocus onClick={() => startRun()}>
            Спеть ещё раз
          </button>
          <button className="btn" onClick={() => startRun(result.seed)}>
            Повторить эту трассу
          </button>
          <button className="btn ghost" onClick={() => go('menu')}>
            К песням
          </button>
        </div>
        <p className="hint seed">Трасса № {result.seed}. Каждый новый забег — новые случайные преграды.</p>
      </div>
    </main>
  );
}
