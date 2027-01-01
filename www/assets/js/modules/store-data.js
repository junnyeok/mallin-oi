import { withAssetVersion } from './site-version.js';

export const WELCOME_BGM_PREVIEW = [
  {
    code: 'bgm-welcome',
    label: '말린오이닷컴 환영 BGM',
    imagePath: withAssetVersion('./images/BGM/welcome.png'),
    displayOrder: 1,
  },
];

export const TETO_CARROT_BGM_PREVIEW = [
  {
    code: 'bgm-tetocarrot',
    label: '테토당근 BGM',
    imagePath: withAssetVersion('./images/BGM/tetocarrot.png'),
    displayOrder: 1,
  },
];

export const GRILLED_EGG_BGM_PREVIEW = [
  {
    code: 'bgm-grilledegg',
    label: '구운계란의 PT수업 BGM',
    imagePath: withAssetVersion('./images/BGM/macho-grilled-egg.png'),
    displayOrder: 1,
  },
];

export const EGGPOTATO_KARAOKE_BGM_PREVIEW = [
  {
    code: 'bgm-eggpotato-karaoke',
    label: '알감자교수님의 찐 락발라드 BGM',
    imagePath: withAssetVersion('./images/BGM/potato-karaoke.png'),
    displayOrder: 1,
  },
];

export const CUCUMBER_GIRL_BGM_PREVIEW = [
  {
    code: 'bgm-cucumbergirl',
    label: '오이소녀의 데뷔 BGM',
    imagePath: withAssetVersion('./images/BGM/cucumbergirl-debuet.png'),
    displayOrder: 1,
  },
];

export const AVOCADO_SUNSET_BGM_PREVIEW = [
  {
    code: 'bgm-avocado-sunset',
    label: '아보카도의 산책 BGM',
    imagePath: withAssetVersion('./images/BGM/avocado-sunset.png'),
    displayOrder: 1,
  },
];

export const REGGAE_CUCUMBER_BGM_PREVIEW = [
  {
    code: 'bgm-reggae',
    label: '레게 말린오이 BGM',
    imagePath: withAssetVersion('./images/BGM/reggae-cucumber.png'),
    displayOrder: 1,
  },
];

export const LOFI_CUCUMBER_BGM_PREVIEW = [
  {
    code: 'bgm-lofi-cucumber',
    label: 'lofi 말린오이 BGM',
    imagePath: withAssetVersion('./images/BGM/lofi-cucumber.png'),
    displayOrder: 1,
  },
];

export const CHERRY_SMILE_BGM_PREVIEW = [
  {
    code: 'bgm-cherry-smile',
    label: 'Cherry Smile LP',
    imagePath: withAssetVersion('./images/BGM/Cherry-Smile_LP.png'),
    displayOrder: 1,
  },
];

export const YOURE_FAKE_BGM_PREVIEW = [
  {
    code: 'bgm-youre-fake',
    label: 'you’re fake LP',
    imagePath: withAssetVersion('./images/BGM/you’re-fake_LP.png'),
    displayOrder: 1,
  },
];

export const NIGHT_MELODY_BGM_PREVIEW = [
  {
    code: 'bgm-night-melody',
    label: '늦은 밤 멜로디 LP',
    imagePath: withAssetVersion('./images/BGM/Night-melody_LP.png'),
    displayOrder: 1,
  },
];

export const BURNING_SOUL_BGM_PREVIEW = [
  {
    code: 'bgm-burning-soul',
    label: 'Burning Soul LP',
    imagePath: withAssetVersion('./images/BGM/Burning-Soul_LP.png'),
    displayOrder: 1,
  },
];

export const EMPTY_ROAD_BGM_PREVIEW = [
  {
    code: 'bgm-empty-road',
    label: '텅 빈 거리 LP',
    imagePath: withAssetVersion('./images/BGM/Empty-road_LP.png'),
    displayOrder: 1,
  },
];

export const RUN_BGM_PREVIEW = [
  {
    code: 'bgm-cucumbergirl-run',
    label: 'まだいけるよ LP',
    imagePath: withAssetVersion('./images/BGM/Run_LP.png'),
    displayOrder: 1,
  },
];

export const MUSCLE_NIGHT_BGM_PREVIEW = [
  {
    code: 'bgm-grilledegg-muscle-night',
    label: 'MUSCLE NIGHT LP',
    imagePath: withAssetVersion('./images/BGM/MUSCLE-NIGHT_LP.png'),
    displayOrder: 1,
  },
];

export const PIXEL_HEART_BGM_PREVIEW = [
  {
    code: 'bgm-pixel-heart',
    label: 'PIXEL HEART LP',
    imagePath: withAssetVersion('./images/BGM/Pixel-Heart_LP.png'),
    displayOrder: 1,
  },
];

export const BOYGROUP_BGM_PREVIEW = [
  {
    code: 'bgm-boygroup-01-lp',
    label: '네가 머문 자리 LP',
    imagePath: withAssetVersion('./images/BGM/네가머문자리.png'),
    displayOrder: 1,
  },
];

const MUSCLE_FESTIVAL_BGM_ITEM_ID = 'bgm-cucumbergirl&grilledegg-01';
const MUSCLE_FESTIVAL_BGM_TITLE = 'シャキッ！ムキッ！マッスル祭！';
const MUSCLE_FESTIVAL_BGM_AUDIO = withAssetVersion('./assets/mp3/シャキッ！ムキッ！マッスル祭！.mp3');
const MUSCLE_FESTIVAL_BGM_PREVIEW = [
  {
    code: 'bgm-cucumbergirl-grilledegg-01-lp',
    label: `${MUSCLE_FESTIVAL_BGM_TITLE} LP`,
    imagePath: withAssetVersion('./images/BGM/シャキッ！ムキッ！マッスル祭！.png'),
    displayOrder: 1,
  },
];

const SHOP_CLOSED_BGM_ITEM_ID = 'bgm-paprikegirl-01';
const SHOP_CLOSED_BGM_TITLE = "Shop's Closed";
const SHOP_CLOSED_BGM_AUDIO = withAssetVersion("./assets/mp3/Shop's Closed.mp3");
const SHOP_CLOSED_BGM_PREVIEW = [
  {
    code: 'bgm-paprikegirl-01-lp',
    label: `${SHOP_CLOSED_BGM_TITLE} LP`,
    imagePath: withAssetVersion("./images/BGM/Shop's Closed.png"),
    displayOrder: 1,
  },
];

const CHRISTMAS_BGM_ITEM_ID = 'bgm-cristmas-01';
const CHRISTMAS_BGM_TITLE = '크리스마스가 왔오이';
const CHRISTMAS_BGM_AUDIO = withAssetVersion('./assets/mp3/크리스마스가왔오이.mp3');
const CHRISTMAS_BGM_PREVIEW = [
  {
    code: 'bgm-cristmas-01-lp',
    label: `${CHRISTMAS_BGM_TITLE} LP`,
    imagePath: withAssetVersion('./images/BGM/크리스마스가왔오이.png'),
    displayOrder: 1,
  },
];

const STAY_A_LITTLE_BGM_ITEM_ID = 'bgm-eggplant-02';
const STAY_A_LITTLE_BGM_TITLE = 'Stay a Little';
const STAY_A_LITTLE_BGM_AUDIO = withAssetVersion('./assets/mp3/Stay a Little.mp3');
const STAY_A_LITTLE_BGM_PREVIEW = [
  {
    code: 'bgm-eggplant-02-lp',
    label: `${STAY_A_LITTLE_BGM_TITLE} LP`,
    imagePath: withAssetVersion('./images/BGM/Stay a Little.png'),
    displayOrder: 1,
  },
];

const SLOW_BREW_BGM_ITEM_ID = 'bgm-avocado-02';
const SLOW_BREW_BGM_TITLE = 'Slow Brew';
const SLOW_BREW_BGM_AUDIO = withAssetVersion('./assets/mp3/Slow Brew.mp3');
const SLOW_BREW_BGM_PREVIEW = [
  {
    code: 'bgm-avocado-02-lp',
    label: `${SLOW_BREW_BGM_TITLE} LP`,
    imagePath: withAssetVersion('./images/BGM/Slow Brew.png'),
    displayOrder: 1,
  },
];

export const BGM_CATALOG = [
  {
    id: 'mallin-oi-welcome',
    storeItemId: null,
    title: '말린오이닷컴 환영 BGM',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/mallin_oi_welcome.mp3'),
    coverPath: withAssetVersion('./images/BGM/welcome.png'),
    isDefault: true,
    displayOrder: 1,
  },
  {
    id: 'mallin-oi-lofi-cucumber',
    storeItemId: 'bgm-cucumber-01',
    title: 'lofi 말린오이 BGM',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/mallin-oi_lofi-cucumber.mp3'),
    coverPath: withAssetVersion('./images/BGM/lofi-cucumber.png'),
    isDefault: false,
    displayOrder: 2,
  },
  {
    id: 'mallin-oi-tetocarrot',
    storeItemId: 'bgm-tetocarrot-01',
    title: '테토당근 BGM',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/mallin_oi_tetocarrot.mp3'),
    coverPath: withAssetVersion('./images/BGM/tetocarrot.png'),
    isDefault: false,
    displayOrder: 3,
  },
  {
    id: 'mallin-oi-grilledegg',
    storeItemId: 'bgm-grilledegg-01',
    title: '구운계란의 PT수업 BGM',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/mallin_oi_grilledegg-PT.mp3'),
    coverPath: withAssetVersion('./images/BGM/macho-grilled-egg.png'),
    isDefault: false,
    displayOrder: 4,
  },
  {
    id: 'mallin-oi-eggpotato-karaoke',
    storeItemId: 'bgm-eggpotato-01',
    title: '알감자교수님의 찐 락발라드 BGM',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/mallin-oi_potato-karaoke.mp3'),
    coverPath: withAssetVersion('./images/BGM/potato-karaoke.png'),
    isDefault: false,
    displayOrder: 5,
  },
  {
    id: 'mallin-oi-cucumbergirl-debuet',
    storeItemId: 'bgm-cucumbergirl-01',
    title: '오이소녀의 데뷔 BGM',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion(
      './assets/mp3/mallin-oi_cucumbergirl-debuet.mp3',
    ),
    coverPath: withAssetVersion('./images/BGM/cucumbergirl-debuet.png'),
    isDefault: false,
    displayOrder: 6,
  },
  {
    id: 'mallin-oi-avocado-sunset',
    storeItemId: 'bgm-fat-avocado-01',
    title: '아보카도의 산책 BGM',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/mallin-oi_avocado-sunset.mp3'),
    coverPath: withAssetVersion('./images/BGM/avocado-sunset.png'),
    isDefault: false,
    displayOrder: 7,
  },
  {
    id: 'mallin-oi-reggae',
    storeItemId: 'bgm-reggae-01',
    title: '레게 말린오이 BGM',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/mallin-oi_reggae.mp3'),
    coverPath: withAssetVersion('./images/BGM/reggae-cucumber.png'),
    isDefault: false,
    displayOrder: 8,
  },
  {
    id: 'mallin-oi-cherry-smile',
    storeItemId: 'bgm-tomato-01',
    title: 'Cherry Smile',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/Cherry-Smile.mp3'),
    coverPath: withAssetVersion('./images/BGM/Cherry-Smile_LP.png'),
    isDefault: false,
    displayOrder: 9,
  },
  {
    id: 'mallin-oi-youre-fake',
    storeItemId: 'bgm-brocolli-01',
    title: 'you’re fake',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/you’re-fake.mp3'),
    coverPath: withAssetVersion('./images/BGM/you’re-fake_LP.png'),
    isDefault: false,
    displayOrder: 10,
  },
  {
    id: 'mallin-oi-night-melody',
    storeItemId: 'bgm-cucumberboy-01',
    title: '늦은 밤 멜로디',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/Night-melody.mp3'),
    coverPath: withAssetVersion('./images/BGM/Night-melody_LP.png'),
    isDefault: false,
    displayOrder: 11,
  },
  {
    id: 'mallin-oi-burning-soul',
    storeItemId: 'bgm-tetocarrto-02',
    title: 'Burning Soul',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/Burning-Soul.mp3'),
    coverPath: withAssetVersion('./images/BGM/Burning-Soul_LP.png'),
    isDefault: false,
    displayOrder: 12,
  },
  {
    id: 'mallin-oi-empty-road',
    storeItemId: 'bgm-potato-02',
    title: '텅 빈 거리',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/Empty-road.mp3'),
    coverPath: withAssetVersion('./images/BGM/Empty-road_LP.png'),
    isDefault: false,
    displayOrder: 13,
  },
  {
    id: 'mallin-oi-cucumbergirl-run',
    storeItemId: 'bgm-cucumbergirl-02',
    title: 'まだいけるよ',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/Run.mp3'),
    coverPath: withAssetVersion('./images/BGM/Run_LP.png'),
    isDefault: false,
    displayOrder: 14,
  },
  {
    id: 'mallin-oi-grilledegg-muscle-night',
    storeItemId: 'bgm-grilledegg-02',
    title: 'MUSCLE NIGHT',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/MUSCLE-NIGHT.mp3'),
    coverPath: withAssetVersion('./images/BGM/MUSCLE-NIGHT_LP.png'),
    isDefault: false,
    displayOrder: 15,
  },
  {
    id: 'mallin-oi-pixel-heart',
    storeItemId: 'bgm-cucumbergirl-03',
    title: 'PIXEL HEART',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/Pixel-Heart.mp3'),
    coverPath: withAssetVersion('./images/BGM/Pixel-Heart_LP.png'),
    isDefault: false,
    displayOrder: 16,
  },
  {
    id: 'mallin-oi-boygroup-01',
    storeItemId: 'bgm-boygroup-01',
    title: '네가 머문 자리',
    artist: '말린오이닷컴',
    audioPath: withAssetVersion('./assets/mp3/네가머문자리.mp3'),
    coverPath: withAssetVersion('./images/BGM/네가머문자리.png'),
    isDefault: false,
    displayOrder: 17,
  },
  {
    id: 'mallin-oi-cucumbergirl-grilledegg-01',
    storeItemId: MUSCLE_FESTIVAL_BGM_ITEM_ID,
    title: MUSCLE_FESTIVAL_BGM_TITLE,
    artist: '말린오이닷컴',
    audioPath: MUSCLE_FESTIVAL_BGM_AUDIO,
    coverPath: MUSCLE_FESTIVAL_BGM_PREVIEW[0].imagePath,
    isDefault: false,
    displayOrder: 18,
  },
  {
    id: 'mallin-oi-paprikegirl-01',
    storeItemId: SHOP_CLOSED_BGM_ITEM_ID,
    title: SHOP_CLOSED_BGM_TITLE,
    artist: '말린오이닷컴',
    audioPath: SHOP_CLOSED_BGM_AUDIO,
    coverPath: SHOP_CLOSED_BGM_PREVIEW[0].imagePath,
    isDefault: false,
    displayOrder: 20,
  },
  {
    id: 'mallin-oi-cristmas-01',
    storeItemId: CHRISTMAS_BGM_ITEM_ID,
    title: CHRISTMAS_BGM_TITLE,
    artist: '말린오이닷컴',
    audioPath: CHRISTMAS_BGM_AUDIO,
    coverPath: CHRISTMAS_BGM_PREVIEW[0].imagePath,
    isDefault: false,
    displayOrder: 21,
  },
  {
    id: 'mallin-oi-eggplant-02',
    storeItemId: STAY_A_LITTLE_BGM_ITEM_ID,
    title: STAY_A_LITTLE_BGM_TITLE,
    artist: '말린오이닷컴',
    audioPath: STAY_A_LITTLE_BGM_AUDIO,
    coverPath: STAY_A_LITTLE_BGM_PREVIEW[0].imagePath,
    isDefault: false,
    displayOrder: 22,
  },
  {
    id: 'mallin-oi-avocado-02',
    storeItemId: SLOW_BREW_BGM_ITEM_ID,
    title: SLOW_BREW_BGM_TITLE,
    artist: '말린오이닷컴',
    audioPath: SLOW_BREW_BGM_AUDIO,
    coverPath: SLOW_BREW_BGM_PREVIEW[0].imagePath,
    isDefault: false,
    displayOrder: 23,
  },
];

