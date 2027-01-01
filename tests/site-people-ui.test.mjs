import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { renderListPagination } from '../assets/js/modules/list-pagination.js';
const source=fs.readFileSync('assets/js/modules/community-members.js','utf8').replace(/^import [\s\S]*?;\n/gm,'').replace(/^export (?=(?:async )?function )/gm,'');
class Element {
  constructor(){this.style={values:{},setProperty(key,value){this.values[key]=value;}};this.dataset={};this.children=[];this.attrs={};this.hidden=false;this.textContent='';this.classList={add(){}};}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  setAttribute(key,value){this.attrs[key]=value;}
  addEventListener(){}
  insertAdjacentHTML(where,html){this.effectHtml=html;}
}
async function run({view='today',data,error,signOut=false,display='photo',search=''}){
 const root=new Element();root.isConnected=true;
 const state={root,view,display,search,page:1,request:0,historyUrls:[]};
 for(const key of ['refresh','submit','status','grid','message','pagination','totalLabel','total','guestNote','form'])state[key]=new Element();
 state.pagination.ownerDocument={createElement(tag){return Object.assign(new Element(), {tagName:tag.toUpperCase()});}};
 state.total.textContent='99';state.guestNote.hidden=false;
 let authHandler;
 const context={renderListPagination,syncListSwipe:(_list, options)=>{state.swipe=options;},
 history:{pushState:(_state,_unused,url)=>state.historyUrls.push(url),replaceState:(_state,_unused,url)=>state.historyUrls.push(url)},
 getProfileBackgroundByItemId:id=>id?{itemId:id,pcImagePath:'/background.png',mobileImagePath:'/background-mobile.png'}:null,getProfileFrameByItemId:id=>id?{pcImagePath:'/frame.png',mobileImagePath:'/frame-mobile.png'}:null,getCharacterEffectRenderMeta:id=>id?{itemId:id}:null,renderCharacterEffectHtml:effect=>'<effect>'+effect.itemId+'</effect>',cleanupCharacterEffects:()=>{},prepareCharacterEffects:()=>{},supabase:{auth:{onAuthStateChange:fn=>{authHandler=fn;}}},window:{location:{href:'https://mallin-oi.com/community-members.html?view='+view,origin:'https://mallin-oi.com'}},document:{querySelector:()=>root,body:{dataset:{page:'community-members'}},createElement:()=>new Element()},URL,console:{warn(){}},loadSitePeople:async(options)=>{if(error)throw error;return typeof data==='function'? data(options):data;},state};
 await vm.runInNewContext(source+';states.set(state.root,state);loadPage(state);',context);
 if(signOut){
   const start=source.indexOf('    supabase.auth.onAuthStateChange(');
   const end=source.indexOf("    window.addEventListener('auth-changed'",start);
   vm.runInNewContext(source.slice(start,end),context);
   authHandler('SIGNED_OUT');
 }
 assert.equal(root.attrs['aria-busy'],'false');
 assert.equal(state.refresh.disabled,false);
 return state;
}
test('directory UI gates identities, clears stale counts, handles errors and renders safe profiles', async()=>{
 for(const access of ['login_required','admin_required']){
  const state=await run({data:{access,total:0}});
  assert.equal(state.total.textContent,'—');assert.equal(state.totalLabel.textContent,'금일 방문');assert.equal(state.guestNote.hidden,true);assert.equal(state.form.hidden,true);
 }
 for(const view of ['members','today']){
  const state=await run({view,error:new Error('offline')});
  assert.equal(state.total.textContent,'—');assert.equal(state.totalLabel.textContent,view==='today'?'금일 방문':'회원');assert.equal(state.guestNote.hidden,true);assert.equal(state.message.children[1].textContent,'다시 불러오기');
 }
 const empty=await run({view:'members',data:{access:'allowed',items:[],total:0,memberCount:43}});
 assert.equal(empty.total.textContent,'43');assert.equal(empty.guestNote.hidden,true);
 const allowed=await run({data:{access:'allowed',items:[{user_id:'id&1',nickname:'<script>',avatar_url:'javascript:alert(1)'}],total:1,todayVisitCount:3,guestCount:2,date:'2026-11-17'}});
 assert.equal(allowed.total.textContent,'3');assert.equal(allowed.guestNote.hidden,false);assert.match(allowed.guestNote.textContent,/비로그인 방문 2명/);
 const signedOut=await run({signOut:true,data:{access:'allowed',items:[{user_id:'one',nickname:'방문회원'}],total:1,guestCount:2}});
 assert.equal(signedOut.grid.children.length,0);assert.equal(signedOut.total.textContent,'—');assert.equal(signedOut.form.hidden,true);
 const link=allowed.grid.children[0].children[0];assert.equal(link.href,'./profile.html?user=id%261');assert.equal(link.children[0].src,'./images/logo-home.png');assert.equal(link.children[1].textContent,'<script>');
});

