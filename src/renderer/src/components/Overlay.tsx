import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Tip {
  text: string;
  keys: string | null;
  x: number;
  y: number;
  below: boolean;
}

/** One themed tooltip for every element with `data-tip` (and optional `data-keys`). */
export function TooltipHost() {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => {
    let current: Element | null = null;
    const over = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.('[data-tip]') ?? null;
      if (el === current) return;
      current = el;
      if (!el) return setTip(null);
      const r = el.getBoundingClientRect();
      const below = r.bottom + 44 < window.innerHeight;
      setTip({
        text: el.getAttribute('data-tip') ?? '',
        keys: el.getAttribute('data-keys'),
        x: Math.min(window.innerWidth - 90, Math.max(90, r.left + r.width / 2)),
        y: below ? r.bottom + 8 : r.top - 8,
        below,
      });
    };
    const hide = () => {
      current = null;
      setTip(null);
    };
    document.addEventListener('pointerover', over);
    document.addEventListener('pointerdown', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerdown', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);
  if (!tip) return null;
  return createPortal(
    <div key={`${tip.x}:${tip.y}`} className={`tip ${tip.below ? 'below' : 'above'}`} style={{ left: tip.x, top: tip.y }} role="tooltip">
      {tip.text}
      {tip.keys ? <kbd>{tip.keys}</kbd> : null}
    </div>,
    document.body,
  );
}

/** Floats beside its anchor on top of everything, flipping to stay on screen; closes on outside click or Escape. */
export function Popover({
  anchor,
  onClose,
  children,
}: {
  /** The opening control: placement comes from it, and pressing it again is left to its own toggle. */
  anchor: Element;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, ready: false });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const a = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const top = a.bottom + 6 + h > window.innerHeight - 8 ? Math.max(8, a.top - h - 6) : a.bottom + 6;
    const left = Math.max(8, Math.min(a.left, window.innerWidth - 8 - w));
    setPos({ left, top, ready: true });
  }, [anchor]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.contains(t)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
    };
  }, [onClose, anchor]);

  return createPortal(
    <div ref={ref} className="popover" style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}>
      {children}
    </div>,
    document.body,
  );
}
