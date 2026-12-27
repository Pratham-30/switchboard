import type { ReactNode } from 'react';
import type { StatusKind } from '../lib/display';

type Pt = [number, number];
const px = (pts: Pt[]) => pts.map(([x, y]) => <rect key={`${x},${y}`} x={x} y={y} width={1} height={1} />);

const CHECK: Pt[] = [[1, 4], [1, 5], [2, 5], [2, 6], [3, 6], [3, 7], [4, 5], [4, 6], [5, 4], [5, 5], [6, 3], [6, 4], [7, 2], [7, 3]];
const CROSS: Pt[] = [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [7, 1], [6, 2], [5, 3], [3, 5], [2, 6], [1, 7], [2, 1], [1, 2], [6, 7], [7, 6], [6, 1], [7, 2], [1, 6], [2, 7]];
const BANG: Pt[] = [[4, 0], [4, 1], [4, 2], [4, 3], [4, 4], [4, 5], [4, 7], [4, 8], [3, 1], [5, 1], [3, 2], [5, 2], [3, 3], [5, 3]];
const BOX: Pt[] = [[2, 2], [3, 2], [4, 2], [5, 2], [6, 2], [2, 6], [3, 6], [4, 6], [5, 6], [6, 6], [2, 3], [2, 4], [2, 5], [6, 3], [6, 4], [6, 5]];
const DASH: Pt[] = [[3, 4], [4, 4], [5, 4]];

// Shell running: a three-column fall of pixel rain, each column on its own beat.
const rain = (
  <>
    {[
      [1, '0.9s', '0s'],
      [4, '1.2s', '-0.5s'],
      [7, '0.75s', '-0.2s'],
    ].map(([x, dur, delay]) => (
      <g key={x} className="drop" style={{ ['--dur' as string]: dur, ['--delay' as string]: delay }}>
        <rect x={x} y={0} width={1} height={1} className="t1" />
        <rect x={x} y={-1} width={1} height={1} className="t2" />
        <rect x={x} y={-2} width={1} height={1} className="t3" />
      </g>
    ))}
  </>
);

// Claude working: three dots taking turns to hop.
const dots = (
  <>
    {[0, 3, 6].map((x, i) => (
      <rect key={x} x={x + 0.5} y={4} width={2} height={2} className="dot" style={{ ['--delay' as string]: `${i * 0.15}s` }} />
    ))}
  </>
);

const SPRITES: Record<StatusKind, ReactNode> = {
  running: rain,
  claude: dots,
  needs: px(BANG),
  success: px(CHECK),
  claudeDone: px(CHECK),
  failure: px(CROSS),
  claudeIdle: px(DASH),
  idle: px(DASH),
  exited: px(BOX),
};

export function PixelStatus({ kind, tip }: { kind: StatusKind; tip?: string }) {
  return (
    <svg className={`px ${kind}`} viewBox="0 0 9 9" role="img" aria-label={tip ?? kind} data-tip={tip}>
      {SPRITES[kind]}
    </svg>
  );
}