export const BASIC_EMOTICON_PACK = Array.from({ length: 7 }, (_, index) => {
  const order = index + 1;

  return {
    code: `free-${order}`,
    label: `기본 이모티콘 ${order}`,
    imagePath: withAssetVersion(`./images/emoticons/free-${order}.png`),
    displayOrder: order,
  };
});

export const CHEER_EMOTICON_PACK = Array.from({ length: 5 }, (_, index) => {
  const order = index + 1;

  return {
    code: `cheer-${order}`,
    label: `응원 이모티콘 ${order}`,
    imagePath: withAssetVersion(`./images/emoticons/cheer-${order}.png`),
    displayOrder: order,
  };
});

export const POLICE_EMOTICON_PACK = Array.from({ length: 8 }, (_, index) => {
  const order = index + 1;

  return {
    code: `police-${order}`,
    label: `경찰 이모티콘 ${order}`,
    imagePath: withAssetVersion(`./images/emoticons/police-${order}.png`),
    displayOrder: 200 + order,
  };
});

export const THANKS_EMOTICON_PACK = Array.from({ length: 5 }, (_, index) => {
  const order = index + 1;

  return {
    code: `thanks-${order}`,
    label: `감사 이모티콘 ${order}`,
    imagePath: withAssetVersion(`./images/emoticons/thanks-${order}.png`),
    displayOrder: 300 + order,
  };
});

export const SORRY_EMOTICON_PACK = Array.from({ length: 6 }, (_, index) => {
  const order = index + 1;

  return {
    code: `sorry-${order}`,
    label: `사과 이모티콘 ${order}`,
    imagePath: withAssetVersion(`./images/emoticons/sorry-${order}.png`),
    displayOrder: 400 + order,
  };
});

export const CARROT_EMOTICON_PACK = Array.from({ length: 13 }, (_, index) => {
  const order = index + 1;

  return {
    code: `carrot-${order}`,
    label: `당근 이모티콘 ${order}`,
    imagePath: withAssetVersion(`./images/emoticons/carrot-${order}.png`),
    displayOrder: 500 + order,
  };
});

export const HEART_EMOTICON_PACK = Array.from({ length: 11 }, (_, index) => {
  const order = index + 1;

  return {
    code: `heart-${order}`,
    label: `애정오이 이모티콘 ${order}`,
    imagePath: withAssetVersion(`./images/emoticons/heart-${order}.png`),
    displayOrder: 600 + order,
  };
});

export const SAD_EMOTICON_PACK = Array.from({ length: 7 }, (_, index) => {
  const order = index + 1;

  return {
    code: `sad-${order}`,
    label: `슬픈오이 이모티콘 ${order}`,
    imagePath: withAssetVersion(`./images/emoticons/sad-${order}.png`),
    displayOrder: 700 + order,
  };
});

export const EAT_EMOTICON_PACK = Array.from({ length: 10 }, (_, index) => {
  const order = index + 1;

  return {
    code: `eat-${order}`,
    label: `먹방오이 이모티콘 ${order}`,
    imagePath: withAssetVersion(`./images/emoticons/eat-${order}.png`),
    displayOrder: 800 + order,
  };
});

export const MOVED_EMOTICON_PACK = Array.from({ length: 11 }, (_, index) => {
  const order = index + 1;
  const paddedOrder = String(order).padStart(2, '0');

  return {
    code: `moved-${paddedOrder}`,
    label: `감동/감격오이 이모티콘 ${order}`,
    imagePath: withAssetVersion(`./images/emoticons/moved-${paddedOrder}.png`),
    displayOrder: 900 + order,
  };
});

export const CUCUMBER_GIRL_EMOTICON_PACK = Array.from(
  { length: 10 },
  (_, index) => {
    const order = index + 1;

    return {
      code: `cucumbergirl-${order}`,
      label: `오이소녀 이모티콘 ${order}`,
      imagePath: withAssetVersion(
        `./images/emoticons/emo_cucumbergirl_${order}.png`,
      ),
      displayOrder: 1000 + order,
    };
  },
);

export const CUCUMBER_BOY_EMOTICON_PACK = Array.from(
  { length: 10 },
  (_, index) => {
    const order = index + 1;
    const paddedOrder = String(order).padStart(2, '0');

    return {
      code: `cucumberboy-${order}`,
      label: `오이소년 이모티콘 ${order}`,
      imagePath: withAssetVersion(
        `./images/emoticons/emo-cucumberboy-${paddedOrder}.png`,
      ),
      displayOrder: 1100 + order,
    };
  },
);

export const BROCCOLI_GIRL_EMOTICON_PACK = Array.from(
  { length: 10 },
  (_, index) => {
    const order = index + 1;
    const paddedOrder = String(order).padStart(2, '0');

    return {
      code: `broccoli-girl-${order}`,
      label: `브로콜리 알바생 이모티콘 ${order}`,
      imagePath: withAssetVersion(
        `./images/emoticons/${paddedOrder}-broccoli-girl.png`,
      ),
      displayOrder: 1200 + order,
    };
  },
);

export const SPORTS_DAY_EMOTICON_PACK = [
  ['soccer-cucumber', '축구'],
  ['strength-grilled-egg', '헬스'],
  ['running-teto-carrot', '러닝'],
  ['jump-rope-cucumber-girl', '줄넘기'],
  ['basketball-cucumber-boy', '농구'],
  ['badminton-paprika-girl', '배드민턴'],
  ['yoga-broccoli', '요가'],
  ['skateboarding-eggplant', '스케이트보드'],
  ['swimming-avocado', '수영'],
  ['cycling-tomato', '자전거'],
].map(([fileName, label], index) => {
  const order = index + 1;
  const paddedOrder = String(order).padStart(2, '0');

  return {
    code: `sportsday-${paddedOrder}`,
    label,
    imagePath: withAssetVersion(
      `./images/emoticons/sports-pack/sports-${paddedOrder}-${fileName}.png`,
    ),
    displayOrder: 1300 + order,
  };
});

export const CHRISTMAS_EMOTICON_PACK = [
  ['cucumber', '기본오이 · 선물 도착!'],
  ['cucumber-girl', '오이소녀 · 하트 뿅'],
  ['teto-carrot', '테토당근 · 록 캐럴'],
  ['avocado', '아보카도 · 따뜻한 한 잔'],
  ['grilled-egg', '구운계란 · 힘내!'],
  ['cucumber-boy', '오이소년 · 캐럴 한 소절'],
  ['egg-potato', '알감자 · 참 잘했어요'],
  ['tomato', '방울토마토리토 · 둠칫둠칫'],
  ['broccoli', '브로콜리 알바생 · 야간 근무 중'],
  ['paprika-girl', '파프리카걸 · 응원할게!'],
  ['eggplant', '가지소년 · 이불 밖은 추워'],
].map(([fileName, label], index) => {
  const order = index + 1;
  const paddedOrder = String(order).padStart(2, '0');

  return {
    code: `christmas-${paddedOrder}`,
    label,
    imagePath: withAssetVersion(
      `./images/emoticons/christmas-pack/christmas-${paddedOrder}-${fileName}.png`,
    ),
    displayOrder: 1400 + order,
  };
});

export const TETO_CARROT_CHARACTER_PREVIEW = [
  {
    code: 'char-teto-carrot-basic',
    label: '테토당근 캐릭터',
    imagePath: withAssetVersion('./images/characters/teto-carrot.png'),
    displayOrder: 1,
  },
];

export const CUCUMBER_GIRL_CHARACTER_PREVIEW = [
  {
    code: 'char-cucumber-girl',
    label: '오이소녀 캐릭터',
    imagePath: withAssetVersion('./images/characters/cucumbergirl.png'),
    displayOrder: 1,
  },
];

export const CUCUMBER_GIRL_POLICE_SKIN_PREVIEW = [
  {
    code: 'char-cucumber-girl-police',
    label: '오이소녀 경찰스킨',
    imagePath: withAssetVersion('./images/skins/cucumbergirl-police.png'),
    displayOrder: 1,
  },
];

export const CUCUMBER_BOY_POLICE_SKIN_PREVIEW = [
  {
    code: 'char-cucumber-boy-police',
    label: '기동대 의무복무 오이소년',
    imagePath: withAssetVersion('./images/skins/cucumberboy_police.png'),
    displayOrder: 1,
  },
];

export const GRILLED_EGG_TRAINER_SKIN_PREVIEW = [
  {
    code: 'char-grilled-egg-trainer',
    label: '구운계란 트레이너 스킨',
    imagePath: withAssetVersion('./images/skins/grilledegg-PT.png'),
    displayOrder: 1,
  },
];

export const CUCUMBER_SOLDIER_SKIN_PREVIEW = [
  {
    code: 'char-cucumber-soldier',
    label: '군인오이 스킨',
    imagePath: withAssetVersion('./images/skins/cucumber-soldier.png'),
    displayOrder: 1,
  },
];

export const SOCCEROI_CUCUMBER_SKIN_PREVIEW = [
  {
    code: 'char-cucumber-socceroi',
    label: '카를레스 푸오이욜',
    imagePath: withAssetVersion('./images/skins/socceroi.png'),
    displayOrder: 1,
  },
];

export const SUMMER_CUCUMBER_BOY_SKIN_PREVIEW = [
  {
    code: 'char-cucumber-boy-summer',
    label: '여름 기동보이 오이소년',
    imagePath: withAssetVersion('./images/skins/summerboy.png'),
    displayOrder: 1,
  },
];

export const POLICE_STATION_CUCUMBER_BOY_SKIN_PREVIEW = [
  {
    code: 'char-cucumber-boy-police-station',
    label: '지구대 오이소년',
    imagePath: withAssetVersion('./images/skins/policeboy.png'),
    displayOrder: 1,
  },
];

export const AVOCADO_CAFE_SKIN_PREVIEW = [
  {
    code: 'char-fat-avocado-cafe',
    label: '아보카도 카페사장 스킨',
    imagePath: withAssetVersion('./images/skins/avocado-cafe.png'),
    displayOrder: 1,
  },
];

export const TETOCARROT_ROCK_SKIN_PREVIEW = [
  {
    code: 'char-teto-carrot-rock',
    label: '테토당근 락밴드 스킨',
    imagePath: withAssetVersion('./images/skins/tetocarrot-rock.png'),
    displayOrder: 1,
  },
];

export const EGGPOTATO_HOT_SKIN_PREVIEW = [
  {
    code: 'char-egg-potato-hot',
    label: '찐감자 스킨',
    imagePath: withAssetVersion('./images/skins/potato-hot.png'),
    displayOrder: 1,
  },
];

export const EGGPOTATO_POLICE_SKIN_PREVIEW = [
  {
    code: 'char-egg-potato-police',
    label: '경찰학교 알감자교수님 스킨',
    imagePath: withAssetVersion('./images/skins/eggpotato-police.png'),
    displayOrder: 1,
  },
];

export const TOMATO_GANG_SKIN_PREVIEW = [
  {
    code: 'char-tomato-gang',
    label: '방울토마(피아)토리토',
    imagePath: withAssetVersion('./images/skins/tomato-gang.png'),
    displayOrder: 1,
  },
];

export const TOMATO_MEXICO_SKIN_PREVIEW = [
  {
    code: 'char-tomato-mexico',
    label: '멕시코 방울토마토리토',
    imagePath: withAssetVersion('./images/skins/tomato_mexico.png'),
    displayOrder: 1,
  },
];

export const CUCUMBER_HEART_CHARACTER_EFFECT_PREVIEW = [
  {
    code: 'cha-effect-cucumber-heart',
    label: '말린오이테마 하트 캐릭터 효과',
    imagePath: withAssetVersion(
      './images/character-effects/cucumber-heart.png',
    ),
    placement: 'overhead',
    displayOrder: 1,
  },
];

export const FIRE_CHARACTER_EFFECT_PREVIEW = [
  {
    code: 'cha-effect-fire-01',
    label: '불꽃 효과 애니메이션 미리보기',
    imagePath: withAssetVersion(
      './images/character-effects/fire-effect-01.png',
    ),
    placement: 'front',
    displayOrder: 1,
  },
];

export const SPIDER_WEB_CHARACTER_EFFECT_PREVIEW = [
  {
    code: 'cha-effect-spider-web-01',
    label: '거미줄 효과 애니메이션 미리보기',
    imagePath: withAssetVersion(
      './images/character-effects/spider-web-effect-01.png',
    ),
    placement: 'front',
    displayOrder: 1,
  },
];

export const AUTUMN_LEAVES_CHARACTER_EFFECT_PREVIEW = [
  {
    code: 'cha-fall-01-preview',
    label: '늦가을 산책 낙엽 애니메이션 미리보기',
    imagePath: withAssetVersion('./images/character-effects/autumn-leaves-effect-01.svg'),
    placement: 'front',
    displayOrder: 1,
  },
];

const BANKNOTE_TOSS_EFFECT_IMAGE = withAssetVersion(
  './images/character-effects/banknote-toss-effect-01.svg',
);

const BANKNOTE_TOSS_CHARACTER_EFFECT_PREVIEW = [
  {
    code: 'cha-cash-01-preview',
    label: '지폐 흩뿌리기 애니메이션 미리보기',
    imagePath: BANKNOTE_TOSS_EFFECT_IMAGE,
    placement: 'front',
    displayOrder: 1,
  },
];

