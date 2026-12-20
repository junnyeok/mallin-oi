import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migration = await readFile(new URL('../supabase/migrations/20261220020000_post_video_previews.sql', import.meta.url), 'utf8');
const editor = await readFile(new URL('../supabase-SQLEditor/20261220-post-video-previews.sql', import.meta.url), 'utf8');
const backup = await readFile(new URL('../supabase-SQLEditor/99_all_backup.sql', import.meta.url), 'utf8');

test('video preview schema and SQL editor copies agree', () => {
  assert.equal(migration, editor);
  assert.ok(backup.includes(migration));
});

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite'));
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
}

test('video previews are exposed only while the original public video remains attached', {
  skip: !PGlite && 'Set PGLITE_MODULE_PATH or install @electric-sql/pglite for local PostgreSQL validation',
}, async () => {
  const db = new PGlite();
  const base = 'https://media.mallin-oi.com/post-video/12345678-1234-4234-8234-123456789abc/';
  const url = `${base}12345678-1234-4234-8234-123456789def.mp4`;
  const otherUrl = `${base}12345678-1234-4234-8234-123456789abc.mp4`;
  const poster = 'data:image/jpeg;base64,/9j/2Q==';
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create table public.posts (
        id bigint primary key,
        is_private boolean not null,
        media_items jsonb not null
      );
      alter table public.posts enable row level security;
    `);
    await db.exec(migration);
    await db.exec(migration);
    await db.query('insert into public.posts values (1, false, $1), (2, true, $1), (3, false, $2)', [
      JSON.stringify([{ type: 'video', url }]),
      JSON.stringify([{ type: 'image', url }]),
    ]);
    await db.query('insert into public.post_video_previews values (1, $1, $2), (2, $1, $2), (3, $1, $2), (1, $3, $2)', [url, poster, otherUrl]);
    await assert.rejects(db.query('insert into public.post_video_previews values (2, $1, $2)', [otherUrl, 'data:text/html;base64,PHNjcmlwdD4=']), /check constraint/i);
    await assert.rejects(db.query('insert into public.post_video_previews values (2, $1, $2)', [otherUrl, `data:image/jpeg;base64,/9j/${'A'.repeat(64000)}`]), /check constraint/i);

    const read = async (id) => (await db.query('select * from public.get_post_video_previews($1)', [id])).rows;
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      assert.deepEqual(await read(1), [{ video_url: url, poster_data_url: poster }]);
      assert.deepEqual(await read(2), []);
      assert.deepEqual(await read(3), []);
      await assert.rejects(db.query('select * from public.post_video_previews'), /permission denied/i);
      await assert.rejects(db.query('delete from public.post_video_previews'), /permission denied/i);
      await db.exec('reset role');
    }

    await db.exec('update public.posts set is_private = true where id = 1; set role anon');
    assert.deepEqual(await read(1), []);
    await db.exec("reset role; update public.posts set is_private = false, media_items = '[]'::jsonb where id = 1; set role authenticated");
    assert.deepEqual(await read(1), []);
    await db.exec('reset role; delete from public.posts where id = 1');
    assert.deepEqual((await db.query('select post_id from public.post_video_previews where post_id = 1')).rows, []);
  } finally {
    await db.close();
  }
});
