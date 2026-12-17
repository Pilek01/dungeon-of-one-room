// Run from the repository root. Read-only static resources, isolated local browser contexts.
// node scripts/mobile-audit.mjs [--check | --continue | --gestures --extended | --preview | --surfaces --exercise [--only=journey] | --full | --all]
// Default: layout matrix. --gestures and --surfaces instrument the in-memory game response.
import {createRequire} from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const root = fs.realpathSync(process.cwd());
const fromRoot = createRequire(pathToFileURL(path.join(root,'package.json')));
const {chromium,devices} = fromRoot('playwright-core');
const views = [[320,568],[360,640],[375,667],[390,700],[390,701],[390,744],[390,844],[412,915],[568,320],[640,360],[667,375],[844,390],[915,412],[360,720],[740,320],[768,1024],[1024,768],[844,288],[600,600],[1440,900]];
const special = ['reward_choice_mobile','forge_reward_mobile','extract_exchange_mobile','emergency_extract_mobile','death_mobile','gameover_mobile','victory_mobile','records_mobile','nickname_mobile','camp_start_mobile','expansion_crossroads_hd','expansion_traps_hd','merchant_buyback_hd','forge_transmute','pact','enemy_roster_hd','warden_phase2_aegis_hd','vault_guardian_hd','expansion_arena_hd','final_chamber_transition'];
const source = p=>fs.readFileSync(path.join(root,p),'utf8');
const env={window:{},URLSearchParams};
vm.runInNewContext(source('scenario-overrides.js'),env,{timeout:1000});
const gestures = process.argv.includes('--gestures');
const tasks=gestures ? ['descent_hd','expansion_crossroads_hd','enemy_roster_hd'].map(sc=>[390,844,sc]) : views.map(v=>[...v,'descent_hd']);
import {injectCheckoutBuildIdentity,readCurrentCheckoutBuildIdentity} from './current-checkout-build-metadata.mjs';
const identity=readCurrentCheckoutBuildIdentity(root);
for (const sc of special) {
  assert(env.window.DungeonScenarioOverrides.parseScenarioRequest('?scenario='+sc),sc);
  if(process.argv.includes('--full')||process.argv.includes('--all'))
    for(const v of (process.argv.includes('--all')?views:[[390,844],[844,390]])) tasks.push([...v,sc]);
}
const surfaces=process.argv.includes('--surfaces');
const only=process.argv.find(arg=>arg.startsWith('--only='))?.slice(7).split(',');
if(surfaces)tasks.splice(0,tasks.length,...(only||[...special.filter(sc=>sc!=='enemy_roster_hd'),'beyond_pit_hd']).map(sc=>[390,844,sc]));
const resume=process.argv.includes('--continue');
if(resume)tasks.splice(0,tasks.length,[1440,900,'descent_hd'],[390,844,'descent_hd']);
if(process.argv.includes('--preview'))tasks.splice(0,tasks.length,...[[390,844],[844,390],[320,568],[568,320],[390,701],[844,288]].map(v=>[...v,'descent_hd']));
const origin='http://127.0.0.1:8765';
function resource(url) {
  const u=new URL(url);
  if(u.origin!==origin) return null;
  let rel=decodeURIComponent(u.pathname.slice(1))||'index.html';
  if(!/^[a-zA-Z0-9_ ,./@+()-]+$/.test(rel)||rel.includes('..')||!/[.](html|js|json|css|png|jpe?g|avif|gif|webp|svg|ico|ogg|mp3|wav|m4a|woff2?|ttf|webmanifest)$/i.test(rel))return null;
  const file=path.resolve(root,rel);
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return null;
  const real=fs.realpathSync(file);
  return real.startsWith(root+path.sep)?real:null;
}
function issues(data) {
  const errors=[];
  if(data.pc) { if(data.mobile) errors.push('mobile mode active on desktop'); } else if(!data.mobile) errors.push('mobile mode inactive');
  if(!data.ready) errors.push('scenario mismatch or overlay not ready');
  if(data.overflow>1) errors.push('document overflow');
  if(data.combat&&!data.pc){
    const board=data.board;
    if(!board||Math.abs(board.w-board.h)>1||board.off)errors.push('board absent, clipped or distorted');
    for (const id of ['mobileLogButton','mobileLookButton','mobileDetailsButton','mbtnUp','mbtnDown','mbtnLeft','mbtnRight','mbtnZ','mbtnX','mbtnC','mbtnF','mbtnG','mobileMenuButton'])
      if(!data.buttons.some(b=>b.id===id))errors.push(id+' missing');
    for(const b of data.buttons){
      if(b.off||!b.hit)errors.push(b.id+' outside or intercepted');
      if(Math.min(b.w,b.h)<47.9)errors.push(b.id+' smaller than 48');
      if(board&&Math.min(b.x+b.w,board.x+board.w)-Math.max(b.x,board.x)>1&&Math.min(b.y+b.h,board.y+board.h)-Math.max(b.y,board.y)>1)errors.push(b.id+' overlaps board (bounds)');
    }
  }
  return errors;
}
assert(resource(origin+'/'));
assert.equal(resource('https://example.org/index.html'),null);
assert.equal(resource(origin+'/..%2fother.js'),null);
assert(issues({ready:true,mobile:true,combat:true,buttons:[],overflow:0}).length>0);
assert.deepEqual(issues({ready:true,mobile:true,combat:false,overflow:0}),[]);
assert(source('game.js').includes('render_game_to_text'));
assert(devices['Pixel 5']?.userAgent);
console.log('Scenarios validated. Planned screenshots:',tasks.length);
if(process.argv.includes('--check'))process.exit(0);
const winCandidates=[process.env.PROGRAMFILES,process.env['PROGRAMFILES(X86)'],process.env.LOCALAPPDATA].filter(Boolean).flatMap(d=>[path.join(d,'Google/Chrome/Application/chrome.exe'),path.join(d,'Microsoft/Edge/Application/msedge.exe')]);
const exe=[process.env.CHROME_PATH,...winCandidates,chromium.executablePath(),'/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(x=>x&&fs.existsSync(x));
if(!exe) throw Error('Set CHROME_PATH to an installed Chrome or Edge executable.');
const dir=path.join(root,'output','verification','mobile-'+(surfaces?'surfaces-':gestures?'gestures-':resume?'continue-':'matrix-')+new Date().toISOString().replace(/[:.]/g,'-'));
fs.mkdirSync(dir,{recursive:true});
console.log(dir);
const browser=await chromium.launch({executablePath:exe,headless:true});
const summary=[];
try {
 for (const [width,height,sc] of tasks){
  const key=sc+'-'+width+'x'+height;
  const pc=width===1440;
  const context=await browser.newContext({viewport:{width,height},screen:{width,height},deviceScaleFactor:1,hasTouch:!pc,isMobile:!pc,userAgent:pc?undefined:devices['Pixel 5'].userAgent,serviceWorkers:'block'});
  const faults=new Set(),missing=new Set();
  const entry={key};
  try {
   // No live site or Worker. All HTTP requests resolve to local files or fail closed.
   await context.route('**/*',async r=>{
     const req=r.request();
     try{
       const f=req.method()==='GET'&&resource(req.url());
       if (!f){missing.add(new URL(req.url()).pathname);return await r.abort();}
       if(path.basename(f)==='config.js') return await r.fulfill({body:injectCheckoutBuildIdentity(source('config.js'),identity),contentType:'text/javascript'});
       if((gestures||surfaces) && path.basename(f)==='game.js') {
         // Observe the canonical calls in this isolated browser response only.
         const js=source('game.js').replace('function tryMove(dx, dy) {','function tryMove(dx, dy) { window.qa.moves.push([dx,dy,performance.now()]);')
           .replace('function tryUseDashSkill(forcedDx = null, forcedDy = null) {','function tryUseDashSkill(forcedDx = null, forcedDy = null) { window.qa.dashes++;');
         const end=js.lastIndexOf('})();');
         assert(end>0);
         return await r.fulfill({body:js.slice(0,end)+'window.qa={state,moves:[],dashes:0,markUiDirty,updateUi,isTurnInputLocked,mobileExperience};'+js.slice(end),contentType:'text/javascript'});
       }
       await r.fulfill({path:f});
     }catch(e){faults.add(String(e));await r.abort().catch(()=>{});}
   });
   if(resume)await context.addInitScript(()=>{
     localStorage.setItem('dungeonOneRoomPlayerName','MobileQA');
     for(const k of ['Run','Camp','Merchant','Portal','WardenDeathTip'])localStorage.setItem('dungeonOneRoomTutorial'+k+'SeenV1','1');
   });
   const p=await context.newPage();
   p.setDefaultTimeout(5000);
   p.on('pageerror',e=>faults.add(String(e)));
   p.on('console',m=>{if(m.type()==='error')faults.add(m.text().slice(0,200));});
   if(sc==='ranked-ui'){
     await checkRankedPresentation(p,entry);
   } else if(sc==='journey'){
     await runJourney(p,entry);
   } else {
   await p.goto(origin+'/?scenario='+sc,{waitUntil:'domcontentloaded',timeout:45000});
   await p.waitForFunction(id=>{
     if(!window.render_game_to_text)return false;
     const s=JSON.parse(window.render_game_to_text());
     return s.scenario===id&&!['boot','splash'].includes(s.phase)&&!document.querySelector('#gameApp.app-hidden')&&
       (id!=='descent_hd'||(s.phase==='playing'&&s.player.x===4&&s.player.y===4&&s.roomType==='shrine'));
   },sc,{timeout:45000});
   await p.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
   await p.waitForTimeout(1700);
   entry.data=await p.evaluate(id=>{
    const s=JSON.parse(window.render_game_to_text());
    const rect=e=>{
      if(!e)return null;
      const {x,y,width:w,height:h}=e.getBoundingClientRect(),css=getComputedStyle(e);
      if(!w||!h||css.visibility==='hidden'||css.opacity==='0')return null;
      const front=document.elementFromPoint(x+w/2,y+h/2);
      return {id:e.id||e.getAttribute('aria-label')||e.innerText?.trim().slice(0,40),x,y,w,h,hit:e.contains(front),off:x<-.75||y<-.75||x+w>innerWidth+.75||y+h>innerHeight+.75};
    };
    const combat=id==='descent_hd';
    const modal=rect(document.querySelector('#screenOverlay'));
    const needsModal=id.endsWith('_mobile');
    return {pc:innerWidth===1440,mobile:document.body.classList.contains('mobile-touch'),ready:s.scenario===id&&(!needsModal||!!modal),phase:s.phase,room:s.roomType,combat,modal,overflow:document.documentElement.scrollWidth-innerWidth,board:rect(document.querySelector('#game')),buttons:[...document.querySelectorAll(combat?'#mobileControls button,#mobileMenuButton,#mobileFullscreenButton,#mobileDetailsButton,#mobileLogButton':'button,[role=button]')].map(rect).filter(Boolean)};
   },sc);
   entry.hits=await p.evaluate(()=>{
     const board=document.querySelector('#game').getBoundingClientRect();
     const z=document.querySelector('#mbtnZ').getBoundingClientRect();
     const at=(x,y)=>document.elementFromPoint(x,y)?.closest('button,canvas')?.id||'-';
     const overlap=board.right>z.left && z.right>board.left ? Math.max(0,Math.min(board.bottom,z.bottom)-Math.max(board.top,z.top)) : 0;
     const samples=[...document.querySelectorAll('#mobileControls button,#mobileDetailsButton,#mobileMenuButton,#mobileLogButton,#mobileLookButton,#game')].filter(e=>e.offsetWidth).map(e=>{
       const {left:l,right:r,top:t,bottom:b}=e.getBoundingClientRect();
       return [e.id,...[[l+6,t+6],[r-6,t+6],[l+6,b-6],[r-6,b-6],[(l+r)/2,(t+b)/2]].map(([x,y])=>at(x,y))];
     });
     const texts=[];
     for(const el of document.querySelectorAll('#mobileDepthValue,#mobileRoomValue,.mobile-hud-gold,#mobileHud>div,#mobileTurn,#mobileMessage,#mobileHint,#mobileInteractLabel,.mobile-action-copy small')){
       if(!el.offsetWidth)continue;
       const range=document.createRange();range.selectNodeContents(el);
       const bounds=el.getBoundingClientRect(),r=range.getBoundingClientRect();
       texts.push({id:el.id||el.className,x:r.x,y:r.y,right:Math.min(bounds.right,r.right),bottom:Math.min(bounds.bottom,r.bottom)});
     }
     return {texts,samples,overlap,atBoardBottom:at(z.left+z.width/2,board.bottom-3),atZTop:at(z.left+z.width/2,z.top+3)};
   });
   entry.flags=issues(entry.data);
   if(sc==='descent_hd'&&!pc){
     const visible=entry.data.buttons;
     const texts=entry.hits.texts;
     for(let i=0;i<texts.length;i++)for(const a of texts.slice(i+1)){
       const b=texts[i];
       if(Math.min(a.right,b.right)-Math.max(a.x,b.x)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>1)
         entry.flags.push(a.id+' text overlaps '+b.id);
     }
     for(const [id,...points] of entry.hits.samples)if(points.some(hit=>hit!==id))entry.flags.push(id+' intercepted sample');
     for(let i=0;i<visible.length;i++)for(const a of visible.slice(i+1)){
       const b=visible[i];
       if(a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y)entry.flags.push(a.id+' overlaps '+b.id);
     }
   }
   await p.screenshot({path:path.join(dir,key+'.png'),animations:'disabled',timeout:12000});
   if(surfaces) {
     entry.surface=await p.evaluate(()=>{
       const s=qa.state;
       const pos=o=>o&&[o.x,o.y];
       return {phase:s.phase,room:s.roomType,player:pos(s.player),portal:pos(s.portal),objects:Object.fromEntries(Object.entries(s).filter(([k,v])=>v?.x!=null||Array.isArray(v)&&v[0]?.x!=null).map(([k,v])=>[k,Array.isArray(v)?v.map(o=>[o.type,...pos(o)]):pos(v)])),
         overlay:document.querySelector('#screenOverlay').innerHTML};
     });
     if(process.argv.includes('--exercise'))await exerciseSurface(p,entry,sc);
   }
   else if(resume)await checkContinue(p,entry,pc);
   else if(gestures)await probe(p,entry,sc);
   else if(sc==='descent_hd'&&width===390&&height===844&&entry.data.buttons.some(v=>v.id==='mbtnRight'&&v.hit)){
     await p.locator('#mbtnRight').tap({timeout:3000});
     await p.waitForFunction(()=>JSON.parse(window.render_game_to_text()).player.x!==4,undefined,{timeout:3000});
     const after=await p.evaluate(()=>JSON.parse(window.render_game_to_text()).player);
     entry.step=[after.x,after.y];
     if(after.x!==5||after.y!==4)entry.flags.push('unexpected move');
   }
   }
  }catch(e){entry.flags=[...(entry.flags||[]),String(e).slice(0,2000)];}
  finally{await context.close();}
  entry.errors=[...faults];entry.missing=[...missing];summary.push(entry);
  fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(summary,null,2));
  console.log(key,entry.flags.length,'flags',entry.errors.length,'errors',entry.missing.length,'missing or blocked');
 }
} finally {await browser.close();}
if(summary.some(s=>s.flags.length||s.errors.length||s.missing.length))process.exitCode=1;
async function probe(p,entry,sc) {
  const cdp=await p.context().newCDPSession(p);
  const event=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type:'touch'+type,touchPoints:points.map(([x,y,id=1])=>({x,y,id}))});
  const rect=async id=>p.locator('#'+id).boundingBox();
  const center=async id=>{const b=await rect(id);return [b.x+b.width/2,b.y+b.height/2]};
  const shot=name=>p.screenshot({path:path.join(dir,name+'.png')});
  const snapshots=entry.probes={};
  const snap=async name=>snapshots[name]=await p.evaluate(()=>{
    const s=qa.state;
    const visible=id=>!!document.getElementById(id)?.offsetWidth;
    return {player:[s.player.x,s.player.y],hp:s.player.hp,turn:s.turn,moves:qa.moves.slice(),dashes:qa.dashes,armed:s.dashAimActive,
      enemy:s.enemies[0]?.hp,hidden:mobileControls.classList.contains('hidden'),menu:visible('mobileMenuButton')&&mobileMenuButton.classList.contains('visible'),
      pane:getComputedStyle(layout).getPropertyValue('--mobile-pane-index'),dialog:document.querySelector('dialog[open]')?.dataset.mode||null,
      context:mobileInteractLabel.innerText,pending:s.chests.some(ch=>ch.confirmPending),phase:s.phase};
  });
  const settle=async()=>{await p.waitForTimeout(100);await p.waitForFunction(()=>!qa.isTurnInputLocked(),null,{timeout:5000});await p.waitForTimeout(70)};
  const tap=async id=>{await p.touchscreen.tap(...await center(id));await settle()};
  const board=await rect('game');
  const tile=(x,y)=>[board.x+(x+.5)*board.width/9,board.y+(y+.5)*board.height/9];
  const hold=async name=>{
    await event('Start',[tile(5,4)]);await p.waitForTimeout(1500);await snap(name+'Down');
    await event('End',[]);await settle();await snap(name+'Up');
  };
  if(sc==='descent_hd'){
    const start=await p.evaluate(()=>{
      for(let y=100;y<innerHeight-5;y+=4)for(let x=310;x>100;x-=4){
        const e=document.elementFromPoint(x,y);
        if(e?.closest('#layoutTrack')&&!e.closest('button,canvas,[role=button]'))return [x,y,e.id||e.className];
      }
    });
    entry.swipeStart=start;
    const [x,y]=start;
    await p.evaluate(()=>{window.trace=[];for(const type of ['pointerdown','pointermove','pointercancel','pointerup'])window.addEventListener(type,e=>trace.push([e.type,e.clientX,e.target.id||e.target.className]),true)});
    for(const delta of [-41,-60,60]){
      await event('Start',[[x,y]]);await event('Move',[[x+delta,y]]);await event('End',[]);await p.waitForTimeout(110);
      await snap('swipe'+delta);
      if(delta===-60) {
        await shot('swipe');
        await p.touchscreen.tap(...tile(5,4));await settle();await snap('afterSwipeTap');
      }
    }
    entry.trace=await p.evaluate(()=>trace);
    for(const delta of [-41,-60,60]){
      await p.evaluate(([x,y,d])=>{
        const el=document.elementFromPoint(x,y);
        for(const type of ['pointerdown','pointermove','pointerup'])el.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'touch',pointerId:45,isPrimary:true,clientX:type==='pointerdown'?x:x+d,clientY:y}));
      },[x,y,delta]);
      await snap('pointer'+delta);
      if(delta===-60) {await shot('pointer');await p.touchscreen.tap(...tile(6,4));await settle();await snap('afterPointerTap')}
    }
    const reset=async()=>p.evaluate(()=>{qa.state.player.x=qa.state.player.y=4;qa.moves.length=0;qa.markUiDirty();qa.updateUi()});
    await reset();await hold('hold');await reset();
    for(const d of ['Right','Right','Down','Down'])await tap('mbtn'+d);
    await snap('portal');await shot('portal');
    assert.equal(snapshots.portal.dialog,'portal');
    assert.equal(snapshots['swipe-60'].pane,'1');
    assert.deepEqual(snapshots.afterSwipeTap.player,[5,4]);
    assert.equal(snapshots.holdDown.moves.length,0);
    assert.equal(snapshots.holdUp.moves.length,1);
    const close=async()=>{if(await p.locator('dialog[open] [data-journey=close]').count())await p.locator('dialog[open] [data-journey=close]').tap();await settle()};
    await close();await snap('stay');await shot('stay');
    if(await p.locator('#mobileDetailsButton').isVisible()){
      await tap('mobileDetailsButton');await shot('stats');await p.keyboard.press('Escape');await settle();await snap('afterStats');await close();
    }
    if(!await p.locator('#mobileDetailsButton').isVisible()){
      await tap('mobileMenuButton');await p.locator('[data-journey=stats]').tap();await settle();await shot('stats');await p.keyboard.press('Escape');await settle();await snap('afterStats');await close();
    }
    await tap('mobileMenuButton');await snap('menu');await close();await settle();await snap('afterMenu');await close();
    if(await p.locator('#mbtnE').isVisible()){await tap('mbtnE');await snap('manual');await close()}
    await tap('mbtnUp');await tap('mbtnDown');await snap('reentry');await close();
    assert.equal(snapshots.stay.context,'Portal options');
    assert.equal(snapshots.afterStats.dialog,null);assert.equal(snapshots.afterMenu.dialog,null);
    assert.equal(snapshots.manual.dialog,'portal');assert.equal(snapshots.reentry.dialog,'portal');
    if(process.argv.includes('--extended'))await extended({p,event,tap,snap,settle,center,shot,tile,reset,close});
  }else if(sc==='expansion_crossroads_hd'){
    await snap('start');
    for(const d of ['Left','Left','Left','Up','Up','Up','Up'])await tap('mbtn'+d);
    await snap('power');await shot('power');
    if(process.argv.includes('--extended')){
      await tap('mbtnE');await shot('power-review');await snap('review');
      await p.locator('dialog[open] [data-journey=close]').tap();await snap('back');await tap('mbtnE');
      await p.locator('[data-journey=power]').tap();await settle();await snap('confirm');
      assert.equal(snapshots.back.pending,true);assert.equal(snapshots.confirm.pending,false);assert.equal(snapshots.confirm.phase,'relic');
    }
  }else {
    await p.evaluate(()=>{
      const s=qa.state;s.enemies=[s.enemies[0]];Object.assign(s.enemies[0],{name:"Slime",x:5,y:4,hp:500,maxHp:500});
      Object.assign(s.player,{x:4,y:4,hp:500,maxHp:500});qa.markUiDirty();qa.updateUi();
    });
    await settle();await snap('attackStart');await hold('attack');await shot('attack');
    assert.equal(snapshots.attackDown.moves.length,0);assert.equal(snapshots.attackUp.moves.length,1);
    assert.ok(snapshots.attackUp.enemy<snapshots.attackStart.enemy);
    if(process.argv.includes('--extended')){
      await tap('mobileLookButton');await shot('look');await p.touchscreen.tap(...tile(5,4));await settle();await shot('inspect');await snap('inspect');
      await p.keyboard.press('Escape');await settle();await snap('afterInspect');
      await tap('mbtnE');await shot('list');await p.keyboard.press('Escape');await tap('mobileLookButton');
      assert.equal(await p.evaluate(()=>qa.moves.length),1);
      await p.evaluate(()=>{qa.state.turnInProgress=true;qa.markUiDirty();qa.updateUi()});
      await p.setViewportSize({width:844,height:390});await p.waitForTimeout(300);await shot('turn-rotation');
      await p.evaluate(()=>{qa.state.turnInProgress=false;qa.markUiDirty();qa.updateUi()});
      await settle();await snap('rotated');
    }
  }
}
async function extended({p,event,tap,snap,settle,center,shot,tile,reset,close}) {
  await reset();
  await p.evaluate(()=>{for(const [dir,px] of Object.entries({top:34,bottom:22,left:8,right:8}))document.body.style.setProperty('--mobile-safe-'+dir,px+'px');window.dispatchEvent(new Event('resize'))});
  await settle();await shot('safe-area');
  const box=await p.locator('#game').boundingBox();
  assert.equal(box.width,358);
  await p.evaluate(()=>{for(const dir of ['top','bottom','left','right'])document.body.style.removeProperty('--mobile-safe-'+dir);window.dispatchEvent(new Event('resize'))});
  await settle();
  const step=await center('mbtnRight');
  const start=point=>event('Start',[point]);
  const end=()=>event('End',[]);
  const count=()=>p.evaluate(()=>qa.moves.length);
  for(let i=0;i<20;i++)await tap(i%2?'mbtnLeft':'mbtnRight');
  await snap('twenty');
  assert.equal(await count(),20);
  await reset();
  await start(tile(5,4));await event('Move',[tile(6,4)]);await event('Move',[tile(5,4)]);await end();
  await start(step);await event('Move',[await center('mbtnDown')]);await event('Move',[step]);await end();
  await start(step);await event('Cancel',[]);
  for(const name of ['blur','pagehide','orientationchange','resize']){
    await start(step);await p.evaluate(name=>window.dispatchEvent(new Event(name)),name);await end();
  }
  await start(step);await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await end();
  await start(step);await p.evaluate(()=>{const e=document.activeElement;e?.blur();window.dispatchEvent(new Event('blur'))});await end();
  await start(step);await p.setViewportSize({width:844,height:390});await end();await p.setViewportSize({width:390,height:844});await settle();
  const update=async patch=>p.evaluate(patch=>{Object.assign(qa.state,patch);qa.markUiDirty();qa.updateUi()},patch);
  await update({turnInProgress:true});await start(step);await update({turnInProgress:false});await end();
  await start(step);await update({roomIndex:700});await end();
  await start(step);await p.evaluate(()=>qa.mobileExperience.openMenu());await end();await close();
  await start(step);
  await p.evaluate(()=>{const n=document.createElement('section');n.id='testLayer';n.className='ranked-v3-overlay';document.body.append(n)});
  await end();await p.evaluate(()=>testLayer.remove());
  await snap('cancellations');
  assert.equal(await count(),0);
  await start(step);await event('Start',[step,[...tile(3,4),2]]);await end();await settle();await snap('multitouch');
  assert.equal(await count(),1);
  await p.locator('#mbtnLeft').focus();await p.keyboard.press('Enter');await settle();await snap('keyboard');
  assert.equal(await count(),2);
  await p.mouse.dblclick(...step);await settle();await snap('double');
  assert.ok(await count()<=4);
  await reset();
  await tap('mobileMenuButton');await shot('menu');
  await p.locator('[data-journey=side]').tap();await close();await shot('left-portrait');
  await p.setViewportSize({width:844,height:390});await settle();await shot('left-landscape');
  assert.ok((await center('mbtnRight'))[0]<(await center('game'))[0]);
  await p.setViewportSize({width:390,height:844});await settle();
  await tap('mobileMenuButton');await p.locator('[data-journey=side]').tap();
  await p.locator('[data-journey=tap]').tap();await close();await p.touchscreen.tap(...tile(5,4));await settle();assert.equal(await count(),0);
  await tap('mobileMenuButton');await p.locator('[data-journey=tap]').tap();await close();
  await tap('mobileDetailsButton');
  for(const tab of ['Effects','Log','Build']){
    await p.locator('[data-tab='+tab+']').tap();await shot(tab);
    await p.locator('#mobileReading').evaluate(e=>e.scrollTop=e.scrollHeight);
  }
  await p.setViewportSize({width:844,height:390});await settle();await shot('rotated-stats');await close();
  assert.equal(await p.evaluate(()=>document.activeElement.id),'mobileDetailsButton');
  await p.setViewportSize({width:390,height:844});await settle();await snap('reading');
  assert.equal(await count(),0);
  await tap('mbtnZ');await snap('armed');await shot('armed');
  await tap('mbtnF');await tap('mobileLookButton');await tap('mbtnZ');await snap('cancelDash');
  await tap('mbtnZ');await tap('mbtnRight');await snap('dash');await shot('cooldown');
  assert.equal(await p.evaluate(()=>qa.dashes),1);
  await reset();
  await p.evaluate(()=>{
    const s=qa.state;Object.assign(s.player,{gold:12345678,hp:1234,maxHp:56789,skillShield:1234,hpShield:7890,potions:0,shieldCharges:2});
    s.skillTiers.shield=2;qa.markUiDirty();qa.updateUi();
  });
  await tap('mbtnF');await shot('low');await snap('empty');
  await p.setViewportSize({width:568,height:320});await settle();await shot('large-numbers');
  await p.setViewportSize({width:390,height:844});await settle();
  await p.evaluate(()=>{Object.assign(qa.state.player,{hp:100,maxHp:100,poisonTurns:3,potions:1,skillShield:0,hpShield:0});qa.state.log.unshift({text:'Poisoned.',type:'bad'});qa.markUiDirty();qa.updateUi()});
  await shot('poison');
  assert.equal(await p.locator('#mbtnF').getAttribute('aria-disabled'),'false');
  await tap('mbtnF');await shot('cleansed');
  assert.equal(await p.evaluate(()=>qa.state.player.poisonTurns),0);
  await p.evaluate(()=>{const s=qa.state;s.onlineV3Ranked=true;s.onlineV3NextDirective=null;s.player.x=s.portal.x;s.player.y=s.portal.y;s.turnInProgress=true;qa.markUiDirty();qa.updateUi()});
  await snap('blockedArrival');
  await update({turnInProgress:false});await settle();await snap('waiting');await shot('waiting');
  assert.equal(await p.locator('[data-journey=descend]').isDisabled(),true);
  await update({onlineV3NextDirective:{}});await settle();
  assert.equal(await p.locator('[data-journey=descend]').isDisabled(),false);
  await close();await snap('directiveStay');
  assert.equal(await p.locator('dialog[open]').count(),0);
}
async function checkContinue(p,entry,pc){
  const shot=name=>p.screenshot({path:path.join(dir,(pc?'pc-':'mobile-')+name+'.png')});
  if(pc)await p.keyboard.press('ArrowRight');else await p.locator('#mbtnRight').tap();
  await p.waitForFunction(()=>JSON.parse(render_game_to_text()).player.x===5);
  await p.waitForTimeout(500);
  const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('dungeonOneRoomRunSave')));
  entry.saved=[saved.depth,saved.player.x,saved.player.y];
  await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.render_game_to_text,null,{timeout:45000});
  entry.identity=await p.locator('#bootBuildMetadata').innerText();
  await shot('boot');
  for(let i=0;i<60;i++){
    if(await p.evaluate(()=>JSON.parse(render_game_to_text()).phase==='menu'))break;
    if(pc)await p.keyboard.press('Enter');else await p.touchscreen.tap(160,450);await p.waitForTimeout(800);
  }
  entry.menuPhase=await p.evaluate(()=>JSON.parse(render_game_to_text()).phase);
  await p.waitForFunction(()=>JSON.parse(render_game_to_text()).phase==='menu');
  await p.waitForTimeout(1000);await shot('continue');
  const row=p.locator('#screenOverlay .overlay-menu-row').filter({has:p.getByText('Continue',{exact:true})}).first();
  if(pc)await row.click();else await row.tap();
  await p.waitForTimeout(300);entry.afterContinue=await p.evaluate(()=>JSON.parse(render_game_to_text()).phase);
  await p.waitForFunction(()=>JSON.parse(render_game_to_text()).phase==='playing');
  const s=await p.evaluate(()=>JSON.parse(render_game_to_text()));
  entry.resumed=[s.depth,s.player.x,s.player.y];assert.deepEqual(entry.resumed,entry.saved);
  await shot('resumed');
}

