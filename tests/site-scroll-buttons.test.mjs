import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

test('말린오이닷컴 일반 웹 페이지에는 공통 스크롤 버튼 스타일과 초기화 경로가 있다', async () => {
  const standaloneAppPages = new Set(['app-calendar.html', 'app-calendar-settings.html', 'ledger-privacy.html', 'offline.html']);
  const redirectPages = new Set(['study.html', 'work.html', 'event.html', 'career.html']);
  const rootPages = (await readdir('.')).filter(file => file.endsWith('.html') && !standaloneAppPages.has(file) && !redirectPages.has(file));
  for (const file of redirectPages) {
    assert.match(await readFile(file, 'utf8'), /http-equiv="refresh" content="0;url=\.\/posts-all\.html"/, file);
  }
  const accountPages = (await readdir('account')).filter(file => file.endsWith('.html')).map(file => `account/${file}`);
  for (const file of [...rootPages, ...accountPages]) {
    const html = await readFile(file, 'utf8');
    assert.match(html, /assets\/css\/components\/scroll-buttons\.css/, file);
    assert.match(html, /assets\/js\/(?:boot|scroll-buttons-entry)\.js/, file);
  }
});
