import { lstat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Only replace the Pages copies. Capacitor packages the original HTML from the repository root.
const site = fileURLToPath(new URL('../_site', import.meta.url));
const redirects = {
  'calendar-study.html': ['./mallin-plus.html#calendar', '말린오이 캘린더 앱 안내'],
  'calendar-work.html': ['./mallin-plus.html#calendar', '말린오이 캘린더 앱 안내'],
  'calendar-event.html': ['./mallin-plus.html#calendar', '말린오이 캘린더 앱 안내'],
  'calendar-groups.html': ['./mallin-plus.html#calendar', '말린오이 캘린더 앱 안내'],
  'app-calendar.html': ['./mallin-plus.html#calendar', '말린오이 캘린더 앱 안내'],
  'app-calendar-settings.html': ['./mallin-plus.html#calendar', '말린오이 캘린더 앱 안내'],
};

if (process.argv.length !== 2 || !(await lstat(site)).isDirectory()) {
  throw new Error('Expected the local _site directory and no arguments');
}

// Validate all six before writing so neither symlinks nor hard links can change app sources.
for (const file of Object.keys(redirects)) {
  const stat = await lstat(join(site, file));
  if (!stat.isFile() || stat.nlink !== 1) throw new Error(`Expected a standalone copy of ${file}`);
}

for (const [file, [href, label]] of Object.entries(redirects)) {
  await writeFile(join(site, file), `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex">
    <meta http-equiv="refresh" content="0;url=${href}">
    <title>${label} | 말린오이닷컴</title>
  </head>
  <body>
    <p><a href="${href}">${label} 페이지로 이동하기</a></p>
  </body>
</html>
`);
}
