/** Единая точка доступа к песням: библиотека (public/songs) + песни пользователя (IndexedDB). */
import type { LoadedSong, SongSummary } from '@/types/song';
import { loadLibrary, loadLibrarySong } from './library';
import { listUserSongs, loadUserSong } from './userSongs';

export async function listAllSongs(): Promise<SongSummary[]> {
  const [library, user] = await Promise.all([
    loadLibrary(),
    listUserSongs().catch(e => {
      console.warn('Песни пользователя недоступны:', e);
      return [] as SongSummary[];
    }),
  ]);
  return [...user, ...library];
}

export function loadSong(summary: SongSummary): Promise<LoadedSong> {
  return summary.source === 'library' ? loadLibrarySong(summary.id) : loadUserSong(summary.id);
}
