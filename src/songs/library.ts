/**
 * Библиотека песен из папки public/songs.
 * public/songs/index.json — список папок, в каждой папке song.json + плюс, минус и текст.
 */
import type { LibrarySongManifest, LoadedSong, SongSummary } from '@/types/song';

const BASE = import.meta.env.BASE_URL;

interface Entry {
  summary: SongSummary;
  manifest: LibrarySongManifest;
}
const entries = new Map<string, Entry>();

const fileUrl = (folder: string, file: string) =>
  `${BASE}songs/${encodeURIComponent(folder)}/${file.split('/').map(encodeURIComponent).join('/')}`;

export async function loadLibrary(): Promise<SongSummary[]> {
  let folders: string[];
  try {
    const res = await fetch(`${BASE}songs/index.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { songs?: unknown };
    folders = Array.isArray(data.songs) ? data.songs.filter((s): s is string => typeof s === 'string') : [];
  } catch (e) {
    console.warn('Не удалось прочитать public/songs/index.json:', e);
    return [];
  }

  const loaded = await Promise.all(
    folders.map(async folder => {
      try {
        const res = await fetch(fileUrl(folder, 'song.json'), { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const manifest = (await res.json()) as LibrarySongManifest;
        const summary: SongSummary = {
          id: `lib:${folder}`,
          source: 'library',
          folder,
          title: manifest.title || folder,
          artist: manifest.artist,
          offset: Number(manifest.offset) || 0,
          hasPlus: !!manifest.plus,
          hasMinus: !!manifest.minus,
          hasLyrics: !!manifest.lyrics,
        };
        entries.set(summary.id, { summary, manifest });
        return summary;
      } catch (e) {
        console.warn(`Песня из папки «${folder}» пропущена:`, e);
        return null;
      }
    }),
  );
  return loaded.filter((s): s is SongSummary => s !== null);
}

export function libraryAudioUrls(id: string): { plusUrl?: string; minusUrl?: string } {
  const entry = entries.get(id);
  if (!entry?.summary.folder) return {};
  const { folder } = entry.summary;
  return {
    plusUrl: entry.manifest.plus ? fileUrl(folder, entry.manifest.plus) : undefined,
    minusUrl: entry.manifest.minus ? fileUrl(folder, entry.manifest.minus) : undefined,
  };
}

export async function loadLibrarySong(id: string): Promise<LoadedSong> {
  const entry = entries.get(id);
  if (!entry?.summary.folder) throw new Error('Песня не найдена в библиотеке');
  let lyrics = '';
  if (entry.manifest.lyrics) {
    const res = await fetch(fileUrl(entry.summary.folder, entry.manifest.lyrics), { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Не удалось загрузить текст песни (HTTP ${res.status})`);
    lyrics = await res.text();
  }
  return { summary: entry.summary, lyrics, ...libraryAudioUrls(id), release() {} };
}
