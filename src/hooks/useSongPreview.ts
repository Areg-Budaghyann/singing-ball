import { useEffect, useState, useSyncExternalStore } from 'react';
import { preview } from '@/audio/PreviewPlayer';
import { libraryAudioUrls } from '@/songs/library';
import { getUserSong } from '@/songs/userSongs';
import type { SongSummary } from '@/types/song';

/** URL плюса и минуса выбранной песни для прослушивания в меню. */
export function useSongAudioUrls(song: SongSummary | null): { plusUrl?: string; minusUrl?: string } {
  const [urls, setUrls] = useState<{ plusUrl?: string; minusUrl?: string }>({});
  useEffect(() => {
    preview.stop();
    if (!song) {
      setUrls({});
      return;
    }
    if (song.source === 'library') {
      setUrls(libraryAudioUrls(song.id));
      return;
    }
    let cancelled = false;
    const created: string[] = [];
    getUserSong(song.id)
      .then(rec => {
        if (cancelled || !rec) return;
        const make = (b?: Blob) => {
          if (!b) return undefined;
          const url = URL.createObjectURL(b);
          created.push(url);
          return url;
        };
        setUrls({ plusUrl: make(rec.plus), minusUrl: make(rec.minus) });
      })
      .catch(() => setUrls({}));
    return () => {
      cancelled = true;
      preview.stop();
      created.forEach(u => URL.revokeObjectURL(u));
    };
  }, [song]);
  return urls;
}

/** Какой URL сейчас играет в предпрослушивании. */
export function usePreviewUrl(): string | null {
  return useSyncExternalStore(
    fn => preview.subscribe(fn),
    () => preview.playingUrl,
  );
}
