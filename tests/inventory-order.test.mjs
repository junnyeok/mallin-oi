import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
let user = {id:'u1', user_metadata:{other:'preserve'}};
let fail = false;
let updates = [];
const events = [];
globalThis.__orderClient = {auth:{
  async getUser() { return {data:{user}}; },
  async updateUser(payload) {
    updates.push(payload);
    if (fail) return {error:new Error('failed')};
    Object.assign(user.user_metadata,payload.data);
    return {};
  }
}};
globalThis.window = {dispatchEvent:event=>events.push(event)};
const source = (await readFile('assets/js/modules/inventory-order.js','utf8'))
 .replace("import { supabase } from './supabase-client.js';",'const supabase = globalThis.__orderClient;');
const {normalizeOrder,sortByItemOrder,mergeVisibleOrder,loadItemOrder,saveItemOrder,getItemOrder,appendItemOrderButton} = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
test('중복·잘못된 ID를 정리하고 새 품목은 기존 순서 뒤에 유지한다',()=>{
 assert.deepEqual(normalizeOrder(['a','a',null,'<script>','b']),['a','b']);
 const rows=[{id:'a'},{id:'b'},{id:'new'}];
 assert.deepEqual(sortByItemOrder(rows,['b','a']).map(x=>x.id),['b','a','new']);
 assert.deepEqual(rows.map(x=>x.id),['a','b','new']);
});
test('팝업에서 선택한 곡만 바꿔도 미선택 곡 순서를 보존한다',()=>{
 assert.deepEqual(mergeVisibleOrder(['a','off','b','c'],['c','a','b']),['c','off','a','b']);
 assert.deepEqual(mergeVisibleOrder([],['b','a']),['b','a']);
});
test('계정 설정에 저장·재조회하며 다른 설정과 장착·재생 상태를 변경하지 않는다',async()=>{
 await saveItemOrder('u1','bgm',['b','a']);
 assert.deepEqual(updates.at(-1),{data:{mallin_bgm_order_v1:['b','a']}});
 assert.equal(user.user_metadata.other,'preserve');
 assert.deepEqual(await loadItemOrder('u1','bgm'),['b','a']);
 assert.equal(events.at(-1).detail.type,'bgm');
 await saveItemOrder('u1','emoticon',['emo-basic-01']);
 assert.deepEqual(getItemOrder('u1','bgm'),['b','a']);
});
test('저장 실패는 성공 이벤트와 캐시 변경을 만들지 않는다',async()=>{
 const previous=events.length; fail=true;
 await assert.rejects(saveItemOrder('u1','bgm',['a','b']));
 assert.equal(events.length,previous);
 assert.deepEqual(getItemOrder('u1','bgm'),['b','a']);
 fail=false;
});
test('다른 계정의 순서를 저장할 수 없고 캐시가 섞이지 않는다',async()=>{
 await assert.rejects(saveItemOrder('u2','bgm',['a']));
 assert.deepEqual(getItemOrder('u2','bgm'),[]);
});
test('판매 종료된 BGM의 기존 순서 값만 제거하고 다른 곡은 유지한다',async()=>{
 user.user_metadata.mallin_bgm_order_v1=['b','mallin-oi-eggplant-01','a','bgm-eggplant-01'];
 assert.deepEqual(await loadItemOrder('u1','bgm'),['b','a']);
 assert.deepEqual(await saveItemOrder('u1','bgm',['b','a']),['b','a']);
 assert.deepEqual(user.user_metadata.mallin_bgm_order_v1,['b','a']);
 assert.deepEqual(user.user_metadata.mallin_emoticon_order_v1,['emo-basic-01']);
});


