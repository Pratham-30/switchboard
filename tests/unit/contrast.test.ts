import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SESSION_HEX, THEMES, XTERM_THEMES } from '../../src/renderer/src/theme/themes';

function luminance(hex: string): number {
  const n = hex.replace('#', '').slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(n.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

function tokens(theme: string): Record<string, string> {
  const css = readFileSync('src/renderer/src/theme/tokens.css', 'utf8');
  const block = (selector: string) => {
    const at = css.indexOf(selector);
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
  };
  const out: Record<string, string> = {};
  for (const src of [block(":root[data-theme='matrix']"), block(`:root[data-theme='${theme}']`)]) {
    for (const m of src.matchAll(/--sb-([a-z-]+):\s*(#[0-9a-f]{6})/gi)) out[m[1]!] = m[2]!;
  }
  return out;
}

describe.each(THEMES)('%s theme contrast (WCAG AA, 4.5:1)', (name) => {
  const t = XTERM_THEMES[name];
  const bg = t.background!;

  it('terminal foreground and every ANSI colour except black read on the background', () => {
    const keys = ['foreground', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed',
      'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const;
    const failing = keys.map((k) => [k, contrast(t[k]!, bg)] as const).filter(([, r]) => r < 4.5);
    expect(failing).toEqual([]);
  });

  it('chrome text reads on every chrome surface', () => {
    const tk = tokens(name);
    const failing: string[] = [];
    for (const fg of ['ink', 'ink-dim', 'ink-faint', 'accent', 'ok', 'data', 'alert', 'warn']) {
      for (const surface of ['void', 'deck', 'panel', 'term']) {
        const r = contrast(tk[fg]!, tk[surface]!);
        if (r < 4.5) failing.push(`${fg} on ${surface}: ${r.toFixed(2)}`);
      }
    }
    expect(failing).toEqual([]);
  });

  it('every terminal colour swatch stands out from the terminal background', () => {
    const failing = Object.entries(SESSION_HEX).filter(([, hex]) => contrast(hex, bg) < 4.5);
    expect(failing).toEqual([]);
  });
});