// Exercise the original controls. State access lives only in the intercepted QA response.
async function exerciseSurface(p,entry,sc) {
  const shot=label=>p.screenshot({path:path.join(dir,sc+'-'+label+'.png'),animations:'disabled'});
  const settle=async()=>{await p.waitForTimeout(170);await p.waitForFunction(()=>!qa.isTurnInputLocked());};
  const tap=async selector=>{
    const loc=typeof selector==='string'?p.locator(selector).first():selector;
    await loc.tap(); await settle();
  };
  const walk=async directions=>{for(const key of directions.split(' '))await tap('#mbtn'+key)};
  const state=()=>p.evaluate(()=>{
    const s=qa.state;
    return {phase:s.phase,room:s.roomType,depth:s.depth,bossPhase:s.finalBossPhase,turn:s.turn,xy:[s.player.x,s.player.y],hp:s.player.hp,
      gold:s.player.gold,camp:s.campGold,relics:[...s.relics],lives:s.lives,selected:s.extractRelicPrompt?.selectedIndices,
      nickname:s.playerName,foes:s.enemies.map(e=>[e.type,e.hp,e.x,e.y]),pacts:s.activePacts,merchant:s.merchantMenuOpen,
      title:document.querySelector('.touch-heading h2')?.textContent,
      draft:s.relicDraft?.map(r=>r.id),forge:s.forgePrompt?.step,extract:!!s.extractConfirm};
  });
  const drag=async target=>{
    await target.scrollIntoViewIfNeeded();
    const b=await target.boundingBox(),cdp=await p.context().newCDPSession(p);
    for(const [type,dy] of [['Start',0],['Move',-22],['Move',-62],['End',0]]) {
      await cdp.send('Input.dispatchTouchEvent',{type:'touch'+type,touchPoints:type==='End'?[]:[{x:b.x+b.width/2,y:b.y+b.height/2+dy}]});
    }
    await cdp.detach();await p.waitForTimeout(380);
  };
  const before=entry.before=await state();
  const scroll=p.locator('.touch-scroll');
  const fit=async label=>{
    const rects=await p.evaluate(()=>{
      const view=document.querySelector('[data-touch-sheet]');
      if(!view)return null;
      const boxes=[...view.children].filter(e=>e.offsetHeight).map(el=>{
        const r=el.getBoundingClientRect();
        return [r.left,r.top,r.right,r.bottom,el.scrollWidth-el.clientWidth];
      });
      return {boxes,w:innerWidth,h:innerHeight};
    });
    if(!rects)return;
    (entry.layouts??={})[label]=rects;
    for(const [i,[l,t,r,b,x]] of rects.boxes.entries()){
      if(l<-.6||t<-.6||r>rects.w+.6||b>rects.h+.6||x>2||i&&t<rects.boxes[i-1][3]-.6)entry.flags.push(label+' clipped track '+i+' '+[l,t,r,b,x]);
    }
  };
  try {
    if(await scroll.count()){
      await fit('portrait');
      await p.setViewportSize({width:844,height:390});await p.waitForTimeout(260);
      await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);
      await fit('landscape');await shot('landscape-end');
      await p.setViewportSize({width:390,height:844});await p.waitForTimeout(260);
      await scroll.evaluate(el=>el.scrollTop=0);
      assert.deepEqual(await state(),before,'rotation does not change state');
    }
    const choose=async selector=>{
      const list=p.locator(selector);
      await drag(list.first());
      assert.deepEqual(await state(),before,'pan must not act');
      await tap(list.last());
      assert.deepEqual(await state(),before,'preview only');
      assert.equal(await list.last().getAttribute('aria-pressed'),'true');
      await shot('selected');
      if(sc==='reward_choice_mobile'){
        await p.setViewportSize({width:844,height:390});await p.waitForTimeout(300);
        await fit('preview-landscape');
        assert.equal(await list.last().getAttribute('aria-pressed'),'true');
      }
      await tap('.touch-confirm');
    };
    switch(sc) {
      case 'reward_choice_mobile': case 'forge_reward_mobile':
        await choose('.relic-draft-choice');
        assert.ok((await state()).relics.includes('frostamulet'));
        break;
      case 'extract_exchange_mobile':
        await drag(p.locator('.relic-exchange-row').first());
        assert.deepEqual((await state()).selected,before.selected);
        await tap(p.locator('.relic-exchange-row').last());
        assert.deepEqual((await state()).selected,[1,3,6]);
        await shot('total');
        await tap('[data-camp-key=y]');
        assert.equal((await state()).camp,before.camp+350);
        break;
      case 'emergency_extract_mobile':
        assert.match(await scroll.innerText(),/603.*258/);
        await tap('[data-hd-key=y]');
        assert.equal((await state()).phase,'camp');
        break;
      case 'death_mobile':
        await tap('[data-hd-key=r]');
        assert.equal((await state()).phase,'playing');
        break;
      case 'gameover_mobile':case 'victory_mobile':
        await tap('[data-hd-key="1"]');
        assert.equal((await state()).phase,'menu');
        break;
      case 'records_mobile':{
        await tap(p.locator('[data-record-action=inspect]').last());
        await tap('.touch-actions [data-action-key=Escape]');
        await tap(p.locator('[data-record-action=inspect]').first());
        entry.mutators=await p.locator('[data-record-action=mutators]').evaluate(el=>{
          const b=el.getBoundingClientRect();
          return document.elementsFromPoint(b.x+b.width/2,b.y+b.height/2).map(n=>n.className);
        });
        assert.equal(entry.mutators[0],'ranked-v3-inspect-mutators');
        await tap('[data-record-action=mutators]');
        await shot('mutators');
        assert.ok(await p.locator('[data-tooltip-source=mutators]:visible').count());
        assert.match(await p.locator('[data-tooltip-source=mutators]').innerText(),/greed|glass/i);
        await tap('.touch-actions [data-action-key=Escape]');
        assert.ok(await p.locator('[data-record-action=inspect]').count());
        await tap('.touch-actions [data-action-key=Escape]');
        assert.equal(await p.locator('.record-archive-shell').count(),0);
        break;
      }
      case 'nickname_mobile':
        await p.locator('#nameInput').fill('Long_Name-12345678');
        await p.setViewportSize({width:390,height:320});await p.waitForTimeout(300);
        await shot('keyboard');await fit('keyboard');
        assert.ok(await p.locator('#nameInput').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight&&parseFloat(getComputedStyle(e).fontSize)>=16));
        await tap('[data-action-key=Enter]');
        assert.equal((await state()).nickname,'Long_Name-12345678');
        break;
      case 'camp_start_mobile':
        await tap(p.locator('[data-start-depth-index]').last());
        await tap(p.locator('[data-start-depth-index]').last());
        assert.equal((await state()).phase,'camp');
        assert.match(await p.locator('.camp-start-action-confirm').innerText(),/91/);
        await tap('.camp-start-action-confirm');
        assert.equal((await state()).depth,91);
        break;
      case 'merchant_buyback_hd':
        await choose('.merchant-buyback-row');
        assert.equal((await state()).gold,before.gold+25);
        assert.equal((await state()).relics.length,before.relics.length-1);
        await tap('.mobile-overlay-action');await shot('dashboard');
        const dash=p.locator('.merchant-row').filter({hasText:'Dash'}).first();
        const balance=(await state()).gold;
        await drag(dash);assert.equal((await state()).gold,balance);
        await tap(dash);assert.equal((await state()).gold,balance);
        await tap('.touch-confirm');
        assert.equal((await state()).gold,balance-280);
        await tap('.mobile-overlay-action');
        assert.equal((await state()).merchant,false);
        break;
      case 'forge_transmute':
        await choose('.forge-relic-choice');
        assert.equal((await state()).phase,'relic');
        await shot('offer');await tap('.relic-draft-choice');await tap('.touch-confirm');
        assert.ok(!(await state()).relics.includes('fang'));
        break;
      case 'pact':
        await choose('.pact-sanctum-choice');
        assert.ok((await state()).pacts.length);
        break;
      case 'expansion_crossroads_hd':
        await walk('Left Left Left Up Up Up Up');await tap('#mbtnE');await shot('review');
        await tap('[data-journey=power]');assert.equal((await state()).phase,'relic');
        break;
      case 'expansion_arena_hd':
        await walk('Up Up Up');
        // The showcase chest has an empty stored offer. The game pays its 60g fallback.
        assert.equal((await state()).gold,before.gold+60);
        assert.equal(await p.evaluate(()=>qa.state.chests[0].opened),true);
        break;
      case 'beyond_pit_hd':{
        await tap('#mobileLookButton');
        const b=await p.locator('#game').boundingBox();
        await p.touchscreen.tap(b.x+b.width/2,b.y+b.height*3.5/9);
        await settle();await shot('pit');
        assert.match(await p.locator('dialog[open]').innerText(),/pit|chasm/i);
        await tap('[data-journey=close]');
        assert.equal((await state()).turn,before.turn);
        break;
      }
      case 'expansion_traps_hd':
        await tap('#mobileLookButton');await tap('#mbtnE');await shot('hazards');
        await tap('[data-journey=close]');await tap('#mobileLookButton');
        await walk('Left Up');assert.deepEqual((await state()).xy,[3,5]);
        break;
      case 'vault_guardian_hd':case 'warden_phase2_aegis_hd':case 'final_chamber_transition':
        await tap('#mobileLookButton');await tap('#mbtnE');await shot('inspection');
        await tap('[data-journey=close]');await tap('#mobileLookButton');
        for(let i=0;i<6;i++){
          const s=await state();
          if(s.phase!=='playing'||!s.foes.length||s.foes[0][1]!==before.foes[0][1])break;
          const [,hp,x,y]=s.foes[0];
          await walk(x!==s.xy[0]?(x>s.xy[0]?'Right':'Left'):(y>s.xy[1]?'Down':'Up'));
        }
        assert.ok((await state()).turn>before.turn);
        if(sc==='final_chamber_transition')assert.equal((await state()).bossPhase,2);
        break;
    }
  } finally {
    entry.after=await state();
    await shot('after');
  }
}

