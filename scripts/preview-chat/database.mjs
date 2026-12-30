import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { historyRoom, people, rooms } from './sample.mjs';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const readSql = (name) => readFile(new URL('../../' + name, import.meta.url), 'utf8');

// Keys, SQL identifiers, order and casts come only from this fixed list.
const methods = new Map([
  [
    'get_my_notifications_current',
    [
      ['p_offset', 'integer', 0],
      ['p_limit', 'integer', 10],
      ['p_unread_only', 'boolean', false],
    ],
  ],
  ['chat_list', []],
  ['chat_set_title', [['p_room_id', 'uuid'], ['p_title', 'text']]],
  [
    'chat_receipt_counts',
    [
      ['p_room_id', 'uuid'],
      ['p_message_ids', 'bigint[]'],
    ],
  ],
  ['chat_capacity_summary', []],
  ['chat_emoticons', []],
  [
    'chat_attachments',
    [
      ['p_room_id', 'uuid'],
      ['p_message_ids', 'bigint[]'],
    ],
  ],
  [
    'chat_download',
    [
      ['p_room_id', 'uuid'],
      ['p_message_id', 'bigint'],
    ],
  ],
  [
    'chat_send_album',
    [
      ['p_room_id', 'uuid'],
      ['p_body', 'text'],
      ['p_client_id', 'uuid'],
      ['p_files', 'jsonb'],
    ],
  ],
  [
    'chat_send_media',
    [
      ['p_room_id', 'uuid'],
      ['p_body', 'text'],
      ['p_client_id', 'uuid'],
      ['p_name', 'text'],
      ['p_path', 'text'],
    ],
  ],
  [
    'community_media_reserve',
    [
      ['p_scope', 'text'],
      ['p_room_id', 'uuid'],
      ['p_size', 'bigint'],
    ],
  ],
  [
    'community_media_access',
    [
      ['p_room_id', 'uuid'],
      ['p_message_id', 'bigint'],
      ['p_path', 'text'],
      ['p_secret_password', 'text', null],
      ['p_index', 'integer', 0],
    ],
  ],
  [
    'community_media_register',
    [
      ['p_owner', 'uuid'],
      ['p_scope', 'text'],
      ['p_room_id', 'uuid'],
      ['p_path', 'text'],
      ['p_type', 'text'],
      ['p_size', 'bigint'],
    ],
  ],
  ['community_media_pending', []],
  ['community_media_removed', [['p_paths', 'text[]']]],
  ['chat_people', [['p_query', 'text', '']]],
  [
    'chat_messages',
    [
      ['p_room_id', 'uuid'],
      ['p_before_id', 'bigint', null],
    ],
  ],
  [
    'chat_messages_after',
    [
      ['p_room_id', 'uuid'],
      ['p_after_id', 'bigint'],
    ],
  ],
  ['chat_unread', []],
  ['chat_create_self', []],
  [
    'chat_create',
    [
      ['p_member_ids', 'uuid[]'],
      ['p_title', 'text', null],
    ],
  ],
  [
    'chat_send',
    [
      ['p_room_id', 'uuid'],
      ['p_body', 'text'],
      ['p_client_id', 'uuid'],
    ],
  ],
  [
    'chat_read',
    [
      ['p_room_id', 'uuid'],
      ['p_message_id', 'bigint'],
    ],
  ],
  ['chat_leave', [['p_room_id', 'uuid']]],
  [
    'chat_mute',
    [
      ['p_room_id', 'uuid'],
      ['p_muted', 'boolean'],
    ],
  ],
  [
    'chat_invite',
    [
      ['p_room_id', 'uuid'],
      ['p_member_ids', 'uuid[]'],
    ],
  ],
]);

async function rpc(db, person, name, args = {}) {
  const fields = methods.get(name);
  if (!fields) throw Error('Unsupported preview operation');
  const values = fields.map(([key, type, fallback]) =>
    type === 'jsonb' ? JSON.stringify(args[key]) : args[key] ?? fallback,
  );
  const columns = fields.map(([key, type], i) => key + ' => $' + (i + 1) + '::' + type);
  return db.transaction(async (tx) => {
    if (person) {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [person.id]);
      await tx.exec('set local role authenticated');
    } else {
      await tx.exec('set local role service_role');
    }
    const response = await tx.query(
      'select public.' + name + '(' + columns.join(',') + ') as result',
      values,
    );
    return response.rows[0].result;
  });
}