export const CHARACTER_EFFECT_CATALOG = [
  {
    itemId: 'cha-effects-cucumberheart-01',
    name: '말린오이테마 하트 캐릭터 효과',
    imagePath: withAssetVersion(
      './images/character-effects/cucumber-heart.png',
    ),
    placement: 'overhead',
    className: 'character-effect-img--heart',
    layout: {
      x: '0px',
      y: '4%',
      width: '46%',
      zIndex: '20',
      origin: '50% 100%',
      rotation: '0deg',
      aspectRatio: '2 / 3',
    },
    contexts: {
      profile: {
        x: '0%',
        y: '-4%',
      },
      inventory: {
        x: '0%',
        y: '-3%',
      },
      post: {
        x: '-6%',
        y: '2%',
      },
      comment: {
        x: '-8%',
        y: '0%',
      },
    },
    motion: {
      animation: 'float',
      fromY: '4px',
      toY: '-4px',
      fromScale: '0.96',
      toScale: '1',
      fromOpacity: '0.25',
      toOpacity: '1',
      duration: '2.4s',
      easing: 'ease-in-out',
    },
    displayOrder: 1,
  },
  {
    itemId: 'cha-effects-fire-01',
    name: '불꽃 효과',
    imagePath: withAssetVersion(
      './images/character-effects/fire-effect-01.png',
    ),
    placement: 'front',
    className: 'character-effect-sprite--fire',
    layout: {
      x: '0px',
      y: '0px',
      width: '100%',
      zIndex: '30',
      origin: '50% 50%',
      rotation: '0deg',
      aspectRatio: '1 / 1',
    },
    contexts: {
      profile: {
        width: '135%',
        groundOffset: '6%',
      },
      inventory: {
        width: '135%',
        groundOffset: '6%',
      },
      post: {
        width: '135%',
        groundOffset: '6%',
      },
      comment: {
        width: '135%',
        groundOffset: '6%',
      },
    },
    motion: {
      animation: 'none',
    },
    sprite: {
      columnCount: 6,
      rowCount: 4,
      frameWidth: 256,
      frameHeight: 256,
      frameCount: 22,
      frameDurationMs: 90,
      loop: true,
      frameBottomOffsets: [
        1, 2, 2, 1, 1, 20, 1, 2, 6, 1, 0, 1, 0, 2, 4, 1, 1, 9, 1, 2,
        4, 1,
      ],
    },
    displayOrder: 2,
  },
  {
    itemId: 'cha-effects-web-01',
    name: '거미줄 효과',
    imagePath: withAssetVersion(
      './images/character-effects/spider-web-effect-01.png',
    ),
    renderMode: 'spider-web-svg',
    placement: 'front',
    className: 'character-effect-vector--spider-web',
    layout: {
      x: '0px',
      y: '0px',
      width: '128%',
      zIndex: '35',
      origin: '50% 50%',
      rotation: '0deg',
      aspectRatio: '1 / 1',
    },
    contexts: {
      profile: {
        width: '150%',
        groundOffset: '-8%',
      },
      inventory: {
        width: '150%',
        groundOffset: '-8%',
      },
      post: {
        width: '150%',
        groundOffset: '-8%',
      },
      comment: {
        width: '150%',
        groundOffset: '-8%',
      },
      store: {
        width: '140%',
      },
      thumbnail: {
        width: '118%',
      },
    },
    motion: {
      animation: 'none',
    },
    displayOrder: 3,
  },
  {
    itemId: 'cha-fall-01',
    name: '늦가을 산책',
    imagePath: withAssetVersion('./images/character-effects/autumn-leaves-effect-01.svg'),
    placement: 'front',
    layout: {
      x: '0px',
      y: '0px',
      width: '165%',
      zIndex: '30',
      origin: '50% 100%',
      rotation: '0deg',
      aspectRatio: '1 / 1',
    },
    contexts: {
      profile: { groundOffset: '4%' },
      inventory: { groundOffset: '4%' },
      post: { groundOffset: '4%' },
      comment: { groundOffset: '4%' },
      store: { width: '150%' },
      thumbnail: { width: '150%' },
    },
    motion: { animation: 'none' },
    displayOrder: 4,
  },
  {
    itemId: 'cha-cash-01',
    name: '지폐 흩뿌리기',
    imagePath: BANKNOTE_TOSS_EFFECT_IMAGE,
    placement: 'front',
    layout: {
      x: '0px',
      y: '0px',
      width: '165%',
      zIndex: '30',
      origin: '50% 100%',
      rotation: '0deg',
      aspectRatio: '1 / 1',
    },
    contexts: {
      profile: { groundOffset: '4%' },
      inventory: { groundOffset: '4%' },
      post: { groundOffset: '4%' },
      comment: { groundOffset: '4%' },
      store: { width: '150%' },
      thumbnail: { width: '150%' },
    },
    motion: { animation: 'none' },
    displayOrder: 5,
  },
];

export function getCharacterEffectByItemId(itemId = '') {
  const safeItemId = String(itemId || '').trim();

  return (
    CHARACTER_EFFECT_CATALOG.find((item) => item.itemId === safeItemId) || null
  );
}

const CHARACTER_EFFECT_PLACEMENTS = new Set([
  'overhead',
  'behind',
  'side-left',
  'side-right',
  'aura-back',
  'front',
  'front-small',
]);

const CHARACTER_EFFECT_ANIMATIONS = new Set(['none', 'float']);

const CHARACTER_EFFECT_LAYOUT_CSS_VARS = {
  x: '--character-effect-default-x',
  y: '--character-effect-default-y',
  width: '--character-effect-default-width',
  groundOffset: '--character-effect-ground-offset',
  zIndex: '--character-effect-default-z',
  origin: '--character-effect-default-origin',
  rotation: '--character-effect-default-rotation',
  aspectRatio: '--character-effect-default-aspect-ratio',
};

const CHARACTER_EFFECT_MOTION_CSS_VARS = {
  fromY: '--character-effect-motion-from-y',
  toY: '--character-effect-motion-to-y',
  fromScale: '--character-effect-motion-from-scale',
  toScale: '--character-effect-motion-to-scale',
  fromOpacity: '--character-effect-motion-from-opacity',
  toOpacity: '--character-effect-motion-to-opacity',
  duration: '--character-effect-motion-duration',
  easing: '--character-effect-motion-easing',
};

function getCharacterEffectContext(contextOrOptions = 'default') {
  const context =
    typeof contextOrOptions === 'object'
      ? contextOrOptions?.context
      : contextOrOptions;

  return String(context || 'default').trim().toLowerCase() || 'default';
}

function mapCharacterEffectCssVars(values = {}, mapping = {}) {
  return Object.entries(mapping).reduce((cssVars, [key, cssVarName]) => {
    const value = String(values?.[key] ?? '').trim();
    if (value) cssVars[cssVarName] = value;
    return cssVars;
  }, {});
}

export function getCharacterEffectRenderMeta(
  itemId = '',
  contextOrOptions = 'default',
) {
  const effect = getCharacterEffectByItemId(itemId);
  if (!effect?.imagePath) return null;

  const placement = CHARACTER_EFFECT_PLACEMENTS.has(effect.placement)
    ? effect.placement
    : 'overhead';
  const context = getCharacterEffectContext(contextOrOptions);
  const contextLayout =
    effect.contexts && typeof effect.contexts === 'object'
      ? effect.contexts[context]
      : null;
  const layout = {
    ...(effect.layout && typeof effect.layout === 'object'
      ? effect.layout
      : {}),
    ...(contextLayout && typeof contextLayout === 'object'
      ? contextLayout
      : {}),
  };
  const motion =
    effect.motion && typeof effect.motion === 'object' ? effect.motion : {};
  const animation = CHARACTER_EFFECT_ANIMATIONS.has(motion.animation)
    ? motion.animation
    : 'none';
  const cssVars = {
    ...(effect.cssVars && typeof effect.cssVars === 'object'
      ? effect.cssVars
      : {}),
    ...mapCharacterEffectCssVars(
      layout,
      CHARACTER_EFFECT_LAYOUT_CSS_VARS,
    ),
    ...mapCharacterEffectCssVars(
      motion,
      CHARACTER_EFFECT_MOTION_CSS_VARS,
    ),
  };

  return {
    ...effect,
    placement,
    context,
    animation,
    className: String(effect.className || '').trim(),
    cssVars,
  };
}

export const FAT_AVOCADO_CHARACTER_PREVIEW = [
  {
    code: 'char-fat-avocado-basic',
    label: '아보카도 캐릭터',
    imagePath: withAssetVersion('./images/characters/fat-avocado.png'),
    displayOrder: 1,
  },
];

export const GRILLED_EGG_CHARACTER_PREVIEW = [
  {
    code: 'char-grilled-egg-basic',
    label: '구운계란 캐릭터',
    imagePath: withAssetVersion('./images/characters/grilled-egg.png'),
    displayOrder: 1,
  },
];

export const CUCUMBER_BOY_CHARACTER_PREVIEW = [
  {
    code: 'char-cucumber-boy-basic',
    label: '오이소년 캐릭터',
    imagePath: withAssetVersion('./images/characters/cucumberboy.png'),
    displayOrder: 1,
  },
];

export const EGG_POTATO_CHARACTER_PREVIEW = [
  {
    code: 'char-egg-potato-basic',
    label: '알감자 캐릭터',
    imagePath: withAssetVersion('./images/characters/eggpotato.png'),
    displayOrder: 1,
  },
];

const mallodotGymDesktop = withAssetVersion('./images/profile-background/mallodot-gym.png');
const mallodotGymMobile = withAssetVersion('./images/profile-background/mallodot-gym-mobile.png');
const mallodotGymDescription = '채소 친구들이 운동하는 말오닷 헬스장이야.';
const hambucksdayId = 'BG-09';
const hambucksdayName = '말린져스 햄벅스데이';
const hambucksdayDescription = '정크푸드와 맞서는 말린오이친구들이야.';
const hambucksdayDesktop = withAssetVersion('./images/profile-background/hambucksday-pc.webp');
const hambucksdayMobile = withAssetVersion('./images/profile-background/hambucksday-mobile.webp');
const hambucksdayThumbnail = withAssetVersion('./images/store-thumbs/BG-09.webp');

export const PROFILE_BACKGROUND_CATALOG = [
  {
    itemId: 'BG-01',
    profileBioTone: 'default',
    name: '중앙경찰학교 카툰배경',
    pcImagePath: withAssetVersion('./images/profile-background/CPA.png'),
    mobileImagePath: withAssetVersion(
      './images/profile-background/CPA-mobile.png',
    ),
    thumbImagePath: withAssetVersion('./images/profile-background/CPA.png'),
    displayOrder: 1,
  },
  {
    itemId: 'BG-02',
    profileBioTone: 'light',
    name: '야간 순찰 배경',
    pcImagePath: withAssetVersion('./images/profile-background/nightwork.png'),
    mobileImagePath: withAssetVersion(
      './images/profile-background/nightwork-mobile.png',
    ),
    thumbImagePath: withAssetVersion(
      './images/profile-background/nightwork.png',
    ),
    displayOrder: 2,
  },
  {
    itemId: 'BG-03',
    profileBioTone: 'default',
    name: '냉장고 프로필배경',
    pcImagePath: withAssetVersion(
      './images/profile-background/refrigerator.png',
    ),
    mobileImagePath: withAssetVersion(
      './images/profile-background/refrigerator-mobile.png',
    ),
    thumbImagePath: withAssetVersion(
      './images/profile-background/refrigerator.png',
    ),
    displayOrder: 3,
  },
  {
    itemId: 'BG-04',
    profileBioTone: 'light',
    name: '기동인의 행정당직 프로필배경',
    pcImagePath: withAssetVersion(
      './images/profile-background/changsin.png',
    ),
    mobileImagePath: withAssetVersion(
      './images/profile-background/changsin-mobile.png',
    ),
    thumbImagePath: withAssetVersion(
      './images/profile-background/changsin.png',
    ),
    displayOrder: 4,
  },
  {
    itemId: 'BG-05',
    profileBioTone: 'default',
    name: '오이소녀의 스테이지',
    pcImagePath: withAssetVersion(
      './images/profile-background/idolstage.webp',
    ),
    mobileImagePath: withAssetVersion(
      './images/profile-background/idolstage-mobile.webp',
    ),
    thumbImagePath: withAssetVersion(
      './images/profile-background/idolstage.webp',
    ),
    displayOrder: 5,
  },
  {
    itemId: 'BG-06',
    profileBioTone: 'default',
    name: 'DGB PARK',
    pcImagePath: withAssetVersion('./images/profile-background/DAEGU.png'),
    mobileImagePath: withAssetVersion(
      './images/profile-background/DAEGU-mobile.png',
    ),
    thumbImagePath: withAssetVersion('./images/profile-background/DAEGU.png'),
    displayOrder: 6,
  },
  {
    itemId: 'BG-07',
    profileBioTone: 'light',
    name: '방울토마토리토 아지트',
    pcImagePath: withAssetVersion('./images/profile-background/mafia.png'),
    mobileImagePath: withAssetVersion(
      './images/profile-background/mafia-mobile.png',
    ),
    thumbImagePath: withAssetVersion('./images/profile-background/mafia.png'),
    displayOrder: 7,
  },
  {
    itemId: 'BG-08',
    profileBioTone: 'light',
    name: '말오닷 헬스장',
    pcImagePath: mallodotGymDesktop,
    mobileImagePath: mallodotGymMobile,
    thumbImagePath: mallodotGymDesktop,
    displayOrder: 8,
  },
  {
    itemId: hambucksdayId,
    profileBioTone: 'light',
    name: hambucksdayName,
    pcImagePath: hambucksdayDesktop,
    mobileImagePath: hambucksdayMobile,
    thumbImagePath: hambucksdayThumbnail,
    displayOrder: 9,
  },
];

export function getProfileBackgroundByItemId(itemId = '') {
  const safeItemId = String(itemId || '').trim();

  return (
    PROFILE_BACKGROUND_CATALOG.find(
      (item) => String(item?.itemId || '').trim() === safeItemId,
    ) || null
  );
}

export const PROFILE_FRAME_RAINBOW_PREVIEW = [
  {
    code: 'BF-01-pc',
    label: 'PC 버전 미리보기',
    imagePath: withAssetVersion('./images/profile-frame/rainbow.png'),
    displayOrder: 1,
  },
  {
    code: 'BF-01-mobile',
    label: '모바일 버전 미리보기',
    imagePath: withAssetVersion('./images/profile-frame/rainbow-mobile.png'),
    displayOrder: 2,
  },
];

const shinyFrameDesktop = withAssetVersion('./images/profile-frame/mallin-shiny.png?design=jelly1');
const shinyFrameMobile = withAssetVersion('./images/profile-frame/mallin-shiny-mobile.png?design=jelly1');

export const PROFILE_FRAME_MALLIN_SHINY_PREVIEW = [
  {
    code: 'BF-02-pc',
    label: 'PC 버전 미리보기',
    imagePath: shinyFrameDesktop,
    displayOrder: 1,
  },
  {
    code: 'BF-02-mobile',
    label: '모바일 버전 미리보기',
    imagePath: shinyFrameMobile,
    displayOrder: 2,
  },
];

export const PROFILE_FRAME_LEAF_PREVIEW = [
  { code: 'BF-03-pc', label: 'PC 버전 미리보기', imagePath: withAssetVersion('./images/profile-frame/leaf-PC.png'), displayOrder: 1 },
  { code: 'BF-03-mobile', label: '모바일 버전 미리보기', imagePath: withAssetVersion('./images/profile-frame/leaf-mobile.png'), displayOrder: 2 },
];

const christmasFrame = {
  itemId: 'BF-04',
  name: '크리스마스가 왔오이',
  pcImagePath: withAssetVersion('./images/profile-frame/christmas/christmas-pc.png'),
  mobileImagePath: withAssetVersion('./images/profile-frame/christmas/christmas-mobile.png'),
  cardImagePath: withAssetVersion('./images/profile-frame/christmas/christmas-card.png'),
  cardInsets: '-9% -7% -6%',
};

