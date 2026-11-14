import { useEffect, useLayoutEffect, useRef } from 'react';

/** Вызывает cb(dt) каждый кадр, пока active. dt — секунды, не больше 0.05. */
export function useAnimationFrame(cb: (dt: number) => void, active = true): void {
  const ref = useRef(cb);
  useLayoutEffect(() => {
    ref.current = cb;
  });
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      ref.current(dt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active]);
}
