import type { SongSummary } from '@/types/song';

export function AssetBadges({ song }: { song: SongSummary }) {
  const items: [string, boolean][] = [
    ['плюс', song.hasPlus],
    ['минус', song.hasMinus],
    ['текст', song.hasLyrics],
  ];
  return (
    <span className="badges">
      {items.map(([label, on]) => (
        <span key={label} className={on ? 'badge on' : 'badge'} title={on ? `${label}: есть` : `${label}: нет`}>
          {label}
        </span>
      ))}
    </span>
  );
}