// Historical entries are already read. Insert them together without queuing alerts.
async function seedHistory(db) {
  const { title, participants, messages } = historyRoom;
  const [creator, ...others] = participants.map((i) => people[i]);
  const room = await rpc(db, creator, 'chat_create', {
    p_title: title,
    p_member_ids: others.map((person) => person.id),
  });
  const now = Date.now();
  const entries = messages.map(({ sender, body, minutesAgo }) => ({
    sender_id: people[sender].id,
    body,
    created_at: new Date(now - minutesAgo * 60000),
  }));
  await db.query('update private.chat_rooms set created_at=$1 where id=$2', [
    entries[0].created_at,
    room,
  ]);
  await db.query(
    `with inserted as (
       insert into private.chat_messages (room_id, sender_id, body, created_at, client_id)
       select $1, sender_id, body, created_at, gen_random_uuid()
       from jsonb_to_recordset($2::jsonb) as entry(sender_id uuid, body text, created_at timestamptz)
       order by created_at returning id
     )
     update private.chat_members set last_read_id = (select max(id) from inserted)
     where room_id = $1`,
    [room, JSON.stringify(entries)],
  );
  // Use a file in the newest week and a second one from four weeks earlier.
  // The startup job should leave only the first download available.
  for (const i of [entries.length - 1, entries.length - 25]) {
    await db.query(
      `with sample as (
      update private.chat_messages set has_attachment=true
      where room_id=$1 and created_at=$2 returning id, created_at, body
    )
    insert into private.chat_attachments(message_id, name, mime_type, payload, expires_at)
    select id, '오이마을-산책메모.txt', 'text/plain', convert_to(body,'UTF8'), created_at + interval '720 hours'
    from sample`,
      [room, entries[i].created_at],
    );
  }
}

async function seed(db) {
  for (const person of people) {
    await db.query('insert into auth.users(id) values($1)', [person.id]);
    await db.query('insert into public.profiles(id,nickname,profile_image_url) values($1,$2,$3)', [
      person.id,
      person.nickname,
      person.profile_image_url,
    ]);
  }
  // The first user has one equipped and one unequipped purchase. The fourth
  // user owns only the free pack. No receipts from the actual store are used.
  await db.query('update public.profiles set is_admin=true where id=$1', [people[0].id]);
  for (const [user, item, price, prefix, count, equipped] of [
    ...people.map((_, i) => [i, 'emo-basic-01', 0, 'free-', 7, true]),
    [0, 'emo-cheer-01', 150, 'cheer-', 5, true],
    [0, 'emo-police-01', 230, 'police-', 8, false],
    [1, 'emo-cheer-01', 150, 'cheer-', 5, true],
    [2, 'emo-police-01', 230, 'police-', 8, true],
  ]) {
    await db.query('insert into public.user_store_items values($1,$2,$3)', [
      people[user].id,
      item,
      price,
    ]);
    await db.query(
      `insert into public.user_emoticons
      select $1, $2, $3::text || n, $4 from generate_series(1,$5::int) n`,
      [people[user].id, item, prefix, equipped, count],
    );
  }
  await seedHistory(db);
  for (const [others, title, minutes, messages, unread] of rooms.toReversed()) {
    const room = await rpc(db, people[0], 'chat_create', {
      p_member_ids: others.map((n) => people[n].id),
      p_title: title,
    });
    const at = (i) => new Date(Date.now() - (minutes + (messages.length - 1 - i) * 3) * 60000);
    await db.query('update private.chat_rooms set created_at=$1 where id=$2', [at(-1), room]);
    const ids = [];
    for (const [i, [sender, body]] of messages.entries()) {
      const id = await rpc(db, people[sender], 'chat_send', {
        p_room_id: room,
        p_body: body,
        p_client_id: randomUUID(),
      });
      ids.push(id);
      await db.query('update private.chat_messages set created_at=$1 where id=$2', [at(i), id]);
      await db.query(
        "update public.user_notifications set created_at=$1 where metadata->>'chat_message_id'=$2",
        [at(i), String(id)],
      );
    }
    for (const n of [0, ...others]) {
      const p_message_id = ids.at(-1 - (n === 0 ? unread : 0));
      if (p_message_id) await rpc(db, people[n], 'chat_read', { p_room_id: room, p_message_id });
    }
  }
  // Show both the community bell and chat badge with the same sample account.
  await db.query(`
    insert into public.user_notifications
      (recipient_user_id, actor_user_id, notification_type, title, message, action_url, is_read, created_at, read_at)
    values
      ($1, $2, 'post_reaction_like', '토마토리토님이 네 게시글을 좋아해.', '오늘의 산책길에서 만난 것들', '/post.html?id=1',
        false, now() - interval '20 minutes', null),
      ($1, $3, 'post_comment', '오이소녀님이 네 게시글에 댓글을 남겼어.', '저도 그 산책길 좋아해요!', '/post.html?id=1',
        false, now() - interval '2 hours', null),
      ($1, $2, 'admin_announcement', '말린오이닷컴 커뮤니티 안내', '서로의 일상에 따뜻한 인사를 남겨봐.', null,
        true, now() - interval '3 days', now() - interval '3 days')
  `, [people[0].id, people[1].id, people[2].id]);
  await db.query(`
    insert into public.user_notifications
      (recipient_user_id, actor_user_id, notification_type, title, is_read, created_at, read_at)
    select $1, $2, 'post_reaction_like', '토마토리토님이 네 게시글을 좋아해.', true,
      now() - (n + 3) * interval '1 day', now() - (n + 3) * interval '1 day'
    from generate_series(1, 718) n
  `, [people[0].id, people[1].id]);
}

