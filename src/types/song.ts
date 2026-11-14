export type SongSource = 'library' | 'user';

/** То, что нужно для списка песен и меню. Аудио и текст подгружаются отдельно при старте. */
export interface SongSummary {
  /** 'lib:<папка>' или 'user:<uuid>' */
  id: string;
  source: SongSource;
  title: string;
  artist?: string;
  /** Через сколько секунд от начала минуса начинаются слова (для текста без LRC-меток). */
  offset: number;
  hasPlus: boolean;
  hasMinus: boolean;
  hasLyrics: boolean;
  /** Для песен из библиотеки — папка в public/songs. */
  folder?: string;
}

/** public/songs/<папка>/song.json */
export interface LibrarySongManifest {
  title: string;
  artist?: string;
  /** Плюсовка — песня с голосом исполнителя. */
  plus?: string;
  /** Минусовка — музыка без голоса. */
  minus?: string;
  /** Текст: .lrc (с метками времени) или .txt */
  lyrics?: string;
  offset?: number;
}

/** Песня, добавленная через редактор в приложении (хранится в IndexedDB). */
export interface UserSongRecord {
  id: string;
  title: string;
  artist?: string;
  lyrics: string;
  offset: number;
  plus?: Blob;
  plusName?: string;
  minus?: Blob;
  minusName?: string;
  createdAt: number;
  updatedAt: number;
}

/** Черновик из редактора. Для файлов: undefined — оставить как есть, null — удалить. */
export interface UserSongDraft {
  id?: string;
  title: string;
  artist?: string;
  lyrics: string;
  offset: number;
  plus?: File | null;
  minus?: File | null;
}

/** Готовая к игре песня: текст загружен, у аудио есть URL. */
export interface LoadedSong {
  summary: SongSummary;
  lyrics: string;
  plusUrl?: string;
  minusUrl?: string;
  /** Освобождает blob-ссылки. */
  release(): void;
}