// Exercise pointer capture, cancellation and drop with the real event handlers.
function dragFixture({ vertical = false } = {}) {
 class Element extends EventTarget {
  constructor() {
   super(); this.dataset={}; this.children=[]; this.attributes={}; this.isConnected=true;
   this.style = { setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; } };
   const classes=new Set(); this.classList={add:(...v)=>v.forEach(x=>classes.add(x)),remove:(...v)=>v.forEach(x=>classes.delete(x)),contains:x=>classes.has(x)};
  }
  append(el) { this.children.push(el); el.parentElement=this; }
  setAttribute(k,v) { this.attributes[k]=v; }
  removeAttribute(k) { delete this.attributes[k]; }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  closest(selector) { return selector === '[data-order-item-id]' && this.dataset.orderItemId ? this : null; }
  cloneNode() { return new Element(); }
  remove() { this.isConnected=false; }
  getBoundingClientRect() { return this.rect || {left:0,top:100,right:100,bottom:200,width:100,height:100}; }
  setPointerCapture(id) { this.capture=id; }
  hasPointerCapture(id) { return this.capture===id; }
  releasePointerCapture() { this.capture=null; }
 }
 const body=new Element();
 globalThis.document={body,createElement:()=>new Element(),querySelector:()=>null};
 Object.assign(window,{addEventListener(){},removeEventListener(){},innerHeight:700,scrollBy(){}});
 globalThis.getComputedStyle=()=>({overflowY:'visible'});
 globalThis.requestAnimationFrame=()=>1;
 globalThis.cancelAnimationFrame=()=>{};
 const parent=new Element(); body.append(parent);
 const a=new Element(),b=new Element(); b.rect={left:110,top:100,right:210,bottom:200,width:100,height:100};
 parent.append(a);parent.append(b);b.dataset.orderItemId='b';
 const items = [{id:'a',label:'A'},{id:'b',label:'B'}];
 const rows = [a,b];
 if (vertical) {
  parent.scrollTop = 0;
  parent.rect = {left:0,top:80,right:100,bottom:530,width:100,height:450};
  b.rect = {left:0,top:210,right:100,bottom:280,width:100,height:70};
  for (const [id,top,height] of [['c',290,140],['d',440,60]]) {
   const row = new Element();
   row.dataset.orderItemId = id;
   row.rect = {left:0,top,right:100,bottom:top+height,width:100,height};
   parent.append(row);
   rows.push(row);
   items.push({id,label:id.toUpperCase()});
  }
 }
 document.elementFromPoint = (x, y) => parent.children.find(el => {
  const {left, right, top, bottom} = el.getBoundingClientRect();
  return x >= left && x <= right && y >= top && y <= bottom;
 });
 let saved=0;
 appendItemOrderButton(a,{userId:'u1',type:'bgm',itemId:'a',items,slideRows:vertical,onSaved:()=>saved++});
 const button=a.children[0];
 function event(type,x=20,y=140) {
  const e=new Event(type,{cancelable:true});
  Object.assign(e,{pointerId:1,isPrimary:true,button:0,clientX:x,clientY:y});return e;
 }
 return {a,b,rows,body,parent,button,event,saved:()=>saved};
}
test('짧게 탭하거나 길게 누르기 전에 빠르게 움직이면 카드를 들지 않는다', t => {
 t.mock.timers.enable({ apis: ['setTimeout'] });
 const f=dragFixture(),count=updates.length;
 f.button.onpointerdown(f.event('pointerdown'));
 f.button.dispatchEvent(f.event('pointerup'));
 f.button.onpointerdown(f.event('pointerdown'));
 f.button.dispatchEvent(f.event('pointermove',150));
 t.mock.timers.tick(300);
 assert.ok(!f.a.classList.contains('item-order-dragging'));
 assert.equal(f.button.capture, null);
 assert.equal(updates.length,count);
});
test('길게 누르면 카드가 들리고 손가락을 따라가며 취소하면 원래대로 돌아온다', t => {
 t.mock.timers.enable({ apis: ['setTimeout'] });
 const f=dragFixture(),count=updates.length;
 f.button.onpointerdown(f.event('pointerdown'));
 t.mock.timers.tick(299);
 assert.ok(!f.a.classList.contains('item-order-dragging'));
 f.button.dispatchEvent(f.event('pointermove',25));
 t.mock.timers.tick(1);
 assert.ok(f.a.classList.contains('item-order-dragging'));
 const ghost = f.body.children.find(el => el.classList.contains('item-order-ghost'));
 f.button.dispatchEvent(f.event('pointermove',150));
 assert.equal(ghost.style['--item-order-x'], '130px');
 assert.equal(ghost.style['--item-order-y'], '0px');
 assert.ok(f.b.classList.contains('item-order-drop-target'));
 f.button.dispatchEvent(f.event('pointercancel'));
 assert.equal(updates.length,count);
 assert.ok(!ghost.isConnected);
 assert.ok(!f.a.classList.contains('item-order-dragging'));
 assert.ok(!f.b.classList.contains('item-order-drop-target'));
});
test('길게 누른 뒤 다른 카드 위에서 놓으면 새 순서를 한 번 저장한다', async t => {
 t.mock.timers.enable({ apis: ['setTimeout'] });
 const f=dragFixture(),count=updates.length;
 f.button.onpointerdown(f.event('pointerdown'));
 t.mock.timers.tick(300);
 f.button.dispatchEvent(f.event('pointerup',150));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(updates.length,count+1);
 assert.deepEqual(updates.at(-1).data.mallin_bgm_order_v1,['b','a']);
 assert.equal(f.saved(),1);
 assert.ok(!f.a.classList.contains('item-order-dragging'));
 assert.equal(f.button.capture,null);
});
test('다른 카드 위를 지났어도 빈 공간에서 손을 떼면 저장하지 않는다', async t => {
 t.mock.timers.enable({ apis: ['setTimeout'] });
 const f = dragFixture(), count = updates.length;
 f.button.onpointerdown(f.event('pointerdown'));
 t.mock.timers.tick(300);
 f.button.dispatchEvent(f.event('pointermove', 150));
 assert.ok(f.b.classList.contains('item-order-drop-target'));
 f.button.dispatchEvent(f.event('pointerup', 300));
 await new Promise(resolve => setImmediate(resolve));
 assert.equal(updates.length, count);
 assert.ok(!f.b.classList.contains('item-order-drop-target'));
});
test('드롭 저장 실패는 목록을 재배치하지 않고 다시 드래그할 수 있다', async t => {
 t.mock.timers.enable({ apis: ['setTimeout'] });
 const f=dragFixture();fail=true;
 f.button.onpointerdown(f.event('pointerdown'));
 t.mock.timers.tick(300);
 f.button.dispatchEvent(f.event('pointermove',150));
 f.button.dispatchEvent(f.event('pointerup',150));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.saved(),0);
 assert.equal(f.parent.children[0],f.a);
 fail=false;
 f.button.onpointerdown(f.event('pointerdown'));
 assert.equal(f.button.capture,1);
 f.button.dispatchEvent(f.event('pointercancel'));
});


