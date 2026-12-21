import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';

const run = promisify(execFile);
const expected = {
  'calendar-study.html': './mallin-plus.html#calendar',
  'calendar-work.html': './mallin-plus.html#calendar',
  'calendar-event.html': './mallin-plus.html#calendar',
  'calendar-groups.html': './mallin-plus.html#calendar',
  'app-calendar.html': './mallin-plus.html#calendar',
  'app-calendar-settings.html': './mallin-plus.html#calendar',
};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'mallinoi-calendar-pages-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const site = join(root, '_site');
  const script = join(root, 'scripts/build-calendar-redirects.mjs');
  await mkdir(join(root, 'scripts'));
  await copyFile(new URL('../scripts/build-calendar-redirects.mjs', import.meta.url), script);
  await mkdir(site);
  for (const name of [...Object.keys(expected), 'index.html']) {
    await writeFile(join(root, name), 'source');
    await copyFile(join(root, name), join(site, name));
  }
  return { site, root, build: (...args) => run(process.execPath, [script, ...args], { cwd: root }) };
}

test('Pages calendar copies redirect even without JavaScript and leave app sources intact', async t => {
  const { site, root, build } = await fixture(t);
  await build();
  for (const [name, target] of Object.entries(expected)) {
    const html = await readFile(join(site, name), 'utf8');
    assert.ok(html.includes(`http-equiv="refresh" content="0;url=${target}"`));
    assert.ok(html.includes(`<a href="${target}">`));
    assert.doesNotMatch(html, /<script|<main|source/i);
    assert.equal(await readFile(join(root, name), 'utf8'), 'source');
  }
  assert.equal(await readFile(join(site, 'index.html'), 'utf8'), 'source');
});

test('Pages redirects reject other output paths and linked originals before any edits', async t => {
  const { site, root, build } = await fixture(t);
  await assert.rejects(build(root), /no arguments/);
  const name = 'app-calendar-settings.html';
  for (const makeLink of [symlink, link]) {
    await rm(join(site, name));
    await makeLink(join(root, name), join(site, name));
    await assert.rejects(build(), /standalone copy/);
    assert.equal(await readFile(join(root, name), 'utf8'), 'source');
    assert.equal(await readFile(join(site, 'calendar-study.html'), 'utf8'), 'source');
  }
  await rm(site, { recursive: true });
  await symlink(root, site, 'dir');
  await assert.rejects(build(), /local _site/);
  assert.equal(await readFile(join(root, name), 'utf8'), 'source');
});


test('stale offline calendar and category pages redirect before loading the old website', async () => {
  const handlers = new Map();
  const origin = 'https://mallin-oi.com';
  runInNewContext(await readFile(new URL('../sw.js', import.meta.url), 'utf8'), {
    URL,
    Response,
    self: {
      location: { origin },
      addEventListener(name, handler) { handlers.set(name, handler); },
    },
    caches: { match() { throw new Error('Old calendar cache must not be opened'); } },
    fetch() { throw new Error('Network is offline'); },
  });

  const webRedirects = { ...expected, ...Object.fromEntries(['study', 'work', 'event', 'career'].map(kind => [kind + '.html', './posts-all.html'])) };
  for (const [name, target] of Object.entries(webRedirects)) {
    let response;
    handlers.get('fetch')({
      request: { url: `${origin}/${name}?app=calendar`, method: 'GET', mode: 'navigate' },
      respondWith(promise) { response = promise; },
    });
    assert.equal((await response).headers.get('location'), new URL(target, origin).href);
  }
});
