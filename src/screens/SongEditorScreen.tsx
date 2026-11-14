import { useEffect, useMemo, useState } from 'react';
import { FileField } from '@/components/FileField';
import { LrcSyncTool } from '@/components/LrcSyncTool';
import { plural } from '@/lib/plural';
import { buildTimeline, isLrc } from '@/lyrics/parse';
import { deleteUserSong, getUserSong, saveUserSong, USER_PREFIX } from '@/songs/userSongs';
import { useAppStore } from '@/store/appStore';

const LYRICS_PLACEHOLDER = `Каждая строка — отдельная строчка караоке.
Пустая строка — пауза между куплетами.

Для точной синхронизации с минусом используйте LRC:
[00:12.50] Первая строка
[00:16.80] Вторая строка
[00:21.00]
[00:29.40] Строка после проигрыша`;

export function SongEditorScreen() {
  const editingId = useAppStore(s => s.editingSongId);
  const go = useAppStore(s => s.go);
  const refreshSongs = useAppStore(s => s.refreshSongs);

  const [loading, setLoading] = useState(!!editingId);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [lyrics, setLyrics] = useState('');
  const [offset, setOffset] = useState(0);
  const [plus, setPlus] = useState<File | null | undefined>(undefined);
  const [minus, setMinus] = useState<File | null | undefined>(undefined);
  const [saved, setSaved] = useState<{ plusName?: string; minusName?: string; plus?: Blob; minus?: Blob }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!editingId) return;
    let cancelled = false;
    getUserSong(editingId)
      .then(rec => {
        if (cancelled) return;
        if (!rec) {
          setError('Песня не найдена — возможно, её удалили.');
          return;
        }
        setTitle(rec.title);
        setArtist(rec.artist ?? '');
        setLyrics(rec.lyrics);
        setOffset(rec.offset);
        setSaved({
          plusName: rec.plus ? rec.plusName || 'плюс' : undefined,
          minusName: rec.minus ? rec.minusName || 'минус' : undefined,
          plus: rec.plus,
          minus: rec.minus,
        });
      })
      .catch(e => setError(String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [editingId]);

  const analysis = useMemo(() => {
    if (!lyrics.trim()) return null;
    const lines = buildTimeline(lyrics, { duration: 0, offset: 0, tempo: 1 });
    const sung = lines.filter(l => l.text).length;
    const pauses = lines.length - sung;
    const lineWord = plural(sung, 'строка', 'строки', 'строк');
    return isLrc(lyrics)
      ? `Формат LRC: ${sung} ${lineWord}, ${pauses} ${plural(pauses, 'проигрыш', 'проигрыша', 'проигрышей')}. Строки совпадут с музыкой по меткам времени.`
      : `Обычный текст: ${sung} ${lineWord}, ${pauses} ${plural(pauses, 'пауза', 'паузы', 'пауз')}. Строки растянутся по длине минуса.`;
  }, [lyrics]);

  const plusBlob = plus instanceof File ? plus : plus === null ? undefined : saved.plus;
  const minusBlob = minus instanceof File ? minus : minus === null ? undefined : saved.minus;
  const syncAudio = plusBlob ?? minusBlob ?? null;

  const onSave = async () => {
    if (!title.trim()) return setError('Введите название песни.');
    if (!lyrics.trim()) return setError('Добавьте текст песни.');
    setBusy(true);
    setError('');
    try {
      const rec = await saveUserSong({ id: editingId ?? undefined, title, artist, lyrics, offset, plus, minus });
      await refreshSongs(USER_PREFIX + rec.id);
      go('menu');
    } catch (e) {
      setError(`Не удалось сохранить: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async () => {
    if (!editingId || !window.confirm(`Удалить песню «${title}»? Файлы и текст удалятся из браузера.`)) return;
    setBusy(true);
    try {
      await deleteUserSong(editingId);
      await refreshSongs();
      go('menu');
    } catch (e) {
      setError(`Не удалось удалить: ${String(e)}`);
      setBusy(false);
    }
  };

  return (
    <main className="screen scroll">
      <div className="editor">
        <button className="btn ghost back" onClick={() => go('menu')}>
          Назад к песням
        </button>
        <h2 className="screen-title">{editingId ? 'Изменить песню' : 'Новая песня'}</h2>

        {loading ? (
          <p className="muted">Загружаю…</p>
        ) : (
          <div className="editor-grid">
            <section className="panel">
              <label className="field">
                <span>Название</span>
                <input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="Как называется песня" />
              </label>
              <label className="field">
                <span>Исполнитель</span>
                <input value={artist} onChange={e => setArtist(e.target.value)} maxLength={120} placeholder="Необязательно" />
              </label>
              <FileField label="Плюс" hint="песня с голосом — звучит, пока держите кнопку" savedName={saved.plusName} value={plus} onChange={setPlus} />
              <FileField label="Минус" hint="музыка без голоса — под неё вы поёте" savedName={saved.minusName} value={minus} onChange={setMinus} />
              <label className="field">
                <span>Слова начинаются через, секунд</span>
                <input type="number" min={0} step={0.5} value={offset} onChange={e => setOffset(Number(e.target.value) || 0)} />
              </label>
              <p className="hint">Нужно только для обычного текста. В LRC время берётся из меток.</p>
            </section>

            <section className="panel">
              <label className="field grow">
                <span>Текст песни</span>
                <textarea value={lyrics} onChange={e => setLyrics(e.target.value)} spellCheck={false} placeholder={LYRICS_PLACEHOLDER} />
              </label>
              <p className="hint" aria-live="polite">
                {analysis ?? 'Вставьте текст. Формат определится сам.'}
              </p>
              <LrcSyncTool lyrics={lyrics} audio={syncAudio} audioLabel={plusBlob ? 'по плюсу' : 'по минусу'} onDone={setLyrics} />
            </section>
          </div>
        )}

        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button className="btn primary" disabled={busy || loading} onClick={onSave}>
            {busy ? 'Сохраняю…' : 'Сохранить песню'}
          </button>
          <button className="btn" disabled={busy} onClick={() => go('menu')}>
            Отмена
          </button>
          {editingId && (
            <button className="btn danger" disabled={busy} onClick={onDelete}>
              Удалить песню
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
