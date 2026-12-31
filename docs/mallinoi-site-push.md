# 말린오이닷컴 시스템 알림

말린오이닷컴 알림 목록에 새로 추가되는 읽지 않은 알림은 연결된 기기로 푸시를 보낸다. 새 상품 알림은 상품명과 가격을 표시하고 누르면 상품 페이지를 연다. 공개 글의 좋아요·참신해요 알림은 게시글 제목을, 댓글·답글 알림은 가장 최근 댓글 내용을 표시한다. 미리보기는 80자 이내이며 비밀글은 ‘앱에서 내용을 확인해줘.’로 표시한다. 운영 공지 등 공통 경로가 없는 알림을 누르면 앱 안 알림 목록을 연다.

같은 사람의 같은 게시물에 같은 종류의 활동이 들어오면 첫 알림부터 75초 동안 함께 묶는다. 작업 서버는 1분마다 발송한다. 발송 전에 읽거나 삭제한 알림은 집계에서 제외한다. 휴대폰에서 게시물 알림을 열면 해당 묶음을 읽음 처리하고, 댓글 알림은 묶음에서 아직 남아 있는 최신 댓글이나 답글을, 좋아요·참신해요 알림은 해당 반응을 누른 회원 목록을 연다. 읽은 알림은 전체 알림 기록에서 확인할 수 있다.

iOS와 Android 13 이상은 운영체제 알림 허용 창을 초기 한 번 표시한다. Android 12 이하는 앱 알림의 기본 시스템 설정을 따른다. 거절했거나 나중에 끄면 휴대폰 설정에서 다시 켤 수 있다. Android에서는 알림 권한과 별개로 사이트에서 처음 로그인했을 때 **알림 연결**을 눌러야 한다. 계정 연결은 현재 로그인한 회원과 Android 앱 설치를 안전하게 연결하기 위한 단계다. 다른 계정으로 로그인한 경우에는 해당 계정을 연결한다. Chrome Custom Tabs에서 WebView로 업데이트하면 이전 브라우저 계정의 설치 알림을 해제하고 새 앱에서 로그인·연결한 계정을 사용한다. 플랫폼의 알림 권한과 앱을 강제 종료했을 때의 동작은 운영체제가 제어한다. Android 앱 내부 WebView의 표시 상태로 앱 사용 중 시스템 알림을 생략하고, 백그라운드나 잠금 화면에서 알림을 표시한다.

## 로컬 확인

- 웹과 서버 흐름은 `node --test tests/mallinoi-push-web.test.mjs tests/mallinoi-push-service.test.mjs`로 확인한다.
- DB 흐름은 테스트용 PGlite를 사용해 `PGLITE_MODULE_PATH=/absolute/path/to/pglite/dist/index.js node --test tests/mallinoi-native-push.test.mjs`로 확인한다. 이 테스트는 운영 DB에 연결하지 않는다.
- 새 앱 빌드에는 실제 배포에 맞춘 버전 및 빌드 번호가 필요하다. Android는 Firebase 값이 없으면 로컬 앱의 나머지 기능을 사용할 수 있다.

## 운영에서 켜는 순서

1. Apple Developer에서 `com.mallinoi.site` App ID의 Push Notifications 기능을 켠다. 배포 프로비저닝에 `aps-environment=production`이 있는지 확인한다. APNs 인증 키는 운영 서버에 저장한다.
2. Firebase에서 `com.mallinoi.site` Android 앱을 등록하고 FCM HTTP v1을 사용한다. Android 빌드에 공개 클라이언트 설정 `MALLINOI_FIREBASE_APP_ID`, `MALLINOI_FIREBASE_PROJECT_ID`, `MALLINOI_FIREBASE_SENDER_ID`, `MALLINOI_FIREBASE_API_KEY`를 제공한다. 같은 값은 Gradle 속성 `mallinoiFirebaseAppId`, `mallinoiFirebaseProjectId`, `mallinoiFirebaseSenderId`, `mallinoiFirebaseApiKey`로 설정할 수 있다. 서비스 계정의 비공개 키는 앱에 포함하지 않는다.
3. Supabase에 `mallinoi-site-push` Edge Function을 배포한다. 환경 비밀값으로 `MALLINOI_SITE_PUSH_WORKER_SECRET`, `MALLINOI_APNS_TEAM_ID`, `MALLINOI_APNS_KEY_ID`, `MALLINOI_APNS_PRIVATE_KEY`, `MALLINOI_FCM_PROJECT_ID`, `MALLINOI_FCM_CLIENT_EMAIL`, `MALLINOI_FCM_PRIVATE_KEY`를 등록한다. 스케줄러 인증에 쓰는 값은 무작위 32바이트 이상으로 생성한다. 비공개 키와 인증값은 소스 또는 앱에 포함하지 않는다.
4. 운영 Supabase에는 요청한 두 마이그레이션 `20261129000000_mallinoi_native_push.sql`, `20261129001000_mallinoi_native_push_worker.sql`만 순서대로 적용한다. Supabase Vault에 `mallinoi_site_push_worker_url`로 프로젝트의 Edge Function URL을, `mallinoi_site_push_worker_secret`으로 3단계와 같은 비밀값을 등록한다. 두 항목을 모두 설정해야 스케줄러가 전송을 시작한다.
5. 사이트를 배포하고 iOS와 Android 새 빌드를 테스트한다. 먼저 허용·거절, 시스템 설정에서 재허용, 앱이 열린 상태, 백그라운드 수신, 게시물·단일 댓글·Q&A 이동, 같은 댓글·반응 묶음, 로그아웃과 계정 전환을 승인된 실기기와 테스트 계정으로 확인한다. 스토어 심사 전에 Apple App Privacy와 Google Play Data safety의 기기 식별자 항목을 실제 데이터 처리에 맞게 대조한다.

## 기존 운영 환경의 알림 유형 확대

업데이트한 `mallinoi-site-push` Edge Function을 먼저 배포하고 `20261202020000_mallinoi_push_all_notifications.sql`만 적용한다. 기존 스케줄러를 사용하며 적용 이후에 생성된 알림부터 발송한다. 상품 링크는 기존 iOS·Android 푸시 경로에서 지원한다.

## 게시물 알림의 읽음 및 이동 반영

기존 운영 환경에 `20261231090000_mallinoi_post_push_receipts.sql`을 적용하고, 사이트를 배포한 뒤 `mallinoi-site-push` Edge Function을 배포한다. 이 순서로 배포하면 새 알림 주소가 전달되기 전에 사이트에서 읽음 처리 요청을 받을 수 있다. iOS와 Android의 기존 설치 앱이 게시물 주소의 쿼리를 그대로 전달하므로 이 변경에 새 앱 빌드는 필요 없다.

이미 발송된 댓글 알림은 주소에 정확한 댓글 ID가 있을 때 해당 댓글을 표시하면서 일치하는 알림을 읽음 처리한다. 기존 좋아요·참신해요 알림의 주소는 게시물만 가리키므로 같은 게시물의 다른 알림에 영향을 주지 않는다.
