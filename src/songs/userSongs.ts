/** Песни, добавленные через редактор: хранятся в IndexedDB вместе с аудиофайлами. */
import { STORE_SONGS, idbDelete, idbGet, idbGetAll, idbPut } from '@/lib/idb';
import type { LoadedSong, SongSummary, UserSongDraft, UserSongRecord } from '@/types/song';

export const USER_PREFIX = 'user:';

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function toSummary(rec: UserSongRecord): SongSummary {
  return {
    id: USER_PREFIX + rec.id,
    source: 'user',
    title: rec.title,
    artist: rec.artist,
    offset: rec.offset,
    hasPlus: !!rec.plus,
    hasMinus: !!rec.minus,
    hasLyrics: !!rec.lyrics.trim(),
  };
}

export const stripUserPrefix = (id: string) => (id.startsWith(USER_PREFIX) ? id.slice(USER_PREFIX.length) : id);

export async function listUserSongs(): Promise<SongSummary[]> {
  const all = await idbGetAll<UserSongRecord>(STORE_SONGS);
  return all.sort((a, b) => b.updatedAt - a.updatedAt).map(toSummary);
}

export const getUserSong = (id: string) => idbGet<UserSongRecord>(STORE_SONGS, stripUserPrefix(id));

export async function saveUserSong(draft: UserSongDraft): Promise<UserSongRecord> {
  const existing = draft.id ? await getUserSong(draft.id) : undefined;
  const now = Date.now();
  const rec: UserSongRecord = {
    id: existing?.id ?? newId(),
    title: draft.title.trim() || 'Без названия',
    artist: draft.artist?.trim() || undefined,
    lyrics: draft.lyrics,
    offset: Math.max(0, Number(draft.offset) || 0),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    plus: existing?.plus,
    plusName: existing?.plusName,
    minus: existing?.minus,
    minusName: existing?.minusName,
  };
  if (draft.plus === null) {
    rec.plus = undefined;
    rec.plusName = undefined;
  } else if (draft.plus) {
    rec.plus = draft.plus;
    rec.plusName = draft.plus.name;
  }
  if (draft.minus === null) {
    rec.minus = undefined;
    rec.minusName = undefined;
  } else if (draft.minus) {
    rec.minus = draft.minus;
    rec.minusName = draft.minus.name;
  }
  await idbPut(STORE_SONGS, rec);
  return rec;
}

export const deleteUserSong = (id: string) => idbDelete(STORE_SONGS, stripUserPrefix(id));

export async function loadUserSong(id: string): Promise<LoadedSong> {
  const rec = await getUserSong(id);
  if (!rec) throw new Error('Песня не найдена — возможно, её удалили');
  const urls: string[] = [];
  const url = (b?: Blob) => {
    if (!b) return undefined;
    const u = URL.createObjectURL(b);
    urls.push(u);
    return u;
  };
  return {
    summary: toSummary(rec),
    lyrics: rec.lyrics,
    plusUrl: url(rec.plus),
    minusUrl: url(rec.minus),
    release: () => urls.forEach(u => URL.revokeObjectURL(u)),
  };
}
