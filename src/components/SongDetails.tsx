import { getAudioContext, resumeAudio } from '@/audio/audioContext';
import { mic } from '@/audio/MicInput';
import { preview } from '@/audio/PreviewPlayer';
import { usePreviewUrl, useSongAudioUrls } from '@/hooks/useSongPreview';
import { selectCurrentSong, useAppStore } from '@/store/appStore';

export function SongDetails() {
  const song = useAppStore(selectCurrentSong);
  const openEditor = useAppStore(s => s.openEditor);
  const go = useAppStore(s => s.go);
  const { plusUrl, minusUrl } = useSongAudioUrls(song);
  const playing = usePreviewUrl();

  if (!song) return null;

  const onPlay = () => {
    preview.stop();
    // звук и микрофон запрашиваем прямо в обработчике клика — так требуют браузеры
    try {
      getAudioContext();
      void resumeAudio();
    } catch {
      /* без Web Audio останется управление клавиатурой */
    }
    void mic.start();
    go('calibration');
  };

  const row = (label: string, hint: string, has: boolean, url?: string) => (
    <div className="asset-row">
      <div>
        <b>{label}</b>
        <small>{has ? hint : 'не добавлен'}</small>
      </div>
      {has && url ? (
        <button className={playing === url ? 'btn small active' : 'btn small'} onClick={() => preview.toggle(url)}>
          {playing === url ? 'Стоп' : 'Слушать'}
        </button>
      ) : (
        <span className="dash" aria-hidden="true">—</span>
      )}
    </div>
  );

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2 className="song-title">{song.title}</h2>
          {song.artist && <p className="muted">{song.artist}</p>}
        </div>
        {song.source === 'user' && (
          <button className="btn small" onClick={() => openEditor(song.id)}>
            Изменить
          </button>
        )}
      </div>
      {row('Плюс', 'с голосом исполнителя — звучит, пока держите кнопку', song.hasPlus, plusUrl)}
      {row('Минус', 'музыка без голоса — под неё вы поёте', song.hasMinus, minusUrl)}
      <div className="asset-row">
        <div>
          <b>Текст</b>
          <small>{song.hasLyrics ? 'есть' : 'не добавлен — без текста играть нельзя'}</small>
        </div>
      </div>
      {song.source === 'library' && (
        <p className="hint">
          Файлы песни лежат в <code>public/songs/{song.folder}/</code>
        </p>
      )}
      <button className="btn primary big" disabled={!song.hasLyrics} onClick={onPlay}>
        {song.hasLyrics ? 'Петь' : 'Добавьте текст, чтобы петь'}
      </button>
    </section>
  );
}
