import { useEffect } from 'react';
import { CalibrationScreen } from '@/screens/CalibrationScreen';
import { GameScreen } from '@/screens/GameScreen';
import { MenuScreen } from '@/screens/MenuScreen';
import { ResultScreen } from '@/screens/ResultScreen';
import { SongEditorScreen } from '@/screens/SongEditorScreen';
import { selectCurrentSong, useAppStore } from '@/store/appStore';

export function App() {
  const screen = useAppStore(s => s.screen);
  const song = useAppStore(selectCurrentSong);
  const refreshSongs = useAppStore(s => s.refreshSongs);
  const go = useAppStore(s => s.go);

  useEffect(() => {
    void refreshSongs();
  }, [refreshSongs]);

  // без выбранной песни на игровые экраны не попасть
  const needsSong = screen === 'calibration' || screen === 'game';
  useEffect(() => {
    if (needsSong && !song) go('menu');
  }, [needsSong, song, go]);

  return (
    <div className="app">
      {screen === 'menu' && <MenuScreen />}
      {screen === 'editor' && <SongEditorScreen />}
      {screen === 'calibration' && song && <CalibrationScreen />}
      {screen === 'game' && song && <GameScreen />}
      {screen === 'result' && <ResultScreen />}
    </div>
  );
}