export const PROFILE_FRAME_CATALOG = [
  {
    ...christmasFrame,
    thumbImagePath: christmasFrame.pcImagePath,
    displayOrder: -1,
  },
  {
    itemId: 'BF-03',
    name: '귀여운 덩쿨잎',
    pcImagePath: withAssetVersion('./images/profile-frame/leaf-PC.png'),
    mobileImagePath: withAssetVersion('./images/profile-frame/leaf-mobile.png'),
    thumbImagePath: withAssetVersion('./images/profile-frame/leaf-PC.png'),
    displayOrder: 0,
  },
  {
    itemId: 'BF-02',
    name: '말린오이 테마 빛나는 테두리',
    pcImagePath: shinyFrameDesktop,
    mobileImagePath: shinyFrameMobile,
    thumbImagePath: shinyFrameDesktop,
    displayOrder: 1,
  },
  {
    itemId: 'BF-01',
    name: '무지개 프로필 테두리',
    pcImagePath: withAssetVersion('./images/profile-frame/rainbow.png'),
    mobileImagePath: withAssetVersion(
      './images/profile-frame/rainbow-mobile.png',
    ),
    thumbImagePath: withAssetVersion('./images/profile-frame/rainbow.png'),
    displayOrder: 2,
  },
];

export function getProfileFrameByItemId(itemId = '') {
  const safeItemId = String(itemId || '').trim();

  return (
    PROFILE_FRAME_CATALOG.find(
      (item) => String(item?.itemId || '').trim() === safeItemId,
    ) || null
  );
}

const BROCCOLI_CONVENIENCE_SKIN_IMAGE = withAssetVersion('./images/skins/broccoli-convenience-store.png');
const BROCCOLI_CONVENIENCE_SKIN_NAME = '브로콜리 알바생 편의점 스킨';
const BROCCOLI_CONVENIENCE_SKIN_DESCRIPTION = '편의점 조끼를 입고 바코드 스캐너를 든 브로콜리 알바생이야.';

