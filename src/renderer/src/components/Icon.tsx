import type { ReactNode } from 'react';

const P: Record<string, ReactNode> = {
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  pencil: <path d="M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4" />,
  palette: (
    <>
      <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-1.2-1-1.4-1-2.4 0-.9.8-1.5 1.8-1.5h2.2a4.4 4.4 0 0 0 4.4-4.4C21 7 17 3 12 3z" />
      <circle cx="7.5" cy="11" r="1.2" />
      <circle cx="10.5" cy="7.3" r="1.2" />
      <circle cx="15" cy="7.5" r="1.2" />
    </>
  ),
  bringIn: <path d="M3 12h11M10 8l4 4-4 4M19 4v16" />,
  detach: <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
  single: <rect x="3.5" y="4.5" width="17" height="15" rx="1" />,
  columns: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1" />
      <path d="M12 4.5v15" />
    </>
  ),
  rows: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1" />
      <path d="M3.5 12h17" />
    </>
  ),
  mainSide: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1" />
      <path d="M13 4.5v15M13 12h7.5" />
    </>
  ),
  grid: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1" />
      <path d="M12 4.5v15M3.5 12h17" />
    </>
  ),
  splitRight: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1" />
      <path d="M12 4.5v15M16.2 10v4M14.2 12h4" />
    </>
  ),
  splitDown: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1" />
      <path d="M3.5 12h17M12 14v4M10 16h4" />
    </>
  ),
  wall: (
    <path d="M4 4h4.5v4.5H4zM9.75 4h4.5v4.5h-4.5zM15.5 4H20v4.5h-4.5zM4 9.75h4.5v4.5H4zM9.75 9.75h4.5v4.5h-4.5zM15.5 9.75H20v4.5h-4.5zM4 15.5h4.5V20H4zM9.75 15.5h4.5V20h-4.5zM15.5 15.5H20V20h-4.5z" />
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <circle cx="12" cy="12" r="7" />
      <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />
    </>
  ),
  theme: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" />
    </>
  ),
  search: <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5L20 20" />,
  list: <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />,
  composer: <path d="M4 6h16M4 11h16M4 16h10M17 16l3 3m0-3l-3 3" />,
  broadcast: <path d="M12 12h.01M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8" />,
  zoom: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1" fill="currentColor" />,
  restart: <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4.5H15" />,
  sidebar: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1" />
      <path d="M9 4.5v15" />
    </>
  ),
  terminal: <path d="M5 7l4 4-4 4M11 17h8" />,
  diff: <path d="M14 3.5H6.5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V8L14 3.5zM14 3.5V8h4.5M12 9v5M9.5 11.5h5M9.5 17h5" />,
  trash: <path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13" />,
  note: <path d="M6 3.5h9l3.5 3.5v13.5H6zM15 3.5V7h3.5M9 11h6M9 14.5h6M9 18h3.5" />,
  globe: <path d="M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17zM3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5s1.2-6.2 3.6-8.5z" />,
  back: <path d="M15 5l-7 7 7 7" />,
  forward: <path d="M9 5l7 7-7 7" />,
  external: <path d="M14 4h6v6M20 4l-8 8M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
  devtools: <path d="M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5.5l-3 13" />,
  group: <path d="M12 3.5l8.5 4.5L12 12.5 3.5 8 12 3.5zM3.5 12L12 16.5 20.5 12M3.5 16L12 20.5 20.5 16" />,
  ungroup: <path d="M12 3.5l8.5 4.5L12 12.5 3.5 8 12 3.5zM3.5 13.5l4 2M20.5 13.5l-4 2M9 19l6-5M9 14l6 5" />,
};

export type IconName = keyof typeof P;

export function Icon({ name, size = '1.3em' }: { name: IconName; size?: number | string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {P[name]}
    </svg>
  );
}

export function ToolButton({
  icon,
  tip,
  keys,
  on,
  danger,
  badge,
  onClick,
}: {
  icon: IconName;
  tip: string;
  keys?: string;
  on?: boolean;
  danger?: boolean;
  /** A small attention dot, e.g. an update waiting. */
  badge?: boolean;
  onClick: (el: HTMLButtonElement) => void;
}) {
  return (
    <button
      type="button"
      className={`tool${on ? ' on' : ''}${danger ? ' danger' : ''}`}
      data-tip={tip}
      data-keys={keys}
      aria-label={tip}
      aria-pressed={on}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e.currentTarget);
      }}
    >
      <Icon name={icon} />
      {badge ? <i className="tool-badge" /> : null}
    </button>
  );
}
