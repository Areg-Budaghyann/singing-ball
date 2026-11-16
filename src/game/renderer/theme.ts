/** Цвета для канваса берутся из CSS-переменных, поэтому светлая и тёмная темы работают сами. */
export interface Theme {
  bg: string;
  stageTop: string;
  stageBottom: string;
  staff: string;
  pipe: string;
  pipeEdge: string;
  hazard: string;
  ball: string;
  ballHi: string;
  ballInk: string;
  accent: string;
  danger: string;
  ok: string;
  muted: string;
  text: string;
  line: string;
  surface2: string;
}

export function readTheme(): Theme {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    bg: v('--bg', '#e9eef2'),
    stageTop: v('--stage-top', '#f7f9fb'),
    stageBottom: v('--stage-bottom', '#dde5ee'),
    staff: v('--staff', 'rgba(30,42,69,0.13)'),
    pipe: v('--pipe', '#1e2a45'),
    pipeEdge: v('--pipe-edge', '#33456e'),
    hazard: v('--hazard', '#5b3fc4'),
    ball: v('--ball', '#f2a900'),
    ballHi: v('--ball-hi', '#fff1c2'),
    ballInk: v('--ball-ink', '#18233a'),
    accent: v('--accent', '#2648d8'),
    danger: v('--danger', '#d33a2c'),
    ok: v('--ok', '#13856b'),
    muted: v('--muted', '#5d6b82'),
    text: v('--text', '#18233a'),
    line: v('--line', '#c9d3dd'),
    surface2: v('--surface-2', '#dfe6ec'),
  };
}

/** Подписка на смену системной темы. Возвращает функцию отписки. */
export function onThemeChange(cb: () => void): () => void {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}
