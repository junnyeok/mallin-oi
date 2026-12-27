// The queue renders LPs at 49 CSS pixels. Keep full-size covers for the player.
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

globalThis.window = { location: new URL('http://localhost/') };
const { BGM_CATALOG } = await import('../assets/js/modules/store-data.js');
const root = new URL('../', import.meta.url);
const directory = new URL('images/BGM/queue/', root);
await mkdir(directory, { recursive: true });
for (const { id, coverPath } of BGM_CATALOG) {
  const source = new URL(coverPath.slice(1), root);
  const destination = new URL(id + '.webp', directory);
  execFileSync('cwebp', ['-quiet', '-resize', '160', '0', '-q', '84',
    fileURLToPath(source), '-o', fileURLToPath(destination)]);
}