async function runJourney(p,entry) {
  entry.flags=[];
  entry.journey=[];
  const snap=async label=>{
    const point=await p.evaluate(()=>{
      const s=qa.state;
      return {phase:s.phase,room:s.roomType,depth:s.depth,xy:[s.player.x,s.player.y],turn:s.turn,hp:s.player.hp,
        gold:s.player.gold,camp:s.campGold,relics:s.relics,foes:s.enemies.length,title:document.querySelector('.touch-heading h2')?.textContent};
    });
    entry.journey.push({label,...point});
    await p.screenshot({path:path.join(dir,'journey-'+label+'.png')});
    return point;
  };
  const wait=async()=>{await p.waitForTimeout(210);await p.waitForFunction(()=>!qa.isTurnInputLocked())};
  const tap=async sel=>{await (typeof sel==='string'?p.locator(sel).first():sel).tap();await wait()};
  const visible=sel=>p.locator(sel).first().isVisible();
  const open=async()=>{
    await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>window.qa,null,{timeout:45000});
    for(let i=0;i<60;i++){
      if(await p.evaluate(()=>qa.state.phase==='menu'))break;
      await p.touchscreen.tap(155,450);await p.waitForTimeout(780);
    }
    await p.waitForFunction(()=>qa.state.phase==='menu');
    await p.waitForTimeout(600);
  };
  const guide=async()=>{if(await visible('.tutorial-sections'))await tap('.touch-actions .mobile-overlay-action')};
  const equip=async()=>{
    await tap('.relic-draft-choice');
    await tap('.touch-confirm');
    await guide();
  };
  try {
    await open();await snap('menu');
    const menuRow=label=>p.locator('.overlay-menu-row').filter({has:p.getByText(label,{exact:true})}).first();
    await tap(menuRow('Options'));await snap('options');
    await tap('.touch-actions .mobile-overlay-action');
    await tap(menuRow('Tutorial'));await tap(p.locator('.overlay-menu-row').last());await snap('guide');
    assert.match(await p.locator('.tutorial-sections').innerText(),/Skeleton/);
    await guide();
    if(await visible('.overlay-card-options'))await tap('.touch-actions .mobile-overlay-action');
    await tap(p.locator('.overlay-menu-row').filter({hasText:'Start New Game'}).first());
    if(await visible('#nameInput')){
      await p.locator('#nameInput').fill('PracticeQA');await tap('[data-action-key=Enter]');
    }
    if(await visible('.overlay-card-confirm'))await tap('.overlay-menu-row');
    await snap('starting');
    assert.equal(await p.locator('.relic-draft-skip').count(),0);
    await equip();await snap('first-room');
    for(let floor=0;floor<2;floor++){
      let rewarded=false;
      for(let i=0;i<80;i++){
        await guide();
        if(await visible('.relic-draft-choice')){await snap('draft-'+floor);await equip();continue}
        if(await visible('[data-journey=descend]'))break;
        if(await visible('.merchant-sanctuary')){await tap('.mobile-overlay-action');continue}
        if(await visible('.forge-footer')){await tap('.forge-footer');continue}
        if(await visible('.pact-sanctum-leave')){await tap('.pact-sanctum-leave');continue}
        const step=await p.evaluate(()=>{
          const s=qa.state, hero=s.player;
          const distance=t=>Math.abs(t.x-hero.x)+Math.abs(t.y-hero.y);
          const enemies=[...s.enemies].sort((a,b)=>distance(a)-distance(b));
          const chest=s.chests.find(c=>!c.opened&&c.type!=='crossroads_power');
          const target=enemies[0]||chest||s.portal;
          const actions=[['Up',0,-1],['Down',0,1],['Left',-1,0],['Right',1,0]];
          const queue=[[hero.x,hero.y]],seen=new Set();
          while(queue.length){
            const [x,y,first]=queue.shift();
            if(x===target.x&&y===target.y)return {key:first,cleared:!enemies.length,looted:!chest};
            for(const [key,dx,dy] of actions){
              const a=x+dx,b=y+dy,id=a+','+b;
              if(a<1||b<1||a>7||b>7||seen.has(id)||s.pits.some(o=>o.x===a&&o.y===b))continue;
              seen.add(id);queue.push([a,b,first||key]);
            }
          }
        });
        if(!step?.key){
          if(await visible('#mbtnE'))await tap('#mbtnE');
          else throw Error('No reachable target');
        }else{
          if(step.cleared&&step.looted&&!rewarded){await snap('reward-'+floor);rewarded=true;}
          await tap('#mbtn'+step.key);
        }
      }
      await snap('portal-'+floor);
      if(!floor){
        await tap('[data-journey=descend]');
        assert.equal((await snap('next-room')).depth,1);
      }else await tap('[data-journey=camp]');
    }
    if(await visible('.relic-exchange-actions,[data-camp-key="Escape"]'))await tap('[data-camp-key="Escape"]');
    await guide();assert.equal((await snap('camp')).phase,'camp');
    for(const view of ['elixirs','mutators','relics','shop']){
      await tap('[data-camp-view='+view+']');await snap('camp-'+view);
    }
    const upgrade=p.locator('.camp-revamp-upgrade:not(.locked):not(.unaffordable):not(.maxed)').first();
    if(await upgrade.count()){
      const wallet=await p.evaluate(()=>qa.state.campGold);
      await tap(upgrade);
      assert.equal(await p.evaluate(()=>qa.state.campGold),wallet);
      await tap('.touch-confirm');
      assert.ok(await p.evaluate(()=>qa.state.campGold)<wallet);
      await snap('purchased');
    }
    await tap('[data-camp-key=r]');
    if(await visible('.camp-start-action-confirm'))await tap('.camp-start-action-confirm');
    if(await visible('.relic-draft-choice'))await equip();
    await guide();await tap('#mbtnRight');
    const saved=await snap('second-run');assert.equal(saved.phase,'playing');
    await open();await tap(p.locator('.overlay-menu-row').filter({has:p.getByText('Continue',{exact:true})}).first());
    await p.waitForFunction(()=>qa.state.phase==='playing');
    const restored=await snap('continue');
    assert.deepEqual(restored,saved);
  }catch(e){await snap('failure');throw e}
}