export const STORE_ITEMS = [
  {
    id: 'BF-03',
    name: '귀여운 덩쿨잎',
    category: 'profile',
    itemType: 'profile-frame',
    badge: '프로필테두리',
    icon: '🍃',
    thumbImagePath: withAssetVersion('./images/profile-frame/leaf-PC.png'),
    price: 421,
    state: '판매 중',
    description: '귀여운 디자인의 덩쿨잎 테두리야.',
    detailDescription:
      '구매하면 인벤토리의 프로필테두리 항목에 추가되고, 장착하면 프로필카드 테두리에 표시돼.',
    previewImages: PROFILE_FRAME_LEAF_PREVIEW,
    releaseDate: '2026-11-16',
    isPurchasable: true,
  },
  {
    id: 'bgm-boygroup-01',
    name: '네가 머문 자리',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥒🙋‍♂️🎵',
    thumbImagePath: withAssetVersion('./images/BGM/네가머문자리.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/네가머문자리.mp3'),
    price: 655,
    state: '판매 중',
    description: '말린오이닷컴 대표 보컬들의 듀엣곡이야.',
    detailDescription:
      '메인보컬은 오이소년이야. <br>구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.',
    previewImages: BOYGROUP_BGM_PREVIEW,
    releaseDate: '2026-11-16',
    isPurchasable: true,
  },
  {
    id: 'emo-broccoli-girl-01',
    name: '브로콜리 알바생 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🥦👧🏼',
    thumbImagePath: withAssetVersion('./images/emoticons/01-broccoli-girl.png'),
    price: 443,
    state: '판매 중',
    description: '브로콜리 알바생의 스티커 느낌의 이모티콘 팩이야.',
    detailDescription: '브로콜리 알바생의 스티커 느낌의 이모티콘 팩이야.',
    previewImages: BROCCOLI_GIRL_EMOTICON_PACK,
    releaseDate: '2026-09-06',
    isPurchasable: true,
  },
  {
    id: 'bgm-cucumbergirl-03',
    name: 'PIXEL HEART',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥒👧🏼🎵',
    thumbImagePath: withAssetVersion('./images/BGM/Pixel-Heart_LP.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/Pixel-Heart.mp3'),
    price: 588,
    state: '판매 중',
    description: '오이소녀 컨셉의 귀여운 곡이야.',
    detailDescription:
      '오이소녀 컨셉의 귀여운 곡이야. <br>구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.',
    previewImages: PIXEL_HEART_BGM_PREVIEW,
    releaseDate: '2026-09-06',
    isPurchasable: true,
  },
  {
    id: 'emo-cucumberboy-01',
    name: '오이소년 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🥒👦',
    thumbImagePath: withAssetVersion(
      './images/emoticons/emo-cucumberboy-01.png',
    ),
    price: 391,
    state: '판매 중',
    description: '오이소년의 스티커 느낌의 이모티콘 팩이야.',
    detailDescription: '오이소년의 스티커 느낌의 이모티콘 팩이야.',
    previewImages: CUCUMBER_BOY_EMOTICON_PACK,
    releaseDate: '2026-08-21',
    isPurchasable: true,
  },
  {
    id: 'BF-02',
    name: '말린오이 테마 빛나는 테두리',
    category: 'profile',
    itemType: 'profile-frame',
    badge: '프로필테두리',
    icon: '🥒🌟',
    thumbImagePath: shinyFrameDesktop,
    price: 488,
    state: '판매 중',
    description: '프로필을 꾸밀 수 있는 말린오이 테마의 빛나는 테두리야.',
    detailDescription:
      '구매하면 인벤토리의 프로필테두리 항목에 추가되고, 장착하면 프로필카드 테두리에 표시돼.',
    previewImages: PROFILE_FRAME_MALLIN_SHINY_PREVIEW,
    releaseDate: '2026-07-28',
    isPurchasable: true,
  },
  {
    id: 'character-tomato-01',
    name: '방울토마토리토',
    category: 'character',
    badge: '캐릭터',
    icon: '🍅',
    thumbImagePath: withAssetVersion('./images/characters/tomato.png'),
    price: 543,
    state: '판매 중',
    description: '레게를 좋아하는 멕시코 토마토 아저씨야.',
    detailDescription:
      '이태원에서 케밥 장사를 하고 있어.<br>(구매하면 내 프로필의 캐릭터 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.)',
    previewImages: [
      {
        code: 'character-tomato-01-preview',
        label: '방울토마토리토 미리보기',
        imagePath: withAssetVersion('./images/characters/tomato.png'),
        displayOrder: 1,
      },
    ],
    isPurchasable: true,
  },
  {
    id: 'character-brocolli-01',
    name: '브로콜리 알바생',
    category: 'character',
    badge: '캐릭터',
    icon: '🥦',
    thumbImagePath: withAssetVersion('./images/characters/brocolli.png'),
    price: 682,
    state: '판매 중',
    description: '까칠한 브로콜리 알바생이야.',
    detailDescription:
      '힙합을 준비하는 래퍼 지망생이야. 낮에는 편의점 알바, 밤에는 곡 작업을 하고 있어.<br>(구매하면 내 프로필의 캐릭터 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.)',
    previewImages: [
      {
        code: 'character-brocolli-01-preview',
        label: '브로콜리 알바생 미리보기',
        imagePath: withAssetVersion('./images/characters/brocolli.png'),
        displayOrder: 1,
      },
    ],
    isPurchasable: true,
  },
  {
    id: 'emo_cucumbergirl_01',
    name: '오이소녀 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🥒👧🏼',
    thumbImagePath: withAssetVersion(
      './images/emoticons/emo_cucumbergirl_1.png',
    ),
    price: 380,
    state: '판매 중',
    description: '오이소녀의 스티커 느낌의 이모티콘 팩이야.',
    detailDescription:
      '오이소녀의 스티커 느낌의 이모티콘 팩이야. 구매 후 인벤토리에서 장착하면 게시글/댓글/답글 작성할 때 사용할 수 있어.',
    previewImages: CUCUMBER_GIRL_EMOTICON_PACK,
    isPurchasable: true,
  },
  {
    id: 'skin-cucumberboy-01',
    name: '기동대 의무복무 오이소년',
    category: 'skin',
    badge: '스킨',
    icon: '🥒👮‍♂️',
    thumbImagePath: withAssetVersion(
      './images/skins/cucumberboy_police.png',
    ),
    price: 875,
    state: '판매 중',
    description: '기동대 의무복무에 끌려간 오이소년이야.',
    detailDescription:
      '오이소년은 거점근무를 제일 선호해. <br>(구매하면 내프로필의 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.)',
    previewImages: CUCUMBER_BOY_POLICE_SKIN_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'BF-01',
    name: '무지개 프로필 테두리',
    category: 'profile',
    itemType: 'profile-frame',
    badge: '프로필테두리',
    icon: '🌈',
    thumbImagePath: withAssetVersion('./images/profile-frame/rainbow.png'),
    price: 389,
    state: '판매 중',
    description: '프로필을 꾸밀 수 있는 무지개 테두리야.',
    detailDescription:
      '프로필을 꾸밀 수 있는 무지개 테두리야.<br>구매하면 인벤토리의 프로필테두리 항목에 추가되고, 장착하면 프로필카드 테두리에 표시돼.',
    previewImages: PROFILE_FRAME_RAINBOW_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'bgm-reggae-01',
    name: '레게 말린오이 BGM',
    category: 'bgm',
    badge: 'BGM',
    icon: '🇯🇲🎵',
    thumbImagePath: withAssetVersion('./images/BGM/reggae-cucumber.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/mallin-oi_reggae.mp3'),
    price: 326,
    state: '판매 중',
    description: '주인장은 레게도 좋아해.',
    detailDescription:
      '쌈바레게 BGM이야. <br>(구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: REGGAE_CUCUMBER_BGM_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'emo-moved-01',
    name: '감동/감격오이 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🤩',
    thumbImagePath: withAssetVersion('./images/emoticons/moved-01.png'),
    price: 260,
    state: '판매 중',
    description: '감동/감격 받은 오이 이모티콘팩.',
    detailDescription:
      '감동/감격 받은 오이 이모티콘팩야. 구매 후 인벤토리에서 장착하면 게시글/댓글/답글 작성할 때 사용할 수 있어.',
    previewImages: MOVED_EMOTICON_PACK,
    isPurchasable: true,
  },
  {
    id: 'BG-01',
    name: '중앙경찰학교 카툰배경',
    category: 'profile',
    itemType: 'profile-background',
    badge: '프로필배경',
    icon: '👮🏽‍♂️',
    thumbImagePath: withAssetVersion('./images/profile-background/CPA.png'),
    price: 438,
    state: '판매 중',
    description: '경찰관들의 추억의 장소야.',
    detailDescription:
      '중앙경찰학교에 간 경찰관들은 한번쯤은 꼭 이 장소에서 사진을 찍었어.<br>구매하면 인벤토리의 프로필배경 항목에 추가되고, 장착하면 프로필카드 배경에 표시돼.',
    previewImages: [
      {
        code: 'BG-01-pc',
        label: 'PC 버전 미리보기',
        imagePath: withAssetVersion('./images/profile-background/CPA.png'),
        displayOrder: 1,
      },
      {
        code: 'BG-01-mobile',
        label: '모바일 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/CPA-mobile.png',
        ),
        displayOrder: 2,
      },
    ],
    isPurchasable: true,
  },
  {
    id: 'BG-02',
    name: '야간 순찰 배경',
    category: 'profile',
    itemType: 'profile-background',
    badge: '프로필배경',
    icon: '🌃',
    thumbImagePath: withAssetVersion(
      './images/profile-background/nightwork.png',
    ),
    price: 382,
    state: '판매 중',
    description:
      '도심지를 야간 순찰하며 잠시 한적한 곳에서 야경을 바라보는 풍경이야.',
    detailDescription:
      '도시를 야간 순찰하는 배경이야.<br>구매하면 인벤토리의 프로필배경 항목에 추가되고, 장착하면 프로필카드 배경에 표시돼.',
    previewImages: [
      {
        code: 'BG-02-pc',
        label: 'PC 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/nightwork.png',
        ),
        displayOrder: 1,
      },
      {
        code: 'BG-02-mobile',
        label: '모바일 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/nightwork-mobile.png',
        ),
        displayOrder: 2,
      },
    ],
    isPurchasable: true,
  },
  {
    id: 'skin-eggpotato-02',
    name: '경찰학교 알감자교수님 스킨',
    category: 'skin',
    badge: '스킨',
    icon: '🥔👮🏽‍♂️',
    thumbImagePath: withAssetVersion('./images/skins/eggpotato-police.png'),
    price: 578,
    state: '판매 중',
    description: '중앙경찰학교로 파견간 알감자 교수님이야.',
    detailDescription:
      '중앙경찰학교로 파견간 알감자 교수님이야.<br>구매하면 인벤토리의 스킨 항목에 추가되고, 장착하면 프로필/게시물/댓글/답글의 내 캐릭터에 표시돼.',
    previewImages: EGGPOTATO_POLICE_SKIN_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'cha-fall-01',
    name: '늦가을 산책',
    category: 'cha-effects',
    badge: '캐릭터효과',
    icon: '🍂',
    thumbImagePath: withAssetVersion('./images/character-effects/autumn-leaves-effect-01.svg'),
    price: 455,
    state: '판매 중',
    description: '날씨가 추워졌어.',
    detailDescription:
      '구매하면 인벤토리의 캐릭터 효과 항목에 추가되고, 장착하면 프로필/게시물/댓글/답글의 내 캐릭터에 표시돼.',
    previewImages: AUTUMN_LEAVES_CHARACTER_EFFECT_PREVIEW,
    releaseDate: '2026-11-13',
    isPurchasable: true,
  },
  {
    id: 'cha-effects-web-01',
    name: '거미줄 효과',
    category: 'cha-effects',
    badge: '캐릭터효과',
    icon: '🕸️',
    thumbImagePath: withAssetVersion(
      './images/character-effects/spider-web-effect-01.png',
    ),
    price: 523,
    state: '판매 중',
    description: '주인장은 행당 순찰 때 얼굴에 자꾸 묻어.',
    detailDescription:
      '구매하면 인벤토리의 캐릭터 효과 항목에 추가되고, 장착하면 프로필/게시물/댓글/답글의 내 캐릭터에 표시돼.',
    previewImages: SPIDER_WEB_CHARACTER_EFFECT_PREVIEW,
    releaseDate: '2026-08-04',
    isPurchasable: true,
  },
  {
    id: 'cha-effects-fire-01',
    name: '불꽃 효과',
    category: 'cha-effects',
    badge: '캐릭터효과',
    icon: '🔥',
    thumbImagePath: withAssetVersion(
      './images/character-effects/fire-effect-01.png',
    ),
    price: 496,
    state: '판매 중',
    description: '첫번째 불꽃 효과야.',
    detailDescription:
      '구매하면 인벤토리의 캐릭터 효과 항목에 추가되고, 장착하면 프로필/게시물/댓글/답글의 내 캐릭터에 표시돼.',
    previewImages: FIRE_CHARACTER_EFFECT_PREVIEW,
    releaseDate: '2026-07-28',
    isPurchasable: true,
  },
  {
    id: 'cha-effects-cucumberheart-01',
    name: '말린오이테마 하트 캐릭터 효과',
    category: 'cha-effects',
    badge: '캐릭터효과',
    icon: '💚',
    thumbImagePath: withAssetVersion(
      './images/character-effects/cucumber-heart.png',
    ),
    price: 385,
    state: '판매 중',
    description: '말린오이닷컴 테마에 어울리는 하트야.',
    detailDescription:
      '말린오이닷컴 테마에 어울리는 하트 캐릭터 효과야.<br>구매하면 인벤토리의 캐릭터 효과 항목에 추가되고, 장착하면 프로필/게시물/댓글/답글의 내 캐릭터에 표시돼.',
    previewImages: CUCUMBER_HEART_CHARACTER_EFFECT_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'bgm-eggpotato-01',
    name: '알감자교수님의 찐 락발라드 BGM',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥔🎵',
    thumbImagePath: withAssetVersion('./images/BGM/potato-karaoke.png'),
    previewAudioPath: withAssetVersion(
      './assets/mp3/mallin-oi_potato-karaoke.mp3',
    ),
    price: 468,
    state: '판매 중',
    description: '알감자 교수님의 취미는 혼코노야.',
    detailDescription:
      '교수님은 비밀의 직업은 청산했지만 락발라드 만큼은 포기하지 못하셨어. <br>(구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: EGGPOTATO_KARAOKE_BGM_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'skin-grilledegg-01',
    name: '구운계란 트레이너 스킨',
    category: 'skin',
    badge: '스킨',
    icon: '👮🏻‍♀️',
    thumbImagePath: withAssetVersion('./images/skins/grilledegg-PT.png'),
    price: 466,
    state: '판매 중',
    description: '누구보다 PT에 진심인 구운계란 형님이야.',
    detailDescription:
      '구운계란형님에게 등록한 회원은 도망갈 수 없다는 소문이 있어. <br>(구매하면 내프로필의 구운계란 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.>',
    previewImages: GRILLED_EGG_TRAINER_SKIN_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'skin-cucumber-soldier-01',
    name: '군인오이 스킨',
    category: 'skin',
    badge: '스킨',
    icon: '👮🏻‍♀️',
    thumbImagePath: withAssetVersion('./images/skins/cucumber-soldier.png'),
    price: 389,
    state: '판매 중',
    description: '전쟁터에 뛰어든 오이스킨.',
    detailDescription:
      '구매하면 내프로필의 기본오이 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.',
    previewImages: CUCUMBER_SOLDIER_SKIN_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'skin-avocado-01',
    name: '아보카도 카페사장 스킨',
    category: 'skin',
    badge: '스킨',
    icon: '👮🏻‍♀️',
    thumbImagePath: withAssetVersion('./images/skins/avocado-cafe.png'),
    price: 423,
    state: '판매 중',
    description: '본업을 하는 아보카도 스킨이야.',
    detailDescription:
      '아보카도는 카페 사장이야. 일하기 싫어보이지만 그건 오해야. 누구보다 묵묵히 일하고 있어. <br>(구매하면 내프로필의 아보카도 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.>',
    previewImages: AVOCADO_CAFE_SKIN_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'skin-tetocarrot-01',
    name: '테토당근 락밴드 스킨',
    category: 'skin',
    badge: '스킨',
    icon: '🥕',
    thumbImagePath: withAssetVersion('./images/skins/tetocarrot-rock.png'),
    price: 445,
    state: '판매 중',
    description: '테토당근의 락밴드 스킨이야.',
    detailDescription:
      '테토당근은 락밴드의 기타리스트를 담당하고 있어. <br>(구매하면 내프로필의 테토당근 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.>',
    previewImages: TETOCARROT_ROCK_SKIN_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'skin-eggpotato-01',
    name: '찐감자 스킨',
    category: 'skin',
    badge: '스킨',
    icon: '🥔',
    thumbImagePath: withAssetVersion('./images/skins/potato-hot.png'),
    price: 0,
    state: '판매 중',
    description: '알감자 교수님이 화가나면 찐감자가 돼',
    detailDescription:
      '알감자 교수님은 평소 온화하고 화를 내지 않는 순한 성격을 가지고 있어. 그치만 알감자교수님의 과거는 꽤 무서워. 깡패생활을 청산한 건 일급비밀이야. 절대 그의 안경을 벗기지마!!<br>(구매하면 내프로필의 알감자 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.>',
    previewImages: EGGPOTATO_HOT_SKIN_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'character-cucumberboy-01',
    name: '오이소년 캐릭터',
    category: 'character',
    badge: '캐릭터',
    icon: '👦',
    thumbImagePath: withAssetVersion('./images/characters/cucumberboy.png'),
    price: 878,
    state: '판매 중',
    description: '오이소녀에 이은 오이소년 캐릭터야.',
    detailDescription:
      '오이소녀에 이은 오이소년 특별 캐릭터야. <br>(구매하면 내프로필 인벤토리의 캐릭터 목록에 추가되고, 내프로필에 있는 인벤토리에서 클릭해서 바로 착용할 수 있어.)',
    previewImages: CUCUMBER_BOY_CHARACTER_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'character-eggpotato-01',
    name: '알감자 캐릭터',
    category: 'character',
    badge: '캐릭터',
    icon: '🥔',
    thumbImagePath: withAssetVersion('./images/characters/eggpotato.png'),
    price: 532,
    state: '판매 중',
    description: '알감자 교수님 캐릭터를 사용할 수 있어.',
    detailDescription:
      '알감자 교수님의 팔은 항상 붕대가 감겨있는데 아무도 알 수 없어.. 정 궁금하다면 스킨 상점을 확인해봐..! <br>(구매하면 내프로필 인벤토리의 캐릭터 목록에 추가되고, 내프로필에 있는 인벤토리에서 클릭해서 바로 착용할 수 있어.)',
    previewImages: EGG_POTATO_CHARACTER_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'bgm-cucumber-01',
    name: 'lofi 말린오이 BGM',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥒🎵',
    thumbImagePath: withAssetVersion('./images/BGM/lofi-cucumber.png'),
    previewAudioPath: withAssetVersion(
      './assets/mp3/mallin-oi_lofi-cucumber.mp3',
    ),
    price: 382,
    state: '판매 중',
    description: 'lofigirl 대신 lofi 말린오이 BGM.',
    detailDescription:
      'lofi 말린오이 BGM이야. <br>(구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: LOFI_CUCUMBER_BGM_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'bgm-fat-avocado-01',
    name: '아보카도의 산책 BGM',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥑🎵',
    thumbImagePath: withAssetVersion('./images/BGM/avocado-sunset.png'),
    previewAudioPath: withAssetVersion(
      './assets/mp3/mallin-oi_avocado-sunset.mp3',
    ),
    price: 393,
    state: '판매 중',
    description: '아보카도는 여유로운 산책을 좋아해.',
    detailDescription:
      '아보카도가 산책 중에 앉아서 남산타워를 구경하며 듣는 BGM이야. <br>(구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: AVOCADO_SUNSET_BGM_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'character-carrot-01',
    name: '테토당근 캐릭터',
    category: 'character',
    badge: '캐릭터',
    icon: '🥕',
    thumbImagePath: withAssetVersion('./images/characters/teto-carrot.png'),
    price: 530,
    state: '판매 중',
    description: '내 캐릭터를 오이말고 당근으로도 설정할 수 있어!',
    detailDescription:
      '테토력이 넘처나는 테토당근이야. 락밴드의 기타리스트를 담당하고 있어. <br>(구매하면 내프로필 인벤토리의 캐릭터 목록에 테토당근이 추가되고, 착용 시 게시물/댓글/답글 닉네임 오른쪽에 표시돼.)',
    previewImages: TETO_CARROT_CHARACTER_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'skin-cucumbergirl',
    name: '오이소녀 캐릭터',
    category: 'character',
    badge: '캐릭터',
    icon: '👒',
    thumbImagePath: withAssetVersion('./images/characters/cucumbergirl.png'),
    price: 820,
    state: '판매 중',
    description: '오이소녀 캐릭터를 사용할 수 있어.',
    detailDescription:
      '오이명품백을 들고 있는 오이소녀 특별 캐릭터야. <br>(구매하면 내프로필의 캐릭터 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.)',
    previewImages: CUCUMBER_GIRL_CHARACTER_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'character-fat-avocado-01',
    name: '아보카도 캐릭터',
    category: 'character',
    badge: '캐릭터',
    icon: '🥑',
    thumbImagePath: withAssetVersion('./images/characters/fat-avocado.png'),
    price: 580,
    state: '판매 중',
    description: '무덤덤한 아보카도 캐릭터를 사용할 수 있어.',
    detailDescription:
      '아보카도의 표정은 불만이 있는 걸로 종종 오해를 받지만 무던하고 부드러운 성격이야. 취미는 독서이고 카페 사장님으로 일을 하고 있어. <br>(구매하면 내프로필의 캐릭터 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.)',
    previewImages: FAT_AVOCADO_CHARACTER_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'character-grilled-egg-01',
    name: '구운계란 캐릭터',
    category: 'character',
    badge: '캐릭터',
    icon: '🥚',
    thumbImagePath: withAssetVersion('./images/characters/grilled-egg.png'),
    price: 640,
    state: '판매 중',
    description: '운동 후에 구운계란은 좋아.',
    detailDescription:
      '태닝을 한 구운계란형님 캐릭터야. 헬스트레이너로 일 하고 있고 구운계란형님을 등록한 회원은 도망칠 수 없다는 소문이 있어..<br>(구매하면 내프로필의 캐릭터 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.)',
    previewImages: GRILLED_EGG_CHARACTER_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'emo-sad-01',
    name: '슬픈오이 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '😭',
    thumbImagePath: withAssetVersion('./images/emoticons/sad-1.png'),
    price: 210,
    state: '판매 중',
    description: '눈물을 흘리는 오이 이모티콘팩.',
    detailDescription:
      '슬퍼하는 오이 이모티콘 세트야. 구매 후 인벤토리에서 장착하면 게시글/댓글/답글 작성할 때 사용할 수 있어.',
    previewImages: SAD_EMOTICON_PACK,
    isPurchasable: true,
  },
  {
    id: 'skin-cucumbergirl-01',
    name: '오이소녀 경찰스킨',
    category: 'skin',
    badge: '스킨',
    icon: '👮🏻‍♀️',
    thumbImagePath: withAssetVersion('./images/skins/cucumbergirl-police.png'),
    price: 923,
    state: '판매 중',
    description: '경찰제복을 입은 오이소녀 스킨.',
    detailDescription:
      '오이소녀 특별 캐릭터 전용 경찰스킨이야. 말린오이닷컴의 치안을 담당하고 잇어. <br>(구매하면 내프로필의 오이소녀 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.>',
    previewImages: CUCUMBER_GIRL_POLICE_SKIN_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'bgm-tetocarrot-01',
    name: '테토당근 BGM',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥕🎵',
    thumbImagePath: withAssetVersion('./images/BGM/tetocarrot.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/mallin_oi_tetocarrot.mp3'),
    price: 420,
    state: '판매 중',
    description: '테토당근에 어울리는 테토스러운 BGM.',
    detailDescription:
      '락밴드의 기타리스트로 활동하는 테토당근의 BGM이야. <br>(구매하면 내프로필의 BGM 인벤토리에 추가되고, 프로필에서 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: TETO_CARROT_BGM_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'bgm-grilledegg-01',
    name: '구운계란의 PT수업 BGM',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥚🎵',
    thumbImagePath: withAssetVersion('./images/BGM/macho-grilled-egg.png'),
    previewAudioPath: withAssetVersion(
      './assets/mp3/mallin_oi_grilledegg-PT.mp3',
    ),
    price: 432,
    state: '판매 중',
    description: '구운계란형님의 PT수업 BGM.',
    detailDescription:
      '구운계란형님의 헬스 PT BGM이야. <br>(구매하면 내프로필의 BGM 인벤토리에 추가되고, 프로필에서 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: GRILLED_EGG_BGM_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'bgm-cucumbergirl-01',
    name: '오이소녀의 데뷔 BGM',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥒👧🏻🎵',
    thumbImagePath: withAssetVersion('./images/BGM/cucumbergirl-debuet.png'),
    previewAudioPath: withAssetVersion(
      './assets/mp3/mallin-oi_cucumbergirl-debuet.mp3',
    ),
    price: 542,
    state: '판매 중',
    description: '오이소녀의 데뷔 BGM.',
    detailDescription:
      '오이소녀의 첫번째 데뷔곡 BGM이야. <br>(구매하면 내프로필의 BGM 인벤토리에 추가되고, 프로필에서 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: CUCUMBER_GIRL_BGM_PREVIEW,
    isPurchasable: true,
  },
  {
    id: 'emo-eat-01',
    name: '먹방오이 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🍚',
    thumbImagePath: withAssetVersion('./images/emoticons/eat-1.png'),
    price: 220,
    state: '판매 중',
    description: '밥먹는 오이 이모티콘팩.',
    detailDescription:
      '밥먹는 오이 이모티콘 세트야. 구매 후 인벤토리에서 장착하면 게시글/댓글/답글 작성할 때 사용할 수 있어.',
    previewImages: EAT_EMOTICON_PACK,
    isPurchasable: true,
  },
  {
    id: 'emo-basic-01',
    name: '기본 말린오이 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🥒',
    thumbImagePath: withAssetVersion('./images/emoticons/free-7.png'),
    price: 0,
    state: '무료 지급',
    description: '사이트 기본 지급용 이모티콘 7종 묶음.',
    detailDescription:
      '말린오이닷컴 기본 이모티콘팩이야. 가입 후 누구나 무료로 받을 수 있고, 인벤토리에서 장착하면 게시글/댓글/답글 작성할 때 사용할 수 있어.',
    previewImages: BASIC_EMOTICON_PACK,
    isPurchasable: true,
  },
  {
    id: 'emo-cheer-01',
    name: '응원오이 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🎉',
    thumbImagePath: withAssetVersion('./images/emoticons/cheer-1.png'),
    price: 150,
    state: '판매 중',
    description: '축하, 응원, 박수 반응용 이모티콘 세트.',
    detailDescription:
      '응원, 축하, 박수 반응에 쓰기 좋은 응원 이모티콘팩이야. 구매 후 인벤토리에서 장착하면 게시글/댓글/답글 작성할 때 사용할 수 있어.',
    previewImages: CHEER_EMOTICON_PACK,
    isPurchasable: true,
  },
  {
    id: 'emo-police-01',
    name: '경찰오이 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🚓',
    thumbImagePath: withAssetVersion('./images/emoticons/police-1.png'),
    price: 230,
    state: '판매 중',
    description: '경찰 모자, 장비 등이 들어간 이모티콘 세트.',
    detailDescription:
      '경찰 테마 이모티콘팩이야. 경찰 모자, 장비, 순찰차 등을 넣어봤어. 구매 후 인벤토리에서 장착하면 게시글/댓글/답글 작성할 때 사용할 수 있어.',
    previewImages: POLICE_EMOTICON_PACK,
    isPurchasable: true,
  },
  {
    id: 'emo-thanks-01',
    name: '감사오이 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🙇🏽‍♂️',
    thumbImagePath: withAssetVersion('./images/emoticons/thanks-1.png'),
    price: 150,
    state: '판매 중',
    description: '감사인사를 하는 오이 이모티콘 세트.',
    detailDescription:
      '오이 캐릭터가 감사인사를 하는 이모티콘 세트야. 구매 후 인벤토리에서 장착하면 게시글/댓글/답글 작성할 때 사용할 수 있어.',
    previewImages: THANKS_EMOTICON_PACK,
    isPurchasable: true,
  },
  {
    id: 'emo-sorry-01',
    name: '사과오이 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🍎',
    thumbImagePath: withAssetVersion('./images/emoticons/sorry-1.png'),
    price: 180,
    state: '판매 중',
    description: '사과를 하는 오이 이모티콘 세트.',
    detailDescription:
      '오이 캐릭터가 사과를 하는 이모티콘 세트야. 구매 후 인벤토리에서 장착하면 게시글/댓글/답글 작성할 때 사용할 수 있어.',
    previewImages: SORRY_EMOTICON_PACK,
    isPurchasable: true,
  },
  {
    id: 'emo-carrot-01',
    name: '특별제작 당근 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🥕',
    thumbImagePath: withAssetVersion('./images/emoticons/carrot-1.png'),
    price: 310,
    state: '판매 중',
    description: '특별제작한 당근을 이모티콘으로 사용할 수 있는 세트.',
    detailDescription:
      '특별제작한 당근 캐릭터를 이모티콘으로 사용할 수 있는 세트야. 구매 후 인벤토리에서 장착하면 게시글/댓글/답글 작성할 때 사용할 수 있어.',
    previewImages: CARROT_EMOTICON_PACK,
    isPurchasable: true,
  },
  {
    id: 'bgm-tomato-01',
    name: 'Cherry Smile',
    category: 'bgm',
    badge: 'BGM',
    icon: '🍅🎵',
    thumbImagePath: withAssetVersion('./images/BGM/Cherry-Smile_LP.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/Cherry-Smile.mp3'),
    price: 588,
    state: '판매 중',
    description: '방울토마토리토는 레게를 좋아해.',
    detailDescription:
      '방울토마토리토의 취미야. <br>(구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: CHERRY_SMILE_BGM_PREVIEW,
    releaseDate: '2026-07-25',
    isPurchasable: true,
  },
  {
    id: 'bgm-brocolli-01',
    name: 'you’re fake',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥦🎵',
    thumbImagePath: withAssetVersion('./images/BGM/you’re-fake_LP.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/you’re-fake.mp3'),
    price: 573,
    state: '판매 중',
    description: '딸기를 향한 디스곡.',
    detailDescription:
      '브로콜리는 쇼미더머니 우승이 목표야. <br>(구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: YOURE_FAKE_BGM_PREVIEW,
    releaseDate: '2026-07-25',
    isPurchasable: true,
  },
  {
    id: 'bgm-cucumberboy-01',
    name: '늦은 밤 멜로디',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥒🙇🏻‍♂️🎵',
    thumbImagePath: withAssetVersion('./images/BGM/Night-melody_LP.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/Night-melody.mp3'),
    price: 621,
    state: '판매 중',
    description: '오이소년의 데뷔곡.',
    detailDescription:
      '오이소년의 데뷔 발라드곡이야.<br>(구매하면 내 프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: NIGHT_MELODY_BGM_PREVIEW,
    releaseDate: '2026-07-26',
    isPurchasable: true,
  },
  {
    id: 'bgm-tetocarrto-02',
    name: 'Burning Soul',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥕🎵',
    thumbImagePath: withAssetVersion('./images/BGM/Burning-Soul_LP.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/Burning-Soul.mp3'),
    price: 665,
    state: '판매 중',
    description: 'X-Japan을 사랑하는 테토당근의 리메이크 강렬한 록 사운드 곡이야.',
    detailDescription:
      '강렬한 록 사운드가 돋보이는 BGM이야.<br>(구매하면 내 프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.)',
    previewImages: BURNING_SOUL_BGM_PREVIEW,
    releaseDate: '2026-07-28',
    isPurchasable: true,
  },
  {
    id: 'bgm-potato-02',
    name: '텅 빈 거리',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥔🎵',
    thumbImagePath: withAssetVersion('./images/BGM/Empty-road_LP.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/Empty-road.mp3'),
    price: 698,
    state: '판매 중',
    description: '감자교수님의 두 번째 락 발라드야.',
    detailDescription:
      '감자교수님의 두 번째 락 발라드야.<br>(구매하면 내 프로필의 BGM 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있으며 대표 BGM으로 설정할 수 있어.)',
    previewImages: EMPTY_ROAD_BGM_PREVIEW,
    releaseDate: '2026-08-02',
    isPurchasable: true,
  },
  {
    id: 'bgm-cucumbergirl-02',
    name: 'まだいけるよ',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥒👧🏼🎵',
    thumbImagePath: withAssetVersion('./images/BGM/Run_LP.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/Run.mp3'),
    price: 721,
    state: '판매 중',
    description: '오이소녀의 두번째 곡이야.',
    detailDescription:
      '일본 진출까지 시작한 오이소녀야. <br>구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.',
    previewImages: RUN_BGM_PREVIEW,
    releaseDate: '2026-08-08',
    isPurchasable: true,
  },
  {
    id: 'bgm-grilledegg-02',
    name: 'MUSCLE NIGHT',
    category: 'bgm',
    badge: 'BGM',
    icon: '🥚🎵',
    thumbImagePath: withAssetVersion('./images/BGM/MUSCLE-NIGHT_LP.png'),
    previewAudioPath: withAssetVersion('./assets/mp3/MUSCLE-NIGHT.mp3'),
    price: 653,
    state: '판매 중',
    description: '벌크업에 성공한 구운계란 형님의 두번째 헬스곡이야.',
    detailDescription:
      '벌크업에 성공한 구운계란 형님의 두번째 헬스곡이야. <br>구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.',
    previewImages: MUSCLE_NIGHT_BGM_PREVIEW,
    releaseDate: '2026-08-08',
    isPurchasable: true,
  },
  {
    id: 'BG-03',
    name: '냉장고 프로필배경',
    category: 'profile',
    itemType: 'profile-background',
    badge: '프로필배경',
    icon: '❄️',
    thumbImagePath: withAssetVersion(
      './images/profile-background/refrigerator.png',
    ),
    price: 588,
    state: '판매 중',
    description: '말린오이캐릭터들의 집이야.',
    detailDescription:
      '말린오이캐릭터들의 집이야.<br>구매하면 인벤토리의 프로필배경 항목에 추가되고, 장착하면 프로필카드 배경에 표시돼.',
    previewImages: [
      {
        code: 'BG-03-pc',
        label: 'PC 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/refrigerator.png',
        ),
        displayOrder: 1,
      },
      {
        code: 'BG-03-mobile',
        label: '모바일 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/refrigerator-mobile.png',
        ),
        displayOrder: 2,
      },
    ],
    releaseDate: '2026-07-27',
    isPurchasable: true,
  },
  {
    id: 'BG-04',
    name: '기동인의 행정당직 프로필배경',
    category: 'profile',
    itemType: 'profile-background',
    badge: '프로필배경',
    icon: '🌃👮🏽‍♂️',
    thumbImagePath: withAssetVersion(
      './images/profile-background/changsin.png',
    ),
    price: 593,
    state: '판매 중',
    description: '기동인은 행정당직이 좋아.',
    detailDescription:
      '구매하면 인벤토리의 프로필배경 항목에 추가되고, 장착하면 프로필카드 배경에 표시돼.',
    previewImages: [
      {
        code: 'BG-04-pc',
        label: 'PC 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/changsin.png',
        ),
        displayOrder: 1,
      },
      {
        code: 'BG-04-mobile',
        label: '모바일 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/changsin-mobile.png',
        ),
        displayOrder: 2,
      },
    ],
    releaseDate: '2026-07-28',
    isPurchasable: true,
  },
  {
    id: 'BG-05',
    name: '오이소녀의 스테이지',
    category: 'profile',
    itemType: 'profile-background',
    badge: '프로필배경',
    icon: '🥒🤷🏻‍♀️🎊',
    thumbImagePath: withAssetVersion(
      './images/profile-background/idolstage.webp',
    ),
    price: 626,
    state: '판매 중',
    description: '오이소녀의 아이돌 스테이지야.',
    detailDescription:
      '구매하면 인벤토리의 프로필배경 항목에 추가되고, 장착하면 프로필카드 배경에 표시돼.',
    previewImages: [
      {
        code: 'BG-05-pc',
        label: 'PC 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/idolstage.webp',
        ),
        displayOrder: 1,
      },
      {
        code: 'BG-05-mobile',
        label: '모바일 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/idolstage-mobile.webp',
        ),
        displayOrder: 2,
      },
    ],
    releaseDate: '2026-08-12',
    isPurchasable: true,
  },
  {
    id: 'skin-cucumber-05',
    name: '카를레스 푸오이욜',
    category: 'skin',
    badge: '스킨',
    icon: '🥒⚽️',
    thumbImagePath: withAssetVersion('./images/skins/socceroi.png'),
    price: 587,
    state: '판매 중',
    description: '이번 월드컵을 우승했어.',
    detailDescription:
      '구매하면 내프로필의 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.',
    previewImages: SOCCEROI_CUCUMBER_SKIN_PREVIEW,
    releaseDate: '2026-08-09',
    isPurchasable: true,
  },
  {
    id: 'skin-cucumberboy-02',
    name: '여름 기동보이 오이소년',
    category: 'skin',
    badge: '스킨',
    icon: '🥒👮🏽‍♂️☀️',
    thumbImagePath: withAssetVersion('./images/skins/summerboy.png'),
    price: 721,
    state: '판매 중',
    description: '더운 날 휴대용 선풍기는 필수야.',
    detailDescription:
      '구매하면 내프로필의 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.',
    previewImages: SUMMER_CUCUMBER_BOY_SKIN_PREVIEW,
    releaseDate: '2026-08-09',
    isPurchasable: true,
  },
  {
    id: 'character-eggplant-01',
    name: '뒷골목 가지소년',
    category: 'character',
    badge: '캐릭터',
    icon: '🍆',
    thumbImagePath: withAssetVersion('./images/characters/eggplant.png'),
    price: 589,
    state: '판매 중',
    description: '뒷골목에 출몰하는 가지소년이야. ',
    detailDescription:
      '질풍노도의 시기를 겪고 있어.<br>구매하면 내프로필의 캐릭터 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.',
    previewImages: [
      {
        code: 'character-eggplant-01-preview',
        label: '뒷골목 가지소년 미리보기',
        imagePath: withAssetVersion('./images/characters/eggplant.png'),
        displayOrder: 1,
      },
    ],
    releaseDate: '2026-11-10',
    isPurchasable: true,
  },
  {
    id: 'character-paprikagirl-01',
    name: '파프리카걸',
    category: 'character',
    badge: '캐릭터',
    icon: '👧🏼🫑',
    thumbImagePath: withAssetVersion('./images/characters/paprikagirl.png'),
    price: 622,
    state: '판매 중',
    description: '발랄한 느낌의 파프리카소녀야. ',
    detailDescription:
      '옷가게 직원으로 일을 하고 있어.<br>구매하면 내프로필의 캐릭터 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.',
    previewImages: [
      {
        code: 'character-paprikagirl-01-preview',
        label: '파프리카걸 미리보기',
        imagePath: withAssetVersion('./images/characters/paprikagirl.png'),
        displayOrder: 1,
      },
    ],
    releaseDate: '2026-10-12',
    isPurchasable: true,
  },
  {
    id: 'skin-cucumberboy-03',
    name: '지구대 오이소년',
    category: 'skin',
    badge: '스킨',
    icon: '👮🏻‍♀️👦🏻🥒',
    thumbImagePath: withAssetVersion('./images/skins/policeboy.png'),
    price: 488,
    state: '판매 중',
    description: '기동대 의무복무를 마친 오이소년이야.',
    detailDescription:
      '구매하면 내프로필의 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.',
    previewImages: POLICE_STATION_CUCUMBER_BOY_SKIN_PREVIEW,
    releaseDate: '2026-10-12',
    isPurchasable: true,
  },
  {
    id: 'BG-07',
    name: '방울토마토리토 아지트',
    category: 'profile',
    itemType: 'profile-background',
    badge: '프로필배경',
    icon: '🚬🏠',
    thumbImagePath: withAssetVersion('./images/profile-background/mafia.png'),
    price: 625,
    state: '판매 중',
    description: '방울토마토리토의 아지트야.',
    detailDescription:
      '구매하면 인벤토리의 프로필배경 항목에 추가되고, 장착하면 프로필카드 배경에 표시돼.',
    previewImages: [
      {
        code: 'BG-07-pc',
        label: 'PC 버전 미리보기',
        imagePath: withAssetVersion('./images/profile-background/mafia.png'),
        displayOrder: 1,
      },
      {
        code: 'BG-07-mobile',
        label: '모바일 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/mafia-mobile.png',
        ),
        displayOrder: 2,
      },
    ],
    releaseDate: '2026-09-13',
    isPurchasable: true,
  },
  {
    id: 'BG-06',
    name: 'DGB PARK',
    category: 'profile',
    itemType: 'profile-background',
    badge: '프로필배경',
    icon: '🏟️',
    thumbImagePath: withAssetVersion('./images/profile-background/DAEGU.png'),
    price: 538,
    state: '판매 중',
    description: '대구FC의 경기장이야.',
    detailDescription:
      '구매하면 인벤토리의 프로필배경 항목에 추가되고, 장착하면 프로필카드 배경에 표시돼.',
    previewImages: [
      {
        code: 'BG-06-pc',
        label: 'PC 버전 미리보기',
        imagePath: withAssetVersion('./images/profile-background/DAEGU.png'),
        displayOrder: 1,
      },
      {
        code: 'BG-06-mobile',
        label: '모바일 버전 미리보기',
        imagePath: withAssetVersion(
          './images/profile-background/DAEGU-mobile.png',
        ),
        displayOrder: 2,
      },
    ],
    releaseDate: '2026-09-13',
    isPurchasable: true,
  },
  {
    id: 'skin-tomato-01',
    name: '방울토마(피아)토리토',
    category: 'skin',
    badge: '스킨',
    icon: '🍅🚬',
    thumbImagePath: withAssetVersion('./images/skins/tomato-gang.png'),
    price: 521,
    state: '판매 중',
    description: '방울토마(피아)토리토야.',
    detailDescription:
      '한국에 찐감자가 있다면 멕시코엔 방울토마토리토가 있어.<br>구매하면 내프로필의 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.',
    previewImages: TOMATO_GANG_SKIN_PREVIEW,
    releaseDate: '2026-09-13',
    isPurchasable: true,
  },
  {
    id: 'skin-tomato-02',
    name: '멕시코 방울토마토리토',
    category: 'skin',
    badge: '스킨',
    icon: '🍅🌮',
    thumbImagePath: withAssetVersion('./images/skins/tomato_mexico.png'),
    price: 87,
    state: '판매 중',
    description: '멕시코 풍 모자를 쓴 방울토마토리토야.',
    detailDescription:
      '구매하면 내프로필의 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.',
    previewImages: TOMATO_MEXICO_SKIN_PREVIEW,
    releaseDate: '2026-09-13',
    isPurchasable: true,
  },
  {
    id: 'emo-sportsday-01',
    name: '말오닷 운동회 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🏂',
    thumbImagePath: SPORTS_DAY_EMOTICON_PACK[0].imagePath,
    price: 521,
    state: '판매 중',
    description: '말오닷 운동회 이모티콘 팩이야.',
    detailDescription:
      '축구부터 자전거까지, 말오닷 친구들의 운동 이모티콘 10종을 담았어. 구매 후 인벤토리에서 장착하면 게시글 본문, 댓글, 답글에서 쓸 수 있어.',
    previewImages: SPORTS_DAY_EMOTICON_PACK,
    releaseDate: '2026-11-19',
    isPurchasable: true,
  },
  {
    id: 'cha-cash-01',
    name: '지폐 흩뿌리기',
    category: 'cha-effects',
    badge: '캐릭터효과',
    icon: '💸',
    thumbImagePath: BANKNOTE_TOSS_EFFECT_IMAGE,
    price: 413,
    state: '판매 중',
    description: '지폐를 흩뿌리는 효과야.',
    detailDescription:
      '구매하면 인벤토리의 캐릭터 효과 항목에 추가되고, 장착하면 프로필/게시물/댓글/답글의 내 캐릭터에 표시돼.',
    previewImages: BANKNOTE_TOSS_CHARACTER_EFFECT_PREVIEW,
    releaseDate: '2026-11-19',
    isPurchasable: true,
  },
  {
    id: MUSCLE_FESTIVAL_BGM_ITEM_ID,
    name: MUSCLE_FESTIVAL_BGM_TITLE,
    category: 'bgm',
    badge: 'BGM',
    icon: '🥒👧🏼🥚🎵',
    thumbImagePath: MUSCLE_FESTIVAL_BGM_PREVIEW[0].imagePath,
    previewAudioPath: MUSCLE_FESTIVAL_BGM_AUDIO,
    price: 687,
    state: '판매 중',
    description: '오이소녀와 구운계란 형님이 만났어.',
    detailDescription:
      '오이소녀와 구운계란 형님이 만났어. <br>구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.',
    previewImages: MUSCLE_FESTIVAL_BGM_PREVIEW,
    releaseDate: '2026-11-22',
    isPurchasable: true,
  },
  {
    id: 'skin-paprikagirl-01',
    name: '치어리더 파프리카걸',
    category: 'skin',
    badge: '스킨',
    icon: '👧🏼🫑',
    thumbImagePath: withAssetVersion('./images/skins/paprikagirl-cheerleader.png'),
    price: 544,
    state: '판매 중',
    description: '퇴근 후 취미로 치어리딩을 하는 파프리카걸이야.',
    detailDescription:
      '구매하면 내프로필의 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.',
    previewImages: [
      {
        code: 'skin-paprikagirl-01-preview',
        label: '치어리더 파프리카걸 미리보기',
        imagePath: withAssetVersion('./images/skins/paprikagirl-cheerleader.png'),
        displayOrder: 1,
      },
    ],
    releaseDate: '2026-12-02',
    isPurchasable: true,
  },
  {
    id: SHOP_CLOSED_BGM_ITEM_ID,
    name: SHOP_CLOSED_BGM_TITLE,
    category: 'bgm',
    badge: 'BGM',
    icon: '🍅👧🏼🎵',
    thumbImagePath: SHOP_CLOSED_BGM_PREVIEW[0].imagePath,
    previewAudioPath: SHOP_CLOSED_BGM_AUDIO,
    price: 578,
    state: '판매 중',
    description: '파프리카걸의 취미생활은 치어리딩이야.',
    detailDescription:
      '구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.',
    previewImages: SHOP_CLOSED_BGM_PREVIEW,
    releaseDate: '2026-12-02',
    isPurchasable: true,
  },
  {
    id: 'skin-broccoli-convenience-01',
    name: BROCCOLI_CONVENIENCE_SKIN_NAME,
    category: 'skin',
    badge: '스킨',
    icon: '🥦🏪',
    thumbImagePath: BROCCOLI_CONVENIENCE_SKIN_IMAGE,
    price: 558,
    state: '판매 중',
    description: BROCCOLI_CONVENIENCE_SKIN_DESCRIPTION,
    detailDescription:
      `${BROCCOLI_CONVENIENCE_SKIN_DESCRIPTION}<br>브로콜리 알바생 전용 스킨이야. 구매 후 인벤토리에서 브로콜리 알바생을 장착하고 이 스킨을 입혀 봐.`,
    previewImages: [{
      code: 'skin-broccoli-convenience-01-preview',
      label: '브로콜리 알바생 편의점 스킨 미리보기',
      imagePath: BROCCOLI_CONVENIENCE_SKIN_IMAGE,
      displayOrder: 1,
    }],
    releaseDate: '2026-12-04',
    isPurchasable: true,
  },
  {
    id: 'BG-08',
    name: '말오닷 헬스장',
    category: 'profile',
    itemType: 'profile-background',
    badge: '프로필배경',
    icon: '🏋️',
    thumbImagePath: mallodotGymDesktop,
    price: 608,
    state: '판매 중',
    description: mallodotGymDescription,
    detailDescription:
      `${mallodotGymDescription}<br>구매하면 인벤토리의 프로필배경 항목에 추가돼. 장착하면 프로필카드에 헬스장 배경이 표시돼.`,
    previewImages: [
      { code: 'BG-08-pc', label: 'PC 버전 미리보기', imagePath: mallodotGymDesktop, displayOrder: 1 },
      { code: 'BG-08-mobile', label: '모바일 버전 미리보기', imagePath: mallodotGymMobile, displayOrder: 2 },
    ],
    releaseDate: '2026-12-05',
    isPurchasable: true,
  },
  {
    id: hambucksdayId,
    name: hambucksdayName,
    category: 'profile',
    itemType: 'profile-background',
    badge: '프로필배경',
    icon: '🍔',
    thumbImagePath: hambucksdayThumbnail,
    price: 1720,
    state: '판매 중',
    description: hambucksdayDescription,
    detailDescription:
      `${hambucksdayDescription}<br>구매하면 인벤토리의 프로필배경 항목에 추가돼. 장착하면 프로필 카드에 이 배경이 표시돼.`,
    previewImages: [
      {
        code: 'BG-09-pc',
        label: 'PC 버전 미리보기',
        imagePath: withAssetVersion('./images/profile-background/hambucksday-preview-pc.jpg'),
        displayOrder: 1,
      },
      {
        code: 'BG-09-mobile',
        label: '모바일 버전 미리보기',
        imagePath: withAssetVersion('./images/profile-background/hambucksday-preview-mobile.jpg'),
        displayOrder: 2,
      },
    ],
    releaseDate: '2027-01-01',
    isPurchasable: true,
  },
  {
    id: 'emo-cristmas-01',
    name: '크리스마스가 왔오이 이모티콘팩',
    category: 'emoticon',
    badge: '이모티콘',
    icon: '🎄',
    thumbImagePath: CHRISTMAS_EMOTICON_PACK[0].imagePath,
    price: 698,
    state: '판매 중',
    description: '크리스마스 옷을 입은 말오닷 캐릭터들이야.',
    detailDescription:
      '선물을 들고 온 기본오이부터 담요를 두른 가지소년까지, 말오닷 친구들 11명의 크리스마스 이모티콘을 담았어. 구매하면 자동으로 장착돼서 게시글 본문, 댓글, 답글에서 바로 쓸 수 있어.',
    previewImages: CHRISTMAS_EMOTICON_PACK,
    releaseDate: '2026-12-15',
    isPurchasable: true,
  },
  {
    id: CHRISTMAS_BGM_ITEM_ID,
    name: CHRISTMAS_BGM_TITLE,
    category: 'bgm',
    badge: 'BGM',
    icon: '🎄🎵',
    thumbImagePath: CHRISTMAS_BGM_PREVIEW[0].imagePath,
    previewAudioPath: CHRISTMAS_BGM_AUDIO,
    price: 629,
    state: '판매 중',
    description: '크리스마스가 왔오이~',
    detailDescription:
      '구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.',
    previewImages: CHRISTMAS_BGM_PREVIEW,
    releaseDate: '2026-12-20',
    isPurchasable: true,
  },
  {
    id: christmasFrame.itemId,
    name: christmasFrame.name,
    category: 'profile',
    itemType: 'profile-frame',
    badge: '프로필테두리',
    icon: '🎄',
    thumbImagePath: christmasFrame.pcImagePath,
    price: 627,
    state: '판매 중',
    description: '주인장은 크리스마스 야간 근무야..',
    detailDescription:
      '구매하면 인벤토리의 프로필테두리 항목에 추가되고, 장착하면 프로필카드 테두리에 표시돼.',
    previewImages: [
      { code: 'BF-04-pc', label: 'PC 버전 미리보기', imagePath: christmasFrame.pcImagePath, displayOrder: 1 },
      { code: 'BF-04-mobile', label: '모바일 버전 미리보기', imagePath: christmasFrame.mobileImagePath, displayOrder: 2 },
    ],
    releaseDate: '2026-12-15',
    isPurchasable: true,
  },
  {
    id: STAY_A_LITTLE_BGM_ITEM_ID,
    name: STAY_A_LITTLE_BGM_TITLE,
    category: 'bgm',
    badge: 'BGM',
    icon: '🍆🎵',
    thumbImagePath: STAY_A_LITTLE_BGM_PREVIEW[0].imagePath,
    previewAudioPath: STAY_A_LITTLE_BGM_AUDIO,
    price: 527,
    state: '판매 중',
    description: '가지소년의 첫번째 곡이야',
    detailDescription:
      '구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.',
    previewImages: STAY_A_LITTLE_BGM_PREVIEW,
    releaseDate: '2026-12-21',
    isPurchasable: true,
  },
  {
    id: SLOW_BREW_BGM_ITEM_ID,
    name: SLOW_BREW_BGM_TITLE,
    category: 'bgm',
    badge: 'BGM',
    icon: '🥑🎵',
    thumbImagePath: SLOW_BREW_BGM_PREVIEW[0].imagePath,
    previewAudioPath: SLOW_BREW_BGM_AUDIO,
    price: 641,
    state: '판매 중',
    description: '아보카도 사장님도 26년 마지막 장사를 했어',
    detailDescription:
      '구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.',
    previewImages: SLOW_BREW_BGM_PREVIEW,
    releaseDate: '2026-12-31',
    isPurchasable: true,
  },
].map((item, index) => ({
  ...item,
  // 정확한 출시일 데이터가 없어서 현재 등록 순서를 기준으로 임시값 부여
  releaseDate:
    item.releaseDate ||
    new Date(Date.UTC(2026, 6, 6 - index)).toISOString().slice(0, 10),
}));