test('BGM 팝업에서 드래그 중 높이가 다른 주변 카드도 이동하고 되돌아온다', t => {
 t.mock.timers.enable({ apis: ['setTimeout'] });
 const f=dragFixture({vertical:true}),count=updates.length;
 const shifts=()=>f.rows.map(row=>row.style['--item-order-shift']);
 f.button.onpointerdown(f.event('pointerdown'));
 t.mock.timers.tick(300);
 assert.ok(f.parent.classList.contains('item-order-sliding'));
 f.button.dispatchEvent(f.event('pointermove',20,355));
 assert.deepEqual(shifts(),['230px','-110px','-110px','0px']);
 assert.deepEqual(f.parent.children.map(row=>row.dataset.orderItemId),['a','b','c','d']);
 assert.equal(updates.length,count);
 f.button.dispatchEvent(f.event('pointermove',20,240));
 assert.deepEqual(shifts(),['80px','-110px','0px','0px']);
 f.button.dispatchEvent(f.event('pointercancel'));
 assert.deepEqual(shifts(),[undefined,undefined,undefined,undefined]);
 assert.ok(!f.parent.classList.contains('item-order-sliding'));
 assert.equal(updates.length,count);
});

test('BGM 팝업은 손을 뗄 때만 저장하고 저장이 완료될 때까지 이동한 위치를 유지한다', async t => {
 t.mock.timers.enable({ apis: ['setTimeout'] });
 const f=dragFixture({vertical:true}),count=updates.length;
 const updateUser=globalThis.__orderClient.auth.updateUser;
 let completeSave;
 globalThis.__orderClient.auth.updateUser=async payload=>{
  await new Promise(resolve=>{ completeSave=resolve; });
  return updateUser(payload);
 };
 try {
  f.button.onpointerdown(f.event('pointerdown'));
  t.mock.timers.tick(300);
  f.button.dispatchEvent(f.event('pointermove',20,355));
  assert.equal(updates.length,count);
  f.button.dispatchEvent(f.event('pointerup',20,355));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(typeof completeSave,'function');
  assert.equal(f.a.style['--item-order-shift'],'230px');
  assert.equal(f.b.style['--item-order-shift'],'-110px');
  assert.ok(f.parent.classList.contains('item-order-sliding'));
  completeSave();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(updates.length,count+1);
  assert.deepEqual(updates.at(-1).data.mallin_bgm_order_v1,['b','c','a','d']);
  assert.equal(f.saved(),1);
  assert.ok(!f.parent.classList.contains('item-order-sliding'));
  assert.ok(f.rows.every(row=>row.style['--item-order-shift']===undefined));
 } finally {
  globalThis.__orderClient.auth.updateUser=updateUser;
 }
});
