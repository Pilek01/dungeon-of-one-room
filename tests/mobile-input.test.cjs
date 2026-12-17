const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const game = fs.readFileSync(require.resolve('../game.js'),'utf8');

// Exercise the actual coordinator without shipping test hooks into the game.
function fixture() {
  const handlers = {};
  const listen = (type,fn) => { handlers[type]=fn; };
  const button = {
    id:'mbtnRight', addEventListener(){}, contains:node=>node===button, focus(){},
    getClientRects:()=>[{}], closest:()=>button, classList:{add(){},remove(){}}
  };
  const canvas = {
    ...button,id:'game',closest:()=>canvas,contains:node=>node===canvas,
    getBoundingClientRect:()=>({left:10,top:20,width:360,height:360})
  };
  const calls=[];
  const state={player:{x:4,y:4},roomIndex:2,phase:'playing'};
  let front=canvas;
  const context={
    CANVAS_SIZE:144,TILE:16,MOBILE_TOUCH_DEADZONE_TILES:.6,
    canvas, state, mobileUi:{active:true,boardTap:true},
    window:{addEventListener:listen}, document:{addEventListener:listen,
      elementFromPoint:()=>front,querySelector:()=>null,getElementById:()=>button},
    mobileControlsEl:button,mobileDetailsButtonEl:button,mobileMenuButtonEl:button,
    isScreenOverlayVisible:()=>false,isTurnInputLocked:()=>state.locked,
    ensureAudio(){},tryMove:(...args)=>calls.push(args),tryUseDashSkill:(...args)=>calls.push(['dash',...args])
  };
  const start=game.indexOf('  function getMobileTouchDirection(');
  const end=game.indexOf('  const dispatchCanonicalMobileKey',start);
  assert.ok(start>0 && end>start);
  vm.runInNewContext(game.slice(start,end),context);
  function emit(type,overrides={}) {
    handlers[type]({target:front,pointerType:'touch',pointerId:1,isPrimary:true,button:0,
      clientX:230,clientY:200,preventDefault(){},stopImmediatePropagation(){},...overrides});
  }
  return {emit,state,calls,context,front:target=>{front=target},button,canvas};
}
test('direction is relative to the hero in logical tiles, not HD backing pixels',()=>{
  const {context}=fixture();
  const direction=(x,y)=>context.getMobileTouchDirection(190+x,200+y);
  assert.equal(direction(23,23),null);
  assert.equal(direction(24,0).dx,1);
  assert.equal(direction(-40,10).dx,-1);
  assert.equal(direction(0,40).dy,1);
  assert.equal(direction(20,-40).dy,-1);
});
test('one owner, no action until release and no second action on a duplicate release',()=>{
  const {emit,calls,state}=fixture();
  emit('pointerdown');emit('pointerdown',{pointerId:2,isPrimary:false});emit('pointerup',{pointerId:2});
  assert.equal(calls.length,0);
  emit('pointerup');emit('pointerup');
  assert.deepEqual(calls,[[1,0]]);
  state.dashAimActive=true;emit('pointerdown');emit('pointerup');
  assert.deepEqual(calls[1],['dash',1,0]);
});
test('cancelled gestures, changed rooms, locked turns and stale captures cannot execute',()=>{
  const {emit,state,calls,front,button,canvas}=fixture();
  for(const name of ['pointercancel','lostpointercapture','blur','resize','pagehide','orientationchange','visibilitychange']) {
    emit('pointerdown');emit(name);emit('pointerup');
  }
  emit('pointerdown');emit('pointermove',{clientX:243});emit('pointerup');
  emit('pointerdown');state.roomIndex++;emit('pointerup');
  state.locked=true;emit('pointerdown');state.locked=false;emit('pointerup');
  front(button);emit('pointerdown');front(canvas);emit('pointermove',{target:button});front(button);emit('pointerup');
  assert.equal(calls.length,0);
  emit('pointerdown');emit('pointerup');assert.equal(calls.length,1);
});

test('a zero-detail touch click cannot repeat a release or activate the next dialog',()=>{
  const {emit,calls,front,button}=fixture();
  front(button);
  for(const cancelled of [false,true]) {
    emit('pointerdown');
    emit(cancelled?'pointercancel':'pointerup');
    let stopped=false;
    emit('click',{detail:0,stopImmediatePropagation(){stopped=true;}});
    assert.equal(stopped,true);
  }
  assert.deepEqual(calls,[[1,0]]);
  emit('pointerdown');emit('pointerup');
  // No compatibility click arrived. A keyboard click must still get through.
  emit('click',{pointerId:-1,pointerType:'',detail:0,stopImmediatePropagation(){assert.fail('keyboard click blocked');}});
});
