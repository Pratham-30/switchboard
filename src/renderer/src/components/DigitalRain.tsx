import { useEffect, useRef } from 'react';

const GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789Z:.=*+<>|';
const CELL = 16;
const FRAME_MS = 50;

const pick = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)]!;

export function DigitalRain({ theme }: { theme: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (theme === 'minimal') return;
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const css = getComputedStyle(document.documentElement);
    const accent = css.getPropertyValue('--sb-accent').trim() || '#00ff41';
    const ink = css.getPropertyValue('--sb-ink').trim() || '#c8ffd8';
    const fade = css.getPropertyValue('--sb-void').trim() || '#000502';
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let cols = 0;
    let drops: number[] = [];
    let raf = 0;
    let last = 0;

    const resize = () => {
      const dpr = devicePixelRatio || 1;
      canvas.width = Math.max(1, canvas.clientWidth * dpr);
      canvas.height = Math.max(1, canvas.clientHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(canvas.clientWidth / CELL);
      drops = Array.from({ length: cols }, () => Math.floor(Math.random() * -60));
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    };

    const step = () => {
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, canvas.clientWidth, canvas.clientHeight);
      ctx.globalAlpha = 1;
      ctx.font = `${CELL - 3}px 'JetBrains Mono', monospace`;
      for (let i = 0; i < cols; i += 1) {
        const y = drops[i]! * CELL;
        ctx.fillStyle = accent;
        ctx.fillText(pick(), i * CELL, y - CELL);
        ctx.fillStyle = ink;
        ctx.fillText(pick(), i * CELL, y);
        drops[i] = y > canvas.clientHeight && Math.random() > 0.97 ? 0 : drops[i]! + 1;
      }
    };

    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      if (t - last < FRAME_MS) return;
      last = t;
      step();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    if (still) for (let i = 0; i < 40; i += 1) step();
    else raf = requestAnimationFrame(frame);

    const onVisibility = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden && !still) raf = requestAnimationFrame(frame);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [theme]);

  return theme === 'minimal' ? null : <canvas ref={ref} className="rain" aria-hidden />;
}
