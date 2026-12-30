import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(
  new URL('../assets/js/modules/profile.js', import.meta.url),
  'utf8',
);
const profileSource = source
  .slice(source.indexOf('function decodeProfileImage('))
  .replace('export ', '');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function openProfile({ user, targetUserId = '', mobile = false, sessionReady = Promise.resolve() }) {
  const calls = [];
  const mediaRequests = [];
  const card = { hidden: true };
  const status = { hidden: false };
  const main = {
    isConnected: true,
    querySelector: selector => ({
      '.profile-card': card,
      '#profileLoadStatus': status,
    })[selector],
  };
  const response = deferred();
  const level = deferred();
  const media = deferred();
  let expire;
  let navigationCurrent = true;
  class ProfileImage {
    decode() {
      mediaRequests.push(this.src);
      return media.promise;
    }
  }
  const character = new ProfileImage();
  const avatar = new ProfileImage();
  const row = {
    id: targetUserId || user?.id,
    nickname: 'Tomato',
    bio: 'A profile with equipped items',
    profile_image_url: '/avatar.png',
    equipped_character_image_url: '/tomato.png',
    equipped_profile_background_item_id: 'BG-01',
    equipped_profile_frame_item_id: 'BF-01',
    equipped_character_effect_item_id: 'effect',
  };
  const read = name => id => {
    calls.push([name, id]);
    return response.promise;
  };
  const detectInventoryRead = name => () => {
    calls.push([name]);
    throw new Error('The profile card should not read the inventory');
  };
  const init = runInNewContext(`${profileSource}\ninitProfile`, {
    document: {
      body: { dataset: { page: 'profile' } },
      querySelector: () => main,
    },
    window: {
      matchMedia(query) {
        assert.equal(query, '(max-width: 700px)');
        return { matches: mobile };
      },
      setTimeout(callback) { expire = callback; },
      clearTimeout() { expire = undefined; },
    },
    Image: ProfileImage,
    PROFILE_MEDIA_WAIT_MS: 900,
    $: id => ({
      profileCharacterImage: character,
      profileAvatar: avatar,
    })[id],
    destroyProfileBioContrastController() {},
    async destroyProfileFeaturedBgm() {},
    getCurrentUser: async () => {
      await sessionReady;
      return user;
    },
    getTargetUserIdFromUrl: () => targetUserId,
    loadProfileLevel(id) {
      calls.push(['level', id]);
      return level.promise;
    },
    loadProfileRow: read('personal profile'),
    loadPublicProfileRow: read('public profile'),
    loadOwnedCharacters: detectInventoryRead('characters'),
    loadCharacterInventory: detectInventoryRead('skins'),
    loadOwnedStoreItemIdsByUserId: detectInventoryRead('owned items'),
    loadPickleLedger: detectInventoryRead('pickle ledger'),
    applyBgmPreferencesToLocal() {},
    getBgmPreferencesFromProfileRow() {},
    getUserEmail: () => '',
    normalizeProfileBio: value => value,
    applyProfileModeUI({ nickname, profileRow }) {
      calls.push(['identity', nickname]);
      avatar.src = profileRow.profile_image_url;
    },
    getCharacterImageSrc: value => value,
    renderEquippedCharacterEffectOnPreview: id => calls.push(['effect', id]),
    applyProfileBackground: profile => calls.push(['background', profile.equipped_profile_background_item_id]),
    applyProfileFrame: profile => calls.push(['frame', profile.equipped_profile_frame_item_id]),
    getProfileBackgroundByItemId: id => ({
      mobileImagePath: `/${id}-mobile.png`,
      pcImagePath: `/${id}.png`,
    }),
    getProfileFrameByItemId: id => ({
      mobileImagePath: `/${id}-mobile.png`,
      pcImagePath: `/${id}.png`,
    }),
    mountCommunityActions() {},
    initProfileFeaturedBgm() {
      calls.push(['featured BGM', card.hidden]);
      // Native audio readiness can remain pending after the real profile is visible.
      return new Promise(() => {});
    },
    console: { error() {} },
  });

  const ready = init({ isNavigationCurrent: () => navigationCurrent });
  return {
    ready,
    calls,
    mediaRequests,
    main,
    character,
    card,
    status,
    resolveProfile: (value = row) => response.resolve(value),
    rejectProfile: () => response.reject(new Error('Profile request failed')),
    leaveProfile: () => { navigationCurrent = false; },
    resolveLevel: () => level.resolve(),
    resolveMedia: () => media.resolve(),
    expire: () => expire(),
  };
}

