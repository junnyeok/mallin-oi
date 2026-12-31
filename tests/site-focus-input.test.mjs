import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../assets/js/modules/site-focus-input.js', import.meta.url), 'utf8');

function loadPage({ storage = new Map(), calendar = false } = {}) {
  const dataset = {};
  const listeners = new Map();
  runInNewContext(source, {
    document: {
      documentElement: { dataset },
      body: { matches: () => calendar },
      addEventListener: (type, listener) => listeners.set(type, listener),
    },
    sessionStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
    },
  });
  return {
    mode: () => dataset.siteFocusInput,
    send: (type, event = {}) => listeners.get(type)?.(event),
  };
}

test('keyboard navigation reveals focus until a pointer is used again', () => {
  const storage = new Map();
  const page = loadPage({ storage });
  assert.equal(page.mode(), 'pointer');

  page.send('keydown', { key: 'ArrowDown', altKey: true });
  assert.equal(page.mode(), 'pointer');
  page.send('keydown', { key: 'Tab' });
  assert.equal(page.mode(), 'keyboard');
  assert.equal(loadPage({ storage }).mode(), 'keyboard');

  page.send('pointerdown', { pointerType: 'touch' });
  assert.equal(page.mode(), 'pointer');
  assert.equal(loadPage({ storage }).mode(), 'pointer');
});

test('focus still follows the current input when tab storage is unavailable', () => {
  const unavailable = () => { throw new Error('storage unavailable'); };
  const page = loadPage({ storage: { get: unavailable, set: unavailable } });
  page.send('keydown', { key: 'ArrowRight' });
  assert.equal(page.mode(), 'keyboard');
  page.send('pointerdown', { pointerType: 'mouse' });
  assert.equal(page.mode(), 'pointer');
});

test('the standalone calendar keeps its own focus styling', () => {
  const page = loadPage({ calendar: true });
  page.send('pointerdown');
  page.send('keydown', { key: 'Tab' });
  assert.equal(page.mode(), undefined);
});