test('decorated cards use portrait backgrounds with the equipped character, frame and animated effect',async()=>{
 const state=await run({view:'members',display:'character',data:{access:'allowed',items:[{user_id:'one',nickname:'꾸민 회원',character_image_url:'/skin.png',background_item_id:'BG-06',frame_item_id:'BF-01',effect_item_id:'cha-fall-01'}],total:1}});
 const scene=state.grid.children[0].children[0].children[0];
 assert.equal(scene.className,'people-card__scene');
 assert.equal(scene.style.values['--people-frame'],'url("/frame.png")');
 assert.equal(scene.children[0].dataset.backgroundItemId,'BG-06');
 assert.equal(scene.children[0].style.values['--people-background'],'url("/background-mobile.png")');
 assert.equal(scene.children[1].children[0].src,'https://mallin-oi.com/skin.png');
 assert.match(scene.children[1].effectHtml,/cha-fall-01/);
});

test('character cards size the visible artwork and align its feet using the transparent margins', () => {
  const width = 80;
  const height = 160;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let row = 30; row < 130; row += 1) pixels[row * width * 4 + 3] = 255;
  let samples = 0;
  const images = [
    './images/skins/demo.png',
    './images/skins/demo.png',
    'https://example.test/skins/demo.png',
    './images/skins/tall-demo.png?v=profile',
    './images/skins/winter-demo.png',
  ].map(src => {
    const image = new Element();
    image.src = new URL(src, 'https://mallin-oi.com').href;
    image.naturalWidth = width;
    image.naturalHeight = height;
    return image;
  });
  vm.runInNewContext(source + ';images.forEach(fitCardCharacter);', {
    URL,
    images,
    CHARACTER_SKIN_CATALOG: [{ character_code: 'char-brocolli', image_path: './images/skins/tall-demo.png?v=catalog' }],
    WINTER_BOX_SKINS: [{ characterCode: 'char-cucumber-girl', imagePath: './images/skins/winter-demo.png' }],
    window: { location: new URL('https://mallin-oi.com/community-members.html') },
    document: { createElement: () => ({ getContext: () => ({
      drawImage() {},
      getImageData() { samples += 1; return { data: pixels }; },
    }) }) },
  });
  assert.equal(samples, 3);
  for (const image of images.slice(0, 2)) {
    assert.equal(image.style.values['--people-character-height'], '136%');
    assert.equal(image.style.values['--people-character-bottom'], '-25.5%');
  }
  assert.deepEqual(images[2].style.values, {});
  for (const image of images.slice(3)) {
    assert.equal(image.style.values['--people-character-height'], '160%');
    assert.equal(image.style.values['--people-character-bottom'], '-30%');
  }
});

test('member page links retain their filters and switch groups after five pages', async () => {
 const state=await run({view:'members',display:'photo',data:{access:'allowed',items:[{user_id:'one'}],total:150}});
 const [previous, pages, next] = state.pagination.children;
 assert.equal(previous.disabled, true);
 assert.deepEqual(pages.children.map((page) => page.textContent), ['1','2','3','4','5']);
 assert.equal(pages.children[0].attrs['aria-current'], 'page');
 const url = new URL(next.href, 'https://mallin-oi.com');
 assert.equal(url.searchParams.get('view'), 'members');
 assert.equal(url.searchParams.get('cards'), 'photo');
 assert.equal(url.searchParams.get('page'), '6');
});


test('member swipe previews and opens the adjacent page while retaining search and display', async () => {
 const people=Array.from({length:55},(_,index)=>({user_id:String(index+1),nickname:'오이 '+(index+1)}));
 const state=await run({
  view:'members',search:'오이',display:'photo',
  data:({offset,limit})=>({access:'allowed',items:people.slice(offset,offset+limit),total:people.length}),
 });
 const preview=new Element();
 state.swipe.renderPreview(2,preview);
 assert.equal(preview.children[0].children[0].href,'./profile.html?user=25');

 await state.swipe.onPageChange(2);
 assert.equal(state.page,2);
 assert.equal(state.items[0].user_id,'25');
 const address=new URL(state.historyUrls.at(-1),'https://mallin-oi.com');
 assert.equal(address.searchParams.get('q'),'오이');
 assert.equal(address.searchParams.get('cards'),'photo');
 assert.equal(address.searchParams.get('page'),'2');
 state.swipe.renderPreview(1,preview);
 assert.equal(preview.children[0].children[0].href,'./profile.html?user=1');
 state.swipe.renderPreview(3,preview);
 assert.equal(preview.children[0].children[0].href,'./profile.html?user=49');

 await state.swipe.onPageChange(1);
 assert.equal(state.page,1);
 assert.equal(state.items[0].user_id,'1');
});
