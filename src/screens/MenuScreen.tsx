import { SettingsPanel } from '@/components/SettingsPanel';
import { SongDetails } from '@/components/SongDetails';
import { SongList } from '@/components/SongList';

export function MenuScreen() {
  return (
    <main className="screen scroll">
      <header className="brand">
        <div className="logo" aria-hidden="true" />
        <div>
          <h1>Поющий шарик</h1>
          <p className="sub">Громче поёте — шарик выше, тише — ниже. Проведите его между преградами до конца песни.</p>
        </div>
      </header>
      <div className="menu-grid">
        <SongList />
        <div className="stack">
          <SongDetails />
          <SettingsPanel />
        </div>
      </div>
    </main>
  );
}