// Exercise only the existing presentation factory against local public fixtures.
// The actual runtime / Worker lifecycle is verified separately by verify:ranked-headed.
async function checkRankedPresentation(p,entry) {
  entry.flags=[];
  await p.goto(origin+'/?scenario=descent_hd',{waitUntil:'domcontentloaded',timeout:45000});
  await p.waitForFunction(()=>window.qa?.state.phase==='playing'&&document.body.classList.contains('mobile-touch'),null,{timeout:45000});
  await p.locator('#mobileLookButton').focus();
  await p.evaluate(()=>{
    const ui=window.DungeonRankedV3Ui.createUi(document);
    const offer={offerId:'local-a',publicChoices:['fang','chronoloop','frostamulet'].map((relicId,i)=>({choiceId:'pick'+i,relicId}))};
    const snapshot={runId:'local',publicState:{startingRelicOffer:offer}};
    window.DungeonOnlineV3={getSnapshot:()=>structuredClone(snapshot)};
    const sent=[];
    const show=()=>ui.showChoices('Choose Starting Relic',
      'Choose one relic to carry into the dungeon. Your starting relic cannot be lost on death through Depth 10.',
      offer.publicChoices,id=>sent.push(id));
    window.fixture={ui,offer,sent,show};
    show();
  });
  const modal=p.locator('.ranked-v3-overlay:not([hidden]):not(#screenOverlay)');
  const rows=modal.locator('.ranked-v3-choice');
  const confirm=modal.locator('.touch-confirm');
  const shot=label=>p.screenshot({path:path.join(dir,'ranked-ui-'+label+'.png')});
  try {
    assert.ok(await confirm.isDisabled());
    await rows.last().tap();
    assert.equal(await rows.last().getAttribute('aria-selected'),'true');
    await shot('portrait');
    await p.setViewportSize({width:844,height:390});await p.waitForTimeout(300);
    await shot('landscape');
    assert.ok(await confirm.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight&&el.offsetHeight>=48));
    await p.evaluate(()=>{fixture.offer.offerId='local-b'});
    await confirm.tap();
    assert.deepEqual(await p.evaluate(()=>fixture.sent),[]);
    assert.match(await modal.innerText(),/Offer changed/i);
    await p.evaluate(()=>fixture.show());
    await rows.last().tap();
    await confirm.focus();await p.keyboard.press('Tab');
    assert.ok(await rows.first().evaluate(el=>el===document.activeElement));
    await confirm.tap();
    await confirm.evaluate(el=>el.click());
    assert.ok(await confirm.isDisabled());
    entry.submitted=await p.evaluate(()=>fixture.sent);
    assert.deepEqual(entry.submitted,['pick2']);
    await p.evaluate(()=>{
      const {ui,show}=fixture;
      ui.showMessage('Connection interrupted','Try again.',[ui.button('Retry',show)]);
    });
    await modal.getByText('Retry',{exact:true}).tap();
    assert.ok(await confirm.isDisabled());
    await p.evaluate(()=>fixture.ui.hide());
    entry.focus=await p.evaluate(()=>document.activeElement.id);
    assert.equal(entry.focus,'mobileLookButton');
  } finally {await shot('after')}
}