// The demo uses owner access to simulate the site's notification and block writes.
// Only expose this demo port's own notification inbox and block list.
async function inbox(db, uid, args) {
  const generalOnly = args.exclude_notification_type === 'chat_message';
  if (args.markRead) {
    await db.query(
      `update public.user_notifications set is_read=true, read_at=now()
      where recipient_user_id=$1 and not is_read and ($2::bigint[] is null or id=any($2::bigint[]))
        and (not $3::boolean or notification_type <> 'chat_message')`,
      [uid, args.ids ?? null, generalOnly],
    );
  }
  const { rows } = await db.query(
    `select * from public.user_notifications
    where recipient_user_id=$1 and (not $2::boolean or not is_read)
      and (not $3::boolean or notification_type <> 'chat_message')
    order by created_at desc,id desc`,
    [uid, args.is_read === false, generalOnly],
  );
  return { data: rows, count: rows.length, error: null };
}

export function maintenanceDay(now) {
  return Math.floor((now + 5 * 3600000) / 86400000);
}

export async function startChat() {
  const db = new PGlite();
  await db.exec(await readSql('tests/fixtures/site-chat.sql'));
  await db.exec(await readSql('supabase/migrations/20261227000000_site_chat.sql'));
  await db.exec(
    await readSql('supabase/migrations/20261227010000_site_chat_notification_cleanup.sql'),
  );
  await db.exec(await readSql('tests/fixtures/site-chat-preview.sql'));
  // The chat preview has no real posts. Keep other users' private-post reads closed.
  await db.exec(`
    create table public.posts (id bigint primary key, author_id uuid, media_items jsonb);
    create function public.get_post_detail(bigint, text)
      returns table(is_unlocked boolean) language sql stable as $$ select false $$;
  `);
  for (const name of [
    '013000_site_chat_emoticons',
    '015000_site_chat_attachments',
    '020000_site_chat_retention',
    '030000_site_chat_metrics',
    '040000_site_chat_media',
    '060000_site_chat_read_receipts',
    '070000_site_chat_policy_only',
    '080000_site_chat_inbox_leave',
    '090000_site_chat_self',
    '100000_site_chat_albums',
  ]) {
    await db.exec(await readSql('supabase/migrations/20261227' + name + '.sql'));
  }
  await db.exec(await readSql('tests/fixtures/site-notifications.sql'));
  await db.exec(await readSql('supabase/migrations/20261227120000_site_general_notifications.sql'));
  const limit = Number(process.env.CHAT_PREVIEW_QUOTA_MB || 512);
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error('Invalid chat preview quota');
  await db.query('update private.chat_capacity set capacity_bytes=$1', [limit * 1024 * 1024]);
  await seed(db);
  // Seed the sample threads as existing conversations, then apply the current room rules.
  await db.exec(await readSql('supabase/migrations/20261227130000_site_chat_wait_for_first_message.sql'));
  await db.exec(await readSql('supabase/migrations/20261227140000_site_chat_inbox_order.sql'));
  await db.exec(await readSql('supabase/migrations/20261227150000_site_chat_personal_title.sql'));
  await db.exec(await readSql('supabase/migrations/20261230160000_site_chat_visible_receipts.sql'));
  // PGlite lacks pg_cron. Run on boot and catch up after sleep at 04:00 KST.
  let lastDay,
    lastGeneralDay,
    lastSample,
    busy = false;
  async function maintain() {
    if (busy) return;
    const now = Date.now();
    const day = maintenanceDay(now);
    const generalDay = maintenanceDay(now - 10 * 60_000);
    busy = true;
    try {
      if (lastDay !== day) {
        await db.query('select private.chat_maintenance()');
        lastDay = day;
        lastSample = now;
      } else if (now - lastSample >= 15 * 60_000) {
        await db.query('select private.chat_storage_metrics()');
        lastSample = now;
      }
      if (lastGeneralDay !== generalDay) {
        await db.query('select private.general_notification_maintenance()');
        lastGeneralDay = generalDay;
      }
    } finally {
      busy = false;
    }
  }
  await maintain();
  setInterval(
    () => maintain().catch((e) => console.error('Chat maintenance failed', e.code)),
    60000,
  ).unref();
  const execute = async (person, { name, args = {} }) => {
    const uid = person.id;
    if (name === 'user_notifications') {
      return inbox(db, uid, args);
    }
    if (name === 'community_member_blocks') {
      if (args.block)
        await db.query(
          'insert into public.community_member_blocks(member_id,blocked_id) values ($1,$2) on conflict do nothing',
          [uid, args.block],
        );
      if (args.unblock && args.blocked_id)
        await db.query(
          'delete from public.community_member_blocks where member_id=$1 and blocked_id=$2',
          [uid, args.blocked_id],
        );
      const { rows } = await db.query(
        'select blocked_id from public.community_member_blocks where member_id=$1',
        [uid],
      );
      return { data: rows, error: null };
    }
    if (name.startsWith('community_media_')) throw Error('Use the preview upload controller');
    return { data: await rpc(db, person, name, args), error: null };
  };
  const { previewMedia } = await import('./media.mjs');
  execute.media = previewMedia({
    rpc: (person, name, args) => rpc(db, person, name, args),
    admin: (name, args) => rpc(db, null, name, args),
  });
  return execute;
}
