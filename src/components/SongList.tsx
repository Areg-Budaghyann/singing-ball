import { useAppStore } from '@/store/appStore';
import { AssetBadges } from './AssetBadges';

export function SongList() {
  const songs = useAppStore(s => s.songs);
  const status = useAppStore(s => s.songsStatus);
  const selectedId = useAppStore(s => s.selectedSongId);
  const bestScores = useAppStore(s => s.bestScores);
  const selectSong = useAppStore(s => s.selectSong);
  const openEditor = useAppStore(s => s.openEditor);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Песни</h2>
        <button className="btn small" onClick={() => openEditor(null)}>
          Добавить песню
        </button>
      </div>

      {status === 'loading' && !songs.length && <p className="muted">Загружаю библиотеку…</p>}
      {status === 'error' && <p className="err">Не удалось загрузить песни. Проверьте public/songs/index.json.</p>}
      {status === 'ready' && !songs.length && (
        <div className="empty">
          <p>Песен пока нет. Добавьте плюс, минус и текст — и можно петь.</p>
          <button className="btn primary" onClick={() => openEditor(null)}>
            Добавить первую песню
          </button>
        </div>
      )}

      <ul className="songs">
        {songs.map(s => (
          <li key={s.id}>
            <button className={s.id === selectedId ? 'song on' : 'song'} aria-pressed={s.id === selectedId} onClick={() => selectSong(s.id)}>
              <span className="song-txt">
                <b>{s.title}</b>
                <small>{s.artist || (s.source === 'library' ? 'Библиотека' : 'Ваша песня')}</small>
              </span>
              <AssetBadges song={s} />
              {bestScores[s.id] ? <span className="best">{bestScores[s.id]!.toLocaleString('ru-RU')}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
