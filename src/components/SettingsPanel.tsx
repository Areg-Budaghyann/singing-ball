import { DIFFICULTIES, type DifficultyId } from '@/config/game';
import { selectCurrentSong, useAppStore, type VocalGuide } from '@/store/appStore';
import { Segmented } from './Segmented';

export function SettingsPanel() {
  const settings = useAppStore(s => s.settings);
  const update = useAppStore(s => s.updateSettings);
  const song = useAppStore(selectCurrentSong);
  const hasAudio = !!song && (song.hasMinus || song.hasPlus);

  return (
    <section className="panel">
      <h2>Настройки</h2>
      <Segmented<DifficultyId>
        label="Сложность"
        value={settings.difficulty}
        options={Object.values(DIFFICULTIES).map(d => ({ value: d.id, label: d.label }))}
        onChange={difficulty => update({ difficulty })}
      />
      <Segmented<VocalGuide>
        label="Плюс во время игры"
        value={settings.vocalGuide}
        options={[
          { value: 'hold', label: 'По кнопке' },
          { value: 'always', label: 'Всегда' },
          { value: 'off', label: 'Никогда' },
        ]}
        onChange={vocalGuide => update({ vocalGuide })}
      />
      {!hasAudio && (
        <label className="field">
          <span>
            Темп подсказок <b>{settings.tempo.toFixed(2).replace(/0$/, '')}×</b>
          </span>
          <input
            type="range"
            min={0.6}
            max={1.5}
            step={0.05}
            value={settings.tempo}
            onChange={e => update({ tempo: Number(e.target.value) })}
          />
        </label>
      )}
      <label className="check">
        <input type="checkbox" checked={settings.practice} onChange={e => update({ practice: e.target.checked })} />
        <span>Тренировка: столкновения отнимают очки, но не заканчивают игру</span>
      </label>
      <p className="note">
        🔊 Музыка из динамика не поднимает шарик: при калибровке игра запоминает, как она звучит у микрофона, и вычитает её.
        Калибруйте там, где будете играть, и с той же громкостью.
      </p>
    </section>
  );
}