const WINTER_BOX_ID = 'winter-edition-box';
const winterBoxPreview =
  window.location.protocol === 'http:' &&
  ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname) &&
  !window.Capacitor?.isNativePlatform?.();
const winterBoxLive =
  window.location.protocol === 'https:' &&
  ['mallin-oi.com', 'www.mallin-oi.com'].includes(window.location.hostname);
export const WINTER_BOX_SKINS = [
    ['char-paprika-girl', '파프리카걸', '겨울 코트', 'paprikagirl-winter-coat'],
    ['char-brocolli', '브로콜리 알바생', '파란 패딩', 'broccoli-winter-blue-puffer'],
    ['char-cucumber-girl', '오이소녀', '눈꽃 케이프', 'cucumbergirl-winter-cape'],
    ['char-cucumber-boy', '오이소년', '겨울 아노락', 'cucumberboy-winter-anorak'],
    ['char-cucumber', '기본오이', '포근한 니트', 'cucumber-winter-knit'],
    ['char-eggplant', '가지소년', '더플코트', 'eggplant-boy-winter-duffle'],
    ['char-fat-avocado', '아보카도', '겨울 카페룩', 'avocado-winter-cafe'],
    ['char-grilled-egg', '구운계란 형님', '겨울 트레이닝복', 'grilled-egg-winter-training'],
    ['char-egg-potato', '알감자 교수님', '겨울 코트', 'potato-professor-winter-coat'],
    ['char-teto-carrot', '테토당근', '겨울 로커룩', 'teto-carrot-winter-rocker'],
    ['char-tomato', '방울토마토리토', '울 재킷', 'tomatorito-winter-wool-jacket'],
].map(([characterCode, character, outfit, code]) => ({
    code,
    characterCode,
    character,
    outfit,
    label: `${character} · ${outfit}`,
    imagePath: withAssetVersion(`./images/skins/${code}.png`),
}));
if (winterBoxPreview || winterBoxLive) {
  STORE_ITEMS.unshift({
    id: WINTER_BOX_ID,
    name: '겨울 에디션 랜덤 박스',
    category: 'skin',
    badge: '스킨',
    icon: '🎁',
    thumbImagePath: withAssetVersion('./images/skins/winter-edition-box.png'),
    rewardSoundPath: withAssetVersion('./assets/mp3/mallinoi-reward.mp3'),
    price: 1000,
    state: winterBoxPreview ? '체험용' : '판매 중',
    description: `겨울 스킨 ${WINTER_BOX_SKINS.length}종 중 한 벌을 뽑아 봐!`,
    detailDescription: '상자를 열 때마다 겨울 스킨 한 벌이 나와. 이미 뽑은 스킨은 다시 나오지 않아.',
    previewImages: WINTER_BOX_SKINS,
    releaseDate: '2026-12-31',
    isPurchasable: winterBoxLive,
    isRandomBox: true,
    isLocalRandomBox: winterBoxPreview,
  });
}

