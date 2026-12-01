import { cp, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const out = resolve(root, 'dist');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const item of ['index.html', 'src']) await cp(resolve(root, item), resolve(out, item), { recursive: true });
try { await stat(resolve(root, 'public')); await cp(resolve(root, 'public'), resolve(out, 'public'), { recursive: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const html = await readFile(resolve(out, 'index.html'), 'utf8');
if (!html.includes('src/app.js')) throw new Error('App entry missing from index.html');
console.log('Built a static, browser-local application in dist/.');
