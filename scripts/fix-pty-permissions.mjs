// node-pty's prebuilt spawn-helper lacks +x, which surfaces only as "posix_spawnp failed".
import { chmodSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

function nodePtyRoot() {
  try {
    return dirname(require.resolve('node-pty/package.json'));
  } catch {
    return null;
  }
}

const root = nodePtyRoot();
if (!root) process.exit(0);

const candidates = [
  join(root, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper'),
  join(root, 'build', 'Release', 'spawn-helper'),
];

let fixed = 0;
for (const p of candidates) {
  if (!existsSync(p)) continue;
  if (statSync(p).mode & 0o100) continue;
  chmodSync(p, 0o755);
  fixed += 1;
  console.log(`[fix-pty-permissions] chmod +x ${p}`);
}

if (fixed === 0) console.log('[fix-pty-permissions] nothing to fix');