const FEATURED_STORE_ITEM_PRIORITY = [
  hambucksdayId,
  WINTER_BOX_ID,
  SLOW_BREW_BGM_ITEM_ID,
  STAY_A_LITTLE_BGM_ITEM_ID,
  CHRISTMAS_BGM_ITEM_ID,
  'emo-cristmas-01',
  christmasFrame.itemId,
  'BG-08',
  'skin-broccoli-convenience-01',
  SHOP_CLOSED_BGM_ITEM_ID,
  'skin-paprikagirl-01',
  MUSCLE_FESTIVAL_BGM_ITEM_ID,
  'emo-sportsday-01',
  'cha-cash-01',
  'BF-03',
  'bgm-boygroup-01',
  'cha-fall-01',
  'character-eggplant-01',
  'character-paprikagirl-01',
  'skin-cucumberboy-03',
  'BG-07',
  'BG-06',
  'skin-tomato-01',
  'skin-tomato-02',
  'emo-broccoli-girl-01',
  'bgm-cucumbergirl-03',
  'emo-cucumberboy-01',
  'BG-05',
  'skin-cucumber-05',
  'skin-cucumberboy-02',
  'bgm-cucumbergirl-02',
  'bgm-grilledegg-02',
  'cha-effects-web-01',
  'bgm-potato-02',
  'BF-02',
  'bgm-tetocarrto-02',
  'cha-effects-fire-01',
  'BG-04',
  'BG-03',
  'bgm-cucumberboy-01',
  'bgm-tomato-01',
  'bgm-brocolli-01',
];

