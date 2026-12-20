import test from 'node:test';
import assert from 'node:assert/strict';
import { getPickerGeometry, rectsOverlap } from '../assets/js/modules/write-emoticon-anchor.js';

test('본문 커서 줄 오른쪽 버튼과 그 아래 선택창을 배치한다', () => {
 const result = getPickerGeometry({editorTop:100,editorBottom:700,caretTop:180,caretBottom:204,viewportTop:0,viewportBottom:844});
 assert.equal(result.buttonTop,180);
 assert.ok(result.panelTop >= result.buttonTop+44);
 assert.ok(result.panelTop > 204);
 assert.ok(result.panelTop+result.panelHeight <= 692);
});
test('키보드로 줄어든 보이는 화면을 넘어 선택창이 늘어나지 않는다', () => {
 const result = getPickerGeometry({editorTop:-100,editorBottom:600,caretTop:70,caretBottom:94,viewportTop:40,viewportBottom:330});
 assert.ok(result.buttonTop>=48);
 assert.ok(result.panelHeight>0);
 assert.ok(result.panelTop+result.panelHeight<=322);
});
test('본문 내부 스크롤로 커서가 가려지면 버튼을 다른 줄로 옮기지 않고 숨긴다', () => {
 const result = getPickerGeometry({editorTop:80,editorBottom:560,caretTop:-50,caretBottom:-26,viewportTop:0,viewportBottom:844});
 assert.equal(result.buttonTop,-50);
 assert.equal(result.caretVisible,false);
 assert.equal(result.panelTop, 130);
 assert.equal(result.panelHeight, 320);
});

test('페이지 스크롤 중 선택창은 커서를 따라가고 화면 가장자리에서 멈춘다', () => {
 const initial = {editorTop:100,editorBottom:700,caretTop:180,caretBottom:204,viewportTop:0,viewportBottom:844};
 const before = getPickerGeometry(initial);
 for (const [delta, panelTop, panelHeight] of [[-400, 516, 320], [150, 80, 320], [500, 8, 184]]) {
  const scrolled = {...initial, editorTop:initial.editorTop-delta, editorBottom:initial.editorBottom-delta,
   caretTop:initial.caretTop-delta, caretBottom:initial.caretBottom-delta};
  const after = getPickerGeometry(scrolled);
  assert.equal(after.buttonTop-scrolled.editorTop,before.buttonTop-initial.editorTop);
  assert.equal(after.panelTop, panelTop);
  assert.equal(after.panelHeight, panelHeight);
  assert.ok(after.panelTop >= scrolled.editorTop + 8);
  assert.ok(after.panelTop + after.panelHeight <= scrolled.editorBottom - 8);
  assert.equal(after.panelVisible, true);
  assert.equal(after.caretVisible,true);
 }
});
test('모바일 키보드로 보이는 영역이 이동하면 선택창 전체가 그 안에서 보인다', () => {
 for (const [viewportTop, panelTop, panelHeight] of [[0,108,184],[200,208,284],[400,408,284]]) {
  const result = getPickerGeometry({editorTop:100,editorBottom:700,caretTop:180,caretBottom:204,viewportTop,viewportBottom:viewportTop+300});
  assert.equal(result.buttonTop,180);
  assert.equal(result.panelTop, panelTop);
  assert.equal(result.panelHeight, panelHeight);
  assert.equal(result.panelVisible, true);
 }
});
test('본문 하단 커서에서 선택창을 열어도 높이가 유지된다', () => {
 for (const caretBottom of [554, 900]) {
  const result = getPickerGeometry({editorTop:80,editorBottom:560,caretTop:530,caretBottom,viewportTop:0,viewportBottom:600});
  assert.equal(result.buttonTop,516);
  assert.equal(result.panelTop,232);
  assert.equal(result.panelHeight,320);
 }
});
test('본문 내부 스크롤 후 다시 보이는 커서 줄에 버튼을 복원한다', () => {
 const base = {editorTop:80,editorBottom:560,caretBottom:600,viewportTop:0,viewportBottom:844};
 assert.equal(getPickerGeometry({...base,caretTop:576}).caretVisible,false);
 const visible = getPickerGeometry({...base,caretTop:120,caretBottom:144});
 assert.equal(visible.caretVisible,true);
 assert.equal(visible.buttonTop,120);
});

test('글자 영역이 버튼과 실제 겹칠 때만 반투명 처리 대상으로 판단한다', () => {
 const button = {left:260,right:304,top:120,bottom:164};
 assert.equal(rectsOverlap({left:240,right:280,top:124,bottom:148,width:40,height:24},button),true);
 assert.equal(rectsOverlap({left:20,right:250,top:124,bottom:148,width:230,height:24},button),false);
 assert.equal(rectsOverlap({left:240,right:280,top:90,bottom:114,width:40,height:24},button),false);
 assert.equal(rectsOverlap({left:280,right:280,top:124,bottom:148,width:0,height:24},button),false);
});


test('본문 하단이 화면 중간에 보일 때도 선택창은 업로드 칸을 침범하지 않는다', () => {
  const result = getPickerGeometry({editorTop:-80,editorBottom:240,caretTop:214,caretBottom:238,viewportTop:0,viewportBottom:500});
  assert.equal(result.panelTop,8);
  assert.equal(result.panelHeight,224);
  assert.equal(result.panelVisible,true);
  assert.ok(result.panelTop + result.panelHeight <= 232);
  assert.ok(result.buttonTop + 44 <= 240);
});

test('본문이 거의 가려지면 선택창의 위치를 유지한 채 보이기만 잠시 중단한다', () => {
  for (const [editorTop,editorBottom] of [[-280,40],[-400,-80],[900,1220]]) {
    const result = getPickerGeometry({editorTop,editorBottom,caretTop:editorTop+20,caretBottom:editorTop+44,viewportTop:0,viewportBottom:844});
    assert.equal(result.panelVisible,false);
    assert.ok(result.panelHeight < 90);
  }
  const returned = getPickerGeometry({editorTop:20,editorBottom:340,caretTop:292,caretBottom:316,viewportTop:0,viewportBottom:844});
  assert.equal(returned.panelVisible,true);
  assert.equal(returned.panelTop,28);
  assert.equal(returned.panelHeight,304);
});
