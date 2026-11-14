/**
 * Глобальное состояние приложения (zustand).
 * Настройки, калибровка и рекорды сохраняются в localStorage автоматически.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { isUsableCalibration, voiceMeter } from '@/audio/VoiceMeter';
import type { DifficultyId } from '@/config/game';
import type { RunStats } from '@/game/engine/GameEngine';
import { randomSeed } from '@/lib/rng';
import { listAllSongs } from '@/songs/repository';
import type { Calibration } from '@/types/calibration';
import type { SongSummary } from '@/types/song';

export type Screen = 'menu' | 'editor' | 'calibration' | 'game' | 'result';

/** Когда звучит плюс: по удержанию кнопки, всю песню или никогда. */
export type VocalGuide = 'hold' | 'always' | 'off';

export interface Settings {
  difficulty: DifficultyId;
  practice: boolean;
  /** темп подсказок для песен без аудио */
  tempo: number;
  vocalGuide: VocalGuide;
}

export interface RunResult extends RunStats {
  songId: string;
  songTitle: string;
  record: boolean;
  best: number;
}

interface AppState {
  screen: Screen;
  songs: SongSummary[];
  songsStatus: 'idle' | 'loading' | 'ready' | 'error';
  selectedSongId: string | null;
  /** null — создаём новую песню */
  editingSongId: string | null;
  settings: Settings;
  calibration: Calibration | null;
  sensitivity: number;
  bestScores: Record<string, number>;
  run: { id: number; seed: number } | null;
  lastResult: RunResult | null;

  go(screen: Screen): void;
  refreshSongs(selectId?: string): Promise<void>;
  selectSong(id: string | null): void;
  updateSettings(patch: Partial<Settings>): void;
  setCalibration(cal: Calibration): void;
  setSensitivity(value: number): void;
  openEditor(songId: string | null): void;
  startRun(seed?: number): void;
  finishRun(stats: RunStats): void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      screen: 'menu',
      songs: [],
      songsStatus: 'idle',
      selectedSongId: null,
      editingSongId: null,
      settings: { difficulty: 'easy', practice: false, tempo: 1, vocalGuide: 'hold' },
      calibration: null,
      sensitivity: 0,
      bestScores: {},
      run: null,
      lastResult: null,

      go: screen => set({ screen }),

      async refreshSongs(selectId) {
        set({ songsStatus: 'loading' });
        try {
          const songs = await listAllSongs();
          const wanted = selectId ?? get().selectedSongId;
          const selectedSongId = songs.some(s => s.id === wanted) ? wanted : (songs[0]?.id ?? null);
          set({ songs, songsStatus: 'ready', selectedSongId });
        } catch (e) {
          console.error(e);
          set({ songsStatus: 'error' });
        }
      },

      selectSong: id => set({ selectedSongId: id }),
      updateSettings: patch => set(s => ({ settings: { ...s.settings, ...patch } })),
      setCalibration: calibration => set({ calibration }),
      setSensitivity: sensitivity => set({ sensitivity }),
      openEditor: editingSongId => set({ editingSongId, screen: 'editor' }),

      startRun: seed =>
        set(s => ({ run: { id: (s.run?.id ?? 0) + 1, seed: seed ?? randomSeed() }, screen: 'game' })),

      finishRun(stats) {
        const { songs, selectedSongId, bestScores } = get();
        const song = songs.find(s => s.id === selectedSongId);
        const id = song?.id ?? 'unknown';
        const prev = bestScores[id] ?? 0;
        const record = stats.score > prev && stats.score > 0;
        set({
          bestScores: record ? { ...bestScores, [id]: stats.score } : bestScores,
          lastResult: { ...stats, songId: id, songTitle: song?.title ?? '', record, best: Math.max(prev, stats.score) },
          screen: 'result',
        });
      },
    }),
    {
      name: 'singing-ball',
      // v2: калибровка в полосах голоса с вычитанием шума и музыки — старая (v1) в другой шкале
      version: 2,
      migrate: persisted => {
        const p = (persisted ?? {}) as Partial<AppState>;
        return { ...p, calibration: isUsableCalibration(p.calibration) ? p.calibration : null } as AppState;
      },
      storage: createJSONStorage(() => localStorage),
      partialize: s => ({
        selectedSongId: s.selectedSongId,
        settings: s.settings,
        calibration: s.calibration,
        sensitivity: s.sensitivity,
        bestScores: s.bestScores,
      }),
    },
  ),
);

export const selectCurrentSong = (s: AppState): SongSummary | null =>
  s.songs.find(x => x.id === s.selectedSongId) ?? null;

// калибровка из стора всегда применяется к измерителю голоса
const applyVoice = (s: AppState) => {
  voiceMeter.setCalibration(s.calibration);
  voiceMeter.sensitivity = s.sensitivity;
};
applyVoice(useAppStore.getState());
useAppStore.subscribe(applyVoice);