const HOME_STORE_THUMBNAIL_IDS = new Set([
  WINTER_BOX_ID,
  SLOW_BREW_BGM_ITEM_ID,
  STAY_A_LITTLE_BGM_ITEM_ID,
  CHRISTMAS_BGM_ITEM_ID,
  'emo-cristmas-01',
  christmasFrame.itemId,
  'BG-08',
  'skin-broccoli-convenience-01',
  SHOP_CLOSED_BGM_ITEM_ID,
  'skin-paprikagirl-01',
  MUSCLE_FESTIVAL_BGM_ITEM_ID,
  'emo-sportsday-01',
  'BF-03',
  'bgm-boygroup-01',
]);

export function getHomeStoreThumbImagePath(item) {
  if (item.category === 'cha-effects') {
    return withAssetVersion('./images/store-thumbs/cucumber-effect.webp');
  }
  return HOME_STORE_THUMBNAIL_IDS.has(item.id)
    ? withAssetVersion(`./images/store-thumbs/${encodeURIComponent(item.id)}.webp`)
    : item.thumbImagePath;
}

export function getFeaturedStoreItems(limit = 15) {
  const featuredIds = new Set(FEATURED_STORE_ITEM_PRIORITY);
  const prioritizedItems = FEATURED_STORE_ITEM_PRIORITY.map((itemId) =>
    STORE_ITEMS.find((item) => item.id === itemId),
  ).filter(Boolean);
  const remainingItems = STORE_ITEMS.filter((item) => !featuredIds.has(item.id));

  return [...prioritizedItems, ...remainingItems].slice(0, limit);
}

export function getStoreItemById(itemId = '') {
  const safeId = String(itemId || '').trim();
  return STORE_ITEMS.find((item) => item.id === safeId) || null;
}

export function getStoreItemDetailHref(itemId = '') {
  return `./store-item.html?id=${encodeURIComponent(String(itemId || '').trim())}`;
}

export const CHARACTER_CATALOG = [
  {
    character_code: 'char-cucumber',
    character_name: '기본오이',
    base_image_path: withAssetVersion('./images/characters/cucumber.png'),
    preview_image_path: withAssetVersion('./images/characters/cucumber.png'),
    display_order: 1,
    store_item_id: null,
  },
  {
    character_code: 'char-cucumber-girl',
    character_name: '오이소녀 캐릭터',
    base_image_path: withAssetVersion('./images/characters/cucumbergirl.png'),
    preview_image_path: withAssetVersion(
      './images/characters/cucumbergirl.png',
    ),
    display_order: 2,
    store_item_id: 'skin-cucumbergirl',
  },
  {
    character_code: 'char-teto-carrot',
    character_name: '테토당근',
    base_image_path: withAssetVersion('./images/characters/teto-carrot.png'),
    preview_image_path: withAssetVersion('./images/characters/teto-carrot.png'),
    display_order: 3,
    store_item_id: 'character-carrot-01',
  },
  {
    character_code: 'char-fat-avocado',
    character_name: '아보카도 캐릭터',
    base_image_path: withAssetVersion('./images/characters/fat-avocado.png'),
    preview_image_path: withAssetVersion('./images/characters/fat-avocado.png'),
    display_order: 4,
    store_item_id: 'character-fat-avocado-01',
  },
  {
    character_code: 'char-grilled-egg',
    character_name: '구운계란 캐릭터',
    base_image_path: withAssetVersion('./images/characters/grilled-egg.png'),
    preview_image_path: withAssetVersion('./images/characters/grilled-egg.png'),
    display_order: 5,
    store_item_id: 'character-grilled-egg-01',
  },
  {
    character_code: 'char-cucumber-boy',
    character_name: '오이소년 캐릭터',
    base_image_path: withAssetVersion('./images/characters/cucumberboy.png'),
    preview_image_path: withAssetVersion('./images/characters/cucumberboy.png'),
    display_order: 6,
    store_item_id: 'character-cucumberboy-01',
  },
  {
    character_code: 'char-egg-potato',
    character_name: '알감자 캐릭터',
    base_image_path: withAssetVersion('./images/characters/eggpotato.png'),
    preview_image_path: withAssetVersion('./images/characters/eggpotato.png'),
    display_order: 7,
    store_item_id: 'character-eggpotato-01',
  },
  {
    character_code: 'char-tomato',
    character_name: '방울토마토리토',
    base_image_path: withAssetVersion('./images/characters/tomato.png'),
    preview_image_path: withAssetVersion('./images/characters/tomato.png'),
    display_order: 8,
    store_item_id: 'character-tomato-01',
  },
  {
    character_code: 'char-brocolli',
    character_name: '브로콜리 알바생',
    base_image_path: withAssetVersion('./images/characters/brocolli.png'),
    preview_image_path: withAssetVersion('./images/characters/brocolli.png'),
    display_order: 9,
    store_item_id: 'character-brocolli-01',
  },
  {
    character_code: 'char-paprika-girl',
    character_name: '파프리카걸',
    base_image_path: withAssetVersion('./images/characters/paprikagirl.png'),
    preview_image_path: withAssetVersion('./images/characters/paprikagirl.png'),
    display_order: 10,
    store_item_id: 'character-paprikagirl-01',
  },

  {
    character_code: 'char-eggplant',
    character_name: '뒷골목 가지소년',
    base_image_path: withAssetVersion('./images/characters/eggplant.png'),
    preview_image_path: withAssetVersion('./images/characters/eggplant.png'),
    display_order: 11,
    store_item_id: 'character-eggplant-01',
  },
];

export const CHARACTER_SKIN_CATALOG = [
  {
    character_code: 'char-cucumber',
    skin_code: 'char-cucumber-basic',
    skin_name: '기본오이',
    image_path: withAssetVersion('./images/characters/cucumber.png'),
    display_order: 1,
    store_item_id: null,
  },
  {
    character_code: 'char-cucumber',
    skin_code: 'char-cucumber-socceroi',
    skin_name: '카를레스 푸오이욜',
    image_path: withAssetVersion('./images/skins/socceroi.png'),
    display_order: 5,
    store_item_id: 'skin-cucumber-05',
  },
  {
    character_code: 'char-cucumber-girl',
    skin_code: 'char-cucumber-girl-basic',
    skin_name: '오이소녀 캐릭터',
    image_path: withAssetVersion('./images/characters/cucumbergirl.png'),
    display_order: 101,
    store_item_id: 'skin-cucumbergirl',
  },
  {
    character_code: 'char-cucumber-girl',
    skin_code: 'char-cucumber-girl-police',
    skin_name: '오이소녀 경찰스킨',
    image_path: withAssetVersion('./images/skins/cucumbergirl-police.png'),
    display_order: 102,
    store_item_id: 'skin-cucumbergirl-01',
  },
  {
    character_code: 'char-teto-carrot',
    skin_code: 'char-teto-carrot-basic',
    skin_name: '테토당근',
    image_path: withAssetVersion('./images/characters/teto-carrot.png'),
    display_order: 201,
    store_item_id: 'character-carrot-01',
  },
  {
    character_code: 'char-fat-avocado',
    skin_code: 'char-fat-avocado-basic',
    skin_name: '아보카도 캐릭터',
    image_path: withAssetVersion('./images/characters/fat-avocado.png'),
    display_order: 301,
    store_item_id: 'character-fat-avocado-01',
  },
  {
    character_code: 'char-grilled-egg',
    skin_code: 'char-grilled-egg-basic',
    skin_name: '구운계란 캐릭터',
    image_path: withAssetVersion('./images/characters/grilled-egg.png'),
    display_order: 401,
    store_item_id: 'character-grilled-egg-01',
  },
  {
    character_code: 'char-cucumber-boy',
    skin_code: 'char-cucumber-boy-basic',
    skin_name: '오이소년 캐릭터',
    image_path: withAssetVersion('./images/characters/cucumberboy.png'),
    display_order: 501,
    store_item_id: 'character-cucumberboy-01',
  },
  {
    character_code: 'char-cucumber-boy',
    skin_code: 'char-cucumber-boy-police',
    skin_name: '기동대 의무복무 오이소년',
    image_path: withAssetVersion('./images/skins/cucumberboy_police.png'),
    display_order: 502,
    store_item_id: 'skin-cucumberboy-01',
  },
  {
    character_code: 'char-cucumber-boy',
    skin_code: 'char-cucumber-boy-summer',
    skin_name: '여름 기동보이 오이소년',
    image_path: withAssetVersion('./images/skins/summerboy.png'),
    display_order: 503,
    store_item_id: 'skin-cucumberboy-02',
  },
  {
    character_code: 'char-cucumber-boy',
    skin_code: 'char-cucumber-boy-police-station',
    skin_name: '지구대 오이소년',
    image_path: withAssetVersion('./images/skins/policeboy.png'),
    display_order: 504,
    store_item_id: 'skin-cucumberboy-03',
  },
  {
    character_code: 'char-egg-potato',
    skin_code: 'char-egg-potato-basic',
    skin_name: '알감자 캐릭터',
    image_path: withAssetVersion('./images/characters/eggpotato.png'),
    display_order: 601,
    store_item_id: 'character-eggpotato-01',
  },
  {
    character_code: 'char-grilled-egg',
    skin_code: 'char-grilled-egg-trainer',
    skin_name: '구운계란 트레이너 스킨',
    image_path: withAssetVersion('./images/skins/grilledegg-PT.png'),
    display_order: 402,
    store_item_id: 'skin-grilledegg-01',
  },
  {
    character_code: 'char-cucumber',
    skin_code: 'char-cucumber-soldier',
    skin_name: '군인오이 스킨',
    image_path: withAssetVersion('./images/skins/cucumber-soldier.png'),
    display_order: 2,
    store_item_id: 'skin-cucumber-soldier-01',
  },
  {
    character_code: 'char-fat-avocado',
    skin_code: 'char-fat-avocado-cafe',
    skin_name: '아보카도 카페사장 스킨',
    image_path: withAssetVersion('./images/skins/avocado-cafe.png'),
    display_order: 302,
    store_item_id: 'skin-avocado-01',
  },
  {
    character_code: 'char-teto-carrot',
    skin_code: 'char-teto-carrot-rock',
    skin_name: '테토당근 락밴드 스킨',
    image_path: withAssetVersion('./images/skins/tetocarrot-rock.png'),
    display_order: 202,
    store_item_id: 'skin-tetocarrot-01',
  },
  {
    character_code: 'char-egg-potato',
    skin_code: 'char-egg-potato-hot',
    skin_name: '찐감자 스킨',
    image_path: withAssetVersion('./images/skins/potato-hot.png'),
    display_order: 602,
    store_item_id: 'skin-eggpotato-01',
  },
  {
    character_code: 'char-egg-potato',
    skin_code: 'char-egg-potato-police',
    skin_name: '경찰학교 알감자교수님 스킨',
    image_path: withAssetVersion('./images/skins/eggpotato-police.png'),
    display_order: 603,
    store_item_id: 'skin-eggpotato-02',
  },
  {
    character_code: 'char-tomato',
    skin_code: 'char-tomato-basic',
    skin_name: '방울토마토리토',
    image_path: withAssetVersion('./images/characters/tomato.png'),
    display_order: 701,
    store_item_id: 'character-tomato-01',
  },
  {
    character_code: 'char-tomato',
    skin_code: 'char-tomato-gang',
    skin_name: '방울토마(피아)토리토',
    image_path: withAssetVersion('./images/skins/tomato-gang.png'),
    display_order: 702,
    store_item_id: 'skin-tomato-01',
  },
  {
    character_code: 'char-tomato',
    skin_code: 'char-tomato-mexico',
    skin_name: '멕시코 방울토마토리토',
    image_path: withAssetVersion('./images/skins/tomato_mexico.png'),
    display_order: 703,
    store_item_id: 'skin-tomato-02',
  },
  {
    character_code: 'char-brocolli',
    skin_code: 'char-brocolli-basic',
    skin_name: '브로콜리 알바생',
    image_path: withAssetVersion('./images/characters/brocolli.png'),
    display_order: 801,
    store_item_id: 'character-brocolli-01',
  },
  {
    character_code: 'char-brocolli',
    skin_code: 'char-brocolli-convenience',
    skin_name: BROCCOLI_CONVENIENCE_SKIN_NAME,
    image_path: BROCCOLI_CONVENIENCE_SKIN_IMAGE,
    display_order: 802,
    store_item_id: 'skin-broccoli-convenience-01',
  },
  {
    character_code: 'char-paprika-girl',
    skin_code: 'char-paprika-girl-basic',
    skin_name: '파프리카걸',
    image_path: withAssetVersion('./images/characters/paprikagirl.png'),
    display_order: 901,
    store_item_id: 'character-paprikagirl-01',
  },
  {
    character_code: 'char-paprika-girl',
    skin_code: 'char-paprika-girl-cheerleader',
    skin_name: '치어리더 파프리카걸',
    image_path: withAssetVersion('./images/skins/paprikagirl-cheerleader.png'),
    display_order: 902,
    store_item_id: 'skin-paprikagirl-01',
  },

  {
    character_code: 'char-eggplant',
    skin_code: 'char-eggplant-basic',
    skin_name: '뒷골목 가지소년',
    image_path: withAssetVersion('./images/characters/eggplant.png'),
    display_order: 1001,
    store_item_id: 'character-eggplant-01',
  },
  ...(winterBoxLive ? WINTER_BOX_SKINS.map((skin, index) => ({
    character_code: skin.characterCode,
    skin_code: skin.code,
    skin_name: skin.label,
    image_path: skin.imagePath,
    display_order: 1101 + index,
    store_item_id: null,
    random_box_reward: true,
  })) : []),
];

export function getCharacterCatalogItemByCode(characterCode = '') {
  const safeCode = String(characterCode || '').trim();
  return (
    CHARACTER_CATALOG.find(
      (item) => String(item?.character_code || '').trim() === safeCode,
    ) || null
  );
}

export function getSkinCatalogItemBySkinCode(skinCode = '') {
  const safeCode = String(skinCode || '').trim();
  return (
    CHARACTER_SKIN_CATALOG.find(
      (item) => String(item?.skin_code || '').trim() === safeCode,
    ) || null
  );
}

export function getSkinParentRequirementBySkinCode(skinCode = '') {
  const skin = getSkinCatalogItemBySkinCode(skinCode);
  if (!skin) return null;

  const parentCharacter = getCharacterCatalogItemByCode(skin.character_code);
  if (!parentCharacter) return null;

  return {
    character_code: String(parentCharacter.character_code || '').trim(),
    character_name:
      String(parentCharacter.character_name || '').trim() || '기본 캐릭터',
    parent_store_item_id:
      String(parentCharacter.store_item_id || '').trim() || null,
  };
}

export function getSkinParentRequirementByStoreItemId(storeItemId = '') {
  const safeId = String(storeItemId || '').trim();

  const skin = CHARACTER_SKIN_CATALOG.find(
    (item) => String(item?.store_item_id || '').trim() === safeId,
  );

  if (!skin) return null;
  return getSkinParentRequirementBySkinCode(skin.skin_code);
}
