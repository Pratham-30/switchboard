import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import zlogin from '../../resources/shell/zsh/.zlogin?raw';
import zprofile from '../../resources/shell/zsh/.zprofile?raw';
import zshenv from '../../resources/shell/zsh/.zshenv?raw';
import zshrc from '../../resources/shell/zsh/.zshrc?raw';
import integration from '../../resources/shell/zsh/switchboard.zsh?raw';

const ZSH_FILES: Record<string, string> = {
  '.zshenv': zshenv,
  '.zprofile': zprofile,
  '.zshrc': zshrc,
  '.zlogin': zlogin,
  'switchboard.zsh': integration,
};

/** Writes the zsh wrapper into the daemon's home and returns its directory. */
export function installZshIntegration(shellDir: string): string {
  const dir = join(shellDir, 'zsh');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const [name, body] of Object.entries(ZSH_FILES)) {
    const file = join(dir, name);
    let current: string | null = null;
    try {
      current = readFileSync(file, 'utf8');
    } catch {
      // Not installed yet.
    }
    if (current !== body) writeFileSync(file, body, { mode: 0o600 });
  }
  return dir;
}

/** Inverse of `_sb_esc` in switchboard.zsh. */
export function decodeOscText(s: string): string {
  return s.replace(/\\(\\|x([0-9a-fA-F]{2}))/g, (_m, _a: string, hex?: string) => (hex ? String.fromCharCode(parseInt(hex, 16)) : '\\'));
}
