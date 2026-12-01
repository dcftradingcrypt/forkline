import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
for (const dir of ['src', 'scripts']) {
  for (const file of await readdir(resolve(root, dir))) {
    if (!/\.(m?js)$/.test(file)) continue;
    const result = spawnSync(process.execPath, ['--check', resolve(root, dir, file)], { encoding: 'utf8' });
    if (result.status !== 0) { console.error(result.stderr); process.exit(result.status || 1); }
  }
}
console.log('All JavaScript modules parse.');