for (const { label, user, targetUserId, repository, mobile } of [
  {
    label: '내 프로필 딥링크',
    user: { id: 'viewer' },
    repository: 'personal profile',
    mobile: true,
  },
  {
    label: '다른 회원의 프로필',
    user: null,
    targetUserId: 'member',
    repository: 'public profile',
    mobile: false,
  },
]) {
  test(`${label}에서 인벤토리나 음악을 기다리지 않고 실제 장착 이미지를 표시한다`, { timeout: 1000 }, async () => {
    const profile = openProfile({ user, targetUserId, mobile });
    const id = targetUserId || user.id;
    await new Promise(setImmediate);
    assert.deepEqual(profile.calls, [['level', id], [repository, id]]);

    profile.resolveProfile();
    await new Promise(setImmediate);
    assert.deepEqual(profile.calls, [
      ['level', id],
      [repository, id],
      ['identity', 'Tomato'],
      ['effect', 'effect'],
      ['background', 'BG-01'],
      ['frame', 'BF-01'],
    ]);
    assert.equal(profile.character.src, '/tomato.png');
    assert.equal(profile.character.alt, user ? '내 캐릭터' : '이용자 캐릭터');
    const suffix = mobile ? '-mobile' : '';
    assert.deepEqual(profile.mediaRequests, [
      '/avatar.png',
      '/tomato.png',
      `/BG-01${suffix}.png`,
      `/BF-01${suffix}.png`,
    ]);
    assert.equal(profile.card.hidden, true);
    assert.equal(profile.status.hidden, false);

    profile.resolveMedia();
    profile.resolveLevel();
    await profile.ready;
    assert.equal(profile.card.hidden, false);
    assert.equal(profile.status.hidden, true);
    assert.deepEqual(profile.calls.at(-1), ['featured BGM', false]);
  });
}

test('이미지나 레벨 응답이 늦어도 제한 시간이 지나면 프로필을 표시한다', { timeout: 1000 }, async () => {
  const profile = openProfile({ user: { id: 'viewer' } });
  profile.resolveProfile();
  await new Promise(setImmediate);
  assert.equal(profile.card.hidden, true);
  profile.expire();
  await profile.ready;
  assert.equal(profile.card.hidden, false);
  assert.equal(profile.status.hidden, true);
});

test('뒤로 가는 중 이전 프로필의 로그인 확인이 끝나도 새 화면을 방해하지 않는다', { timeout: 1000 }, async () => {
  const session = deferred();
  const profile = openProfile({ user: null, sessionReady: session.promise });
  profile.leaveProfile();
  session.resolve();
  await profile.ready;
  assert.equal(profile.main.isConnected, true);
  assert.deepEqual(profile.calls, []);
  assert.equal(profile.card.hidden, true);
});

test('다른 페이지로 이동한 뒤 도착한 프로필 응답은 화면에 적용하지 않는다', { timeout: 1000 }, async () => {
  const profile = openProfile({ user: { id: 'viewer' } });
  await new Promise(setImmediate);
  profile.main.isConnected = false;
  profile.resolveProfile();
  await profile.ready;
  assert.deepEqual(profile.calls, [
    ['level', 'viewer'],
    ['personal profile', 'viewer'],
  ]);
});

test('이미지를 읽는 동안 나간 화면에는 카드나 음악을 늦게 표시하지 않는다', { timeout: 1000 }, async () => {
  const profile = openProfile({ user: { id: 'viewer' } });
  profile.resolveProfile();
  await new Promise(setImmediate);
  profile.main.isConnected = false;
  profile.resolveMedia();
  profile.resolveLevel();
  await profile.ready;
  assert.equal(profile.card.hidden, true);
  assert.equal(profile.calls.some(([name]) => name === 'featured BGM'), false);
});

test('프로필이 없거나 요청이 실패하면 기본 카드 대신 상태를 안내한다', async () => {
  const missing = openProfile({ targetUserId: 'missing' });
  missing.resolveProfile(null);
  await missing.ready;
  assert.equal(missing.card.hidden, true);
  assert.match(missing.status.textContent, /볼 수 없는/);

  const failed = openProfile({ targetUserId: 'unavailable' });
  failed.rejectProfile();
  await failed.ready;
  assert.equal(failed.card.hidden, true);
  assert.match(failed.status.textContent, /새로고침/);
});

test('첫 화면은 기본 캐릭터 대신 접근 가능한 프로필 로딩 표시를 사용한다', async () => {
  const html = await readFile(new URL('../profile.html', import.meta.url), 'utf8');
  assert.match(html, /<p\b[^>]*\bid="profileLoadStatus"[^>]*\brole="status"/);
  assert.match(html, /id="profileLoadStatus"[^>]*>\s*<span class="site-loading-screen">\s*방울토마토리토가 신분증을 뽑아주고 있어\s*<img/);
  assert.doesNotMatch(html, /프로필을 불러오는 중/);
  assert.match(html, /<div\b[^>]*\bclass="profile-card"[^>]*\bhidden\b/);
  for (const id of ['profileAvatar', 'profileCharacterImage']) {
    const image = html.match(new RegExp(`<img\\b[^>]*\\bid="${id}"[^>]*>`))?.[0];
    assert.ok(image, `Missing image element: ${id}`);
    assert.doesNotMatch(image, /\bsrc=/);
  }
});
