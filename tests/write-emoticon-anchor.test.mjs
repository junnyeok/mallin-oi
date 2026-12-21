import test from 'node:test';
import assert from 'node:assert/strict';
import { getPickerGeometry, rectsOverlap } from '../assets/js/modules/write-emoticon-anchor.js';

const initial = { editorTop: 100, editorBottom: 700, caretTop: 180 };

test('본문 커서 줄 오른쪽 버튼 바로 아래에 선택창을 배치한다', () => {
  const result = getPickerGeometry(initial);
  assert.equal(result.buttonTop, 180);
  assert.equal(result.panelTop, 230);
  assert.equal(result.panelHeight, 320);
  assert.equal(result.panelClipTop, 0);
  assert.equal(result.panelVisible, true);
});

test('페이지 스크롤 시 선택창과 버튼이 같은 거리만큼 이동한다', () => {
  const before = getPickerGeometry(initial);
  for (const delta of [-400, 150, 500, 900]) {
    const after = getPickerGeometry({
      editorTop: initial.editorTop - delta,
      editorBottom: initial.editorBottom - delta,
      caretTop: initial.caretTop - delta,
    });
    assert.equal(after.buttonTop, before.buttonTop - delta);
    assert.equal(after.panelTop, before.panelTop - delta);
    assert.equal(after.panelTop - after.buttonTop, 50);
    assert.equal(after.panelHeight, before.panelHeight);
    assert.equal(after.panelVisible, true);
  }
});

test('모바일 키보드가 열리거나 보이는 화면이 이동해도 선택창의 상대 위치와 높이가 유지된다', () => {
  const editor = { editorTop: 250, editorBottom: 570, caretTop: 375 };
  const before = getPickerGeometry({ ...editor, viewportTop: 0, viewportBottom: 844 });
  assert.equal(before.panelTop, 425);
  assert.equal(before.panelHeight, 137);
  for (const [viewportTop, viewportBottom] of [[0, 550], [200, 500], [400, 700]]) {
    const result = getPickerGeometry({ ...editor, viewportTop, viewportBottom });
    assert.deepEqual(result, before);
  }
});

test('본문 자체를 스크롤해도 커서 줄과 버튼 아래 선택창이 함께 이동한다', () => {
  const first = getPickerGeometry({ editorTop: 100, editorBottom: 420, caretTop: 240 });
  const second = getPickerGeometry({ editorTop: 100, editorBottom: 420, caretTop: 160 });
  assert.equal(second.buttonTop, first.buttonTop - 80);
  assert.equal(second.panelTop, first.panelTop - 80);
  assert.equal(second.panelHeight, first.panelHeight + 80);
  assert.ok(second.panelTop + second.panelHeight <= 412);
});

test('커서가 본문의 위쪽으로 스크롤되면 선택창도 따라가며 본문 경계에서 잘린다', () => {
  const base = { editorTop: 80, editorBottom: 560 };
  const result = getPickerGeometry({ ...base, caretTop: -50 });
  assert.equal(result.buttonTop, -50);
  assert.equal(result.caretVisible, false);
  assert.equal(result.panelTop, 0);
  assert.equal(result.panelClipTop, 88);
  assert.equal(result.panelVisible, true);

  const pastTop = getPickerGeometry({ ...base, caretTop: -400 });
  assert.equal(pastTop.panelVisible, false);

  const returned = getPickerGeometry({ ...base, caretTop: 120 });
  assert.equal(returned.caretVisible, true);
  assert.equal(returned.panelTop, 170);
  assert.equal(returned.panelClipTop, 0);
  assert.equal(returned.panelVisible, true);
});

test('본문의 하단에 가까워져도 선택창이 버튼 위쪽이나 업로드 칸으로 이동하지 않는다', () => {
  for (const caretTop of [384, 417, 430]) {
    const result = getPickerGeometry({ editorTop: 100, editorBottom: 420, caretTop });
    assert.equal(result.panelTop, result.buttonTop + 50);
    assert.equal(result.panelHeight, 0);
    assert.equal(result.panelVisible, false);
    if (result.caretVisible) assert.ok(result.buttonTop + 44 <= 412);
  }
  const scrolled = getPickerGeometry({ editorTop: 100, editorBottom: 420, caretTop: 114 });
  assert.equal(scrolled.panelTop, 164);
  assert.equal(scrolled.panelHeight, 248);
  assert.equal(scrolled.panelVisible, true);
});

test('실제 버튼 높이가 달라도 선택창과 버튼 사이에는 6px 간격을 유지한다', () => {
  const result = getPickerGeometry({ ...initial, buttonHeight: 46 });
  assert.equal(result.panelTop - result.buttonTop - 46, 6);
});

test('글자 영역이 버튼과 실제 겹칠 때만 반투명 처리 대상으로 판단한다', () => {
  const button = { left: 260, right: 304, top: 120, bottom: 164 };
  assert.equal(rectsOverlap({ left: 240, right: 280, top: 124, bottom: 148, width: 40, height: 24 }, button), true);
  assert.equal(rectsOverlap({ left: 20, right: 250, top: 124, bottom: 148, width: 230, height: 24 }, button), false);
  assert.equal(rectsOverlap({ left: 240, right: 280, top: 90, bottom: 114, width: 40, height: 24 }, button), false);
  assert.equal(rectsOverlap({ left: 280, right: 280, top: 124, bottom: 148, width: 0, height: 24 }, button), false);
});
