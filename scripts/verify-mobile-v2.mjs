import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {startMobilePreviewServer} from './mobile-v1-lan-preview.mjs';
import {launchMutedBrowser} from './playwright-muted-launch.mjs';
const require = createRequire(import.meta.url);
const {chromium} = require(require.resolve('playwright', {paths:[path.join(process.env.USERPROFILE,'.codex/skills/develop-web-game/node_modules'),path.resolve('node_modules')]}));
const out = path.resolve(process.argv.find(arg=>arg.startsWith('--out='))?.slice(6) || 'output/verification/mobile-v2');
await mkdir(out,{recursive:true});
const server = await startMobilePreviewServer();
const browser = await launchMutedBrowser(chromium,{headless:true});
const errors=[], missing=[], results=[];
const polish = process.argv.includes('--visual-polish');
async function boot(width,height,touch=true,scenario='enemy_roster_hd') {
 const page=await browser.newPage({viewport:{width,height},isMobile:touch,hasTouch:touch,...(touch?{userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/145.0.0.0 Mobile Safari/537.36'}:{})});
 page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400&&!r.url().endsWith('favicon.ico'))missing.push(r.url());});
 await page.addInitScript(()=>{localStorage.setItem('dungeonOneRoomPlayerName','MobileQA');localStorage.setItem('dungeonOneRoomAudioMuted','1');for(const key of ['Run','Camp','Portal'])localStorage.setItem('dungeonOneRoomTutorial'+key+'Seen','1');});
 // Test-only access in an intercepted response. No hooks are shipped in game.js.
 await page.route('**/game.js',async route=>{const r=await route.fetch();let s=await r.text();const end=s.lastIndexOf('})();');assert.ok(end>0);s=s.slice(0,end)+'window.__mobileQA={state,tryMove,updateUi,markUiDirty,mobileExperience};\n'+s.slice(end);await route.fulfill({response:r,body:s});});
 if(scenario==='expansion_crossroads_hd')await page.addInitScript(()=>{
  const draw=CanvasRenderingContext2D.prototype.fillText;
  window.powerLabels=new Set();
  CanvasRenderingContext2D.prototype.fillText=function(text,...args){
   if(/POWER/i.test(text))window.powerLabels.add(text);
   return draw.call(this,text,...args);
  };
 });
 await page.goto(server.url+'?scenario='+scenario);
 await page.waitForFunction(()=>window.__mobileQA,null,{timeout:90000});
 for(let i=0;i<90;i++){if(await page.locator('#bootScreen.hidden').count())break;await page.keyboard.press('Enter');await page.waitForTimeout(250);}
 await page.waitForFunction(()=>document.getElementById('bootScreen').classList.contains('hidden'));
 assert.equal(await page.evaluate(()=>JSON.parse(render_game_to_text()).phase),'playing');
 return page;
}
async function metrics(page) {
 return page.evaluate(()=>{
  function box(selector) {
   const e=document.querySelector(selector),r=e.getBoundingClientRect(),s=getComputedStyle(e);
   const shown=s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&r.height>0;
   const hit=shown&&[.5,.12,.88].every(u=>[.5,.12,.88].every(v=>e.contains(document.elementFromPoint(r.x+r.width*u,r.y+r.height*v))));
   return {selector,x:r.x,y:r.y,w:r.width,h:r.height,shown,hit};
  }
  function textBox(selector) {
   // The log clamps its message to two lines. Range also includes hidden lines.
   if(selector==='#mobileMessage')return box(selector);
   const range=document.createRange();
   range.selectNodeContents(document.querySelector(selector));
   const r=range.getBoundingClientRect();
   return {...box(selector),x:r.x,y:r.y,w:r.width,h:r.height};
  }
  return {
   canvas:box('#game'), rails:['#hpRail','#protectionRail'].map(box),
   meters:['#mobileHpMeter','#mobileShieldMeter','#mobileBarrierMeter','#mobileFuryMeter'].map(box),
   labels:['#mobileDepthValue','#mobileRoomValue','.mobile-hud-gold','#mobileTurn','#mobileMessage'].map(textBox),
   dpad:box('.mobile-dpad'),extract:box('#mbtnQ'),interact:box('#mbtnE'),fullscreen:box('#mobileFullscreenButton'),
   buttons:['#mbtnUp','#mbtnDown','#mbtnLeft','#mbtnRight','#mbtnZ','#mbtnX','#mbtnC','#mbtnF','#mbtnG',
    '#mobileMenuButton','#mobileDetailsButton','#mobileLogButton','#mobileLookButton'].map(box),
   overflow:document.documentElement.scrollWidth>innerWidth,css:document.body.className
  };
 });
}
const overlap=(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;
function checkLayout(m,width,height) {
 const wide=width>height,short=wide&&height<316;
 const inside=b=>b.shown&&b.x>=0&&b.y>=0&&b.x+b.w<=width+.1&&b.y+b.h<=height+.1;
 const expected=Math.min(576,wide?width-336:width-16,wide?height-16:height-304);
 assert.ok(!m.overflow,'no horizontal page overflow');
 assert.ok(inside(m.canvas)&&m.canvas.hit&&Math.abs(m.canvas.w-m.canvas.h)<1,'whole square board is reachable');
 assert.ok(Math.abs(m.canvas.w-expected)<1,'board meets the size budget at '+width+'x'+height);
 assert.ok(m.rails.every(b=>!b.shown),'desktop rails are hidden on touch');
 assert.ok(!m.extract.shown&&!m.fullscreen.shown,'extract and full screen belong in Menu');
 assert.ok(inside(m.dpad)&&m.dpad.x>=width/2,'D-pad in the right thumb zone');
 const labels=[...m.meters,...m.labels];
 for(const [i,b] of labels.entries()) {
  assert.ok(inside(b)&&!overlap(b,m.canvas),'visible status '+b.selector);
  for(const other of labels.slice(i+1))assert.ok(!overlap(b,other),b.selector+' overlaps '+other.selector);
 }
 for(const meter of m.meters)assert.ok(wide?meter.x+meter.w<=m.canvas.x:meter.y+meter.h<=m.canvas.y,'meters precede board');
 const targets=m.interact.shown?[...m.buttons,m.interact]:m.buttons;
 for(const [i,b] of targets.entries()) {
  assert.ok(inside(b)&&b.hit&&b.w>=48&&b.h>=48,'reachable 48px target '+JSON.stringify(b));
  assert.ok(!overlap(b,m.canvas),'controls never cover board');
  for(const other of targets.slice(i+1))assert.ok(!overlap(b,other),b.selector+' overlaps '+other.selector);
  if(b.selector!=='#mobileLogButton')for(const label of labels)assert.ok(!overlap(b,label),b.selector+' overlaps '+label.selector);
 }
 const skills=m.buttons.slice(4,7),items=m.buttons.slice(7,9);
 for(const b of [...skills,...items]) {
  assert.ok(Math.abs(b.w-b.h)<1,'square action target');
  if(!wide)assert.ok(b.y>=m.canvas.y+m.canvas.h&&b.x+b.w<=width/2,'portrait left action grid');
  else if(short||skills.includes(b))assert.ok(b.x+b.w<=m.canvas.x,'left action panel');
  else assert.ok(b.x>=m.canvas.x+m.canvas.w&&b.y+b.h<=m.dpad.y,'items above D-pad');
 }
 assert.ok(wide?m.dpad.x>=m.canvas.x+m.canvas.w:m.dpad.y>=m.canvas.y+m.canvas.h,'D-pad clear of board');
}
async function setupPortal(page,{on=false,cleared=true}={}) {
 await page.evaluate(({on,cleared})=>{
  const q=__mobileQA,s=q.state;q.mobileExperience.close();s.phase='playing';s.tutorialModalOpen=false;s.tutorialPortalSeen=true;s.tutorialCampSeen=true;s.tutorialRunSeen=true;s.tutorialCampAutoPending=false;
  s.turnInProgress=false;s.enemyTurnInProgress=false;s.dashAimActive=false;s.extractConfirm=null;s.extractRelicPrompt=null;s.forgePrompt=null;s.pactPrompt=null;s.merchantMenuOpen=false;
  s.enemies=cleared?[]:[{id:'remote',type:'slime',name:'Slime',x:7,y:7,hp:10,maxHp:10,attack:1}];s.roomCleared=cleared;s.roomType='combat';s.pits=[];s.chests=[];s.spikes=[];s.mines=[];s.portal={x:4,y:4};s.player.x=on?4:3;s.player.y=4;s.player.hp=s.player.maxHp=100;s.player.gold=125;s.player.frozenMoveTurns=0;s.player.bleedOutOfCombatTick=false;s.relics=[];s.observerBot.enabled=false;
  q.markUiDirty();q.updateUi();
 },{on,cleared});
}
try {
 for(const [name,w,h] of [['landscape',915,412],['browser-chrome',844,288],['small-landscape',667,375],['portrait',390,844],['small-portrait',360,640],['tablet',1024,768]]) {
  const p=await boot(w,h);const m=await metrics(p);checkLayout(m,w,h);
  if(name==='landscape')assert.ok(m.canvas.w>=390,'landscape board is larger than the audited 341px');
  if(polish) {
   assert.match(await p.locator('#mbtnZ').getAttribute('aria-label'),/Dash/i);
   assert.ok(await p.locator('.mobile-hud-gold > span').evaluate(e=>getComputedStyle(e).display!=='none'),'gold always has a label');
   if(name==='landscape')assert.ok(await p.locator('#mbtnZ img').evaluate(e=>e.getBoundingClientRect().width>=32),'large skill icon');
  }
  await p.screenshot({path:path.join(out,'final-'+name+'.png')});results.push({name,...m});await p.close();
 }
 const rotation=await boot(390,844);await rotation.setViewportSize({width:844,height:390});await rotation.waitForTimeout(200);checkLayout(await metrics(rotation),844,390);await rotation.setViewportSize({width:390,height:844});await rotation.waitForTimeout(200);checkLayout(await metrics(rotation),390,844);await rotation.close();
 const p=await boot(915,412);
 await p.locator('#mobileMenuButton').tap();
 assert.ok(await p.locator('#mobileJourneyDialog #mobileFullscreenButton').isVisible());
 await p.locator('#mobileFullscreenButton').tap();await p.waitForFunction(()=>Boolean(document.fullscreenElement));
 await p.locator('#mobileFullscreenButton').tap();await p.waitForFunction(()=>!document.fullscreenElement);
 await p.locator('[data-journey=close]').tap();
 await p.setViewportSize({width:915,height:412});
 // Verify the visible HUD, its accessible values and the actual HP gradient.
 await p.evaluate(()=>{const q=__mobileQA;Object.assign(q.state.player,{hp:18,maxHp:100,skillShield:30,hpShield:20});q.markUiDirty();q.updateUi();});
 await p.waitForSelector('body.mobile-low-health #mobileHpMeter');
 for(const [name,value,label] of [['Hp',18,'18/100'],['Shield',30,'30'],['Barrier',20,'20']]) {
  const meter=p.locator('#mobile'+name+'Meter');
  assert.ok(await meter.isVisible());
  assert.equal(await meter.getAttribute('aria-valuenow'),String(value));
  assert.equal(await p.locator('#mobile'+name+'Value').innerText(),label);
  const fill=await meter.evaluate(e=>parseFloat(getComputedStyle(e).getPropertyValue('--meter-fill')));
  assert.ok(Math.abs(fill-100*value/Number(await meter.getAttribute('aria-valuemax')))<.01);
 }
 assert.match(await p.locator('#mobileHpMeter').evaluate(e=>getComputedStyle(e).backgroundImage),/18%/);
 await p.screenshot({path:path.join(out,'final-low-health.png')});
 const potionBefore=await p.evaluate(()=>__mobileQA.state.player.potions);
 await p.locator('#mbtnF').tap();await p.waitForFunction(n=>__mobileQA.state.player.potions===n-1,potionBefore);
 assert.ok(await p.evaluate(()=>__mobileQA.state.player.hp>18),'right-side potion heals via the existing action');
 await p.waitForFunction(()=>!__mobileQA.state.turnInProgress&&!__mobileQA.state.enemyTurnInProgress);
 const emptyElixirTurn=await p.evaluate(()=>__mobileQA.state.turn);
 // A real touch may land on an aria-disabled control; Playwright's locator.tap intentionally refuses it.
 const emptyElixir=await p.locator('#mbtnG').boundingBox();await p.touchscreen.tap(emptyElixir.x+emptyElixir.width/2,emptyElixir.y+emptyElixir.height/2);
 assert.equal(await p.evaluate(()=>__mobileQA.state.turn),emptyElixirTurn,'empty elixir does not spend a turn');
 await p.evaluate(()=>{const q=__mobileQA;q.state.elixirLoadout={type:DungeonElixirData.ELIXIRS[0].id,charges:2};q.state.player.lastElixirUseTurn=-1;q.markUiDirty();q.updateUi();});
 const usedBefore=await p.evaluate(()=>__mobileQA.state.elixirsUsedThisGame||0);
 await p.locator('#mbtnG').tap();await p.waitForFunction(()=>__mobileQA.state.elixirLoadout.charges===1);
 assert.equal(await p.evaluate(()=>__mobileQA.state.elixirsUsedThisGame),usedBefore+1,'right-side elixir uses the equipped item exactly once');
 await p.screenshot({path:path.join(out,'final-consumable-used.png')});
 await setupPortal(p);
 await p.evaluate(()=>{const overlay=document.createElement('section');overlay.id='qa-canonical-overlay';overlay.className='ranked-v3-overlay';overlay.hidden=false;document.body.append(overlay);});
 // Simulate a previously accepted turn settling under a canonical overlay.
 await p.evaluate(()=>{__mobileQA.tryMove(1,0);__mobileQA.updateUi();});await p.waitForTimeout(150);
 assert.equal(await p.locator('#mobileJourneyDialog').evaluate(e=>e.open),false,'canonical overlay owns pending choice');
 await p.evaluate(()=>{document.getElementById('qa-canonical-overlay').hidden=true;});
 await p.waitForFunction(()=>document.querySelector('#mobileJourneyDialog').open);
 await p.locator('[data-journey=close]').tap();await p.evaluate(()=>document.getElementById('qa-canonical-overlay').remove());
 await setupPortal(p);
 await p.locator('#mbtnRight').tap();await p.waitForFunction(()=>document.querySelector('#mobileJourneyDialog').open);
 await p.screenshot({path:path.join(out,'final-portal.png')});
 const before=await p.evaluate(()=>({x:__mobileQA.state.player.x,turn:__mobileQA.state.turn,depth:__mobileQA.state.depth}));
 await p.keyboard.press('ArrowRight');await p.keyboard.press('z');
 assert.deepEqual(await p.evaluate(()=>({x:__mobileQA.state.player.x,turn:__mobileQA.state.turn,depth:__mobileQA.state.depth})),before,'dialog blocks global gameplay keys');
 await p.locator('[data-journey=close]').tap();await p.waitForTimeout(100);assert.equal(await p.locator('#mobileJourneyDialog').evaluate(e=>e.open),false);
 const context=await metrics(p);checkLayout(context,915,412);
 assert.ok(context.interact.shown&&context.interact.w>=context.dpad.w&&!overlap(context.interact,context.dpad),'wide action outside D-pad');
 assert.match(await p.locator('#mbtnE').innerText(),/Portal options/i);
 await p.screenshot({path:path.join(out,'final-context-action.png')});
 await p.locator('#mbtnE').tap();await p.waitForFunction(()=>document.querySelector('#mobileJourneyDialog').open);
 assert.equal(await p.evaluate(()=>__mobileQA.state.depth),before.depth,'context action opens choices without automatic descent');
 await p.locator('[data-journey=close]').tap();
 await p.locator('#mbtnLeft').tap();await p.waitForTimeout(160);await p.locator('#mbtnRight').tap();await p.waitForFunction(()=>document.querySelector('#mobileJourneyDialog').open);
 await p.locator('[data-journey=descend]').tap();await p.waitForFunction(d=>__mobileQA.state.depth===d,before.depth+1);
 // Camp dispatch follows existing extraction semantics, with no new gold arithmetic.
 await setupPortal(p);await p.locator('#mbtnRight').tap();await p.waitForFunction(()=>document.querySelector('#mobileJourneyDialog').open);
 await p.locator('[data-journey=camp]').tap();await p.waitForFunction(()=>__mobileQA.state.phase==='camp');await p.waitForTimeout(700);await p.screenshot({path:path.join(out,'final-camp.png')});
 await setupPortal(p,{cleared:false});
 await p.locator('#mobileMenuButton').tap();await p.waitForFunction(()=>document.querySelector('#mobileJourneyDialog').open);
 assert.equal(await p.locator('#mobileMenuButton').getAttribute('aria-expanded'),'true');
 assert.equal(await p.locator('#mobileMenuButton').getAttribute('aria-controls'),'mobileJourneyDialog');
 if(polish)for(const button of await p.locator('#mobileJourneyDialog button').all()) {
  await button.scrollIntoViewIfNeeded();
  assert.ok(await button.evaluate(e=>{const r=e.getBoundingClientRect();return r.height>=48&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),'reachable Menu choice');
 }
 await p.screenshot({path:path.join(out,'final-run-menu.png')});
 await p.locator('[data-journey=retreat]').tap();await p.waitForFunction(()=>Boolean(__mobileQA.state.extractConfirm));
 assert.equal(await p.evaluate(()=>__mobileQA.state.player.gold),125,'emergency prompt never charges gold');
 await p.screenshot({path:path.join(out,'final-emergency.png')});await p.keyboard.press('Escape');
 assert.equal(await p.evaluate(()=>__mobileQA.state.extractConfirm),null);assert.equal(await p.evaluate(()=>__mobileQA.state.player.gold),125);
 await setupPortal(p);
 await p.locator('#mbtnZ').tap();assert.equal(await p.evaluate(()=>__mobileQA.state.dashAimActive),true);await p.screenshot({path:path.join(out,'final-dash-armed.png')});await p.locator('#mbtnZ').tap();assert.equal(await p.evaluate(()=>__mobileQA.state.dashAimActive),false);
 await p.locator('#mobileMenuButton').tap();await p.locator('[data-journey=stats]').tap();
 assert.ok(await p.locator('body.mobile-details-open #mobileJourneyDialog:modal').isVisible());
 const readingTurn=await p.evaluate(()=>__mobileQA.state.turn);
 for(const [tab,ids] of Object.entries({Build:['hud'],Effects:['activeEffects','mutators'],Log:['log','actions']})) {
  await p.locator('[data-tab='+tab+']').tap();
  for(const id of ids)assert.ok(await p.locator('#mobileReading #'+id).isVisible(),tab+' shows '+id);
 }
 await p.screenshot({path:path.join(out,'final-details.png')});await p.locator('[data-journey=close]').tap();
 assert.equal(await p.evaluate(()=>__mobileQA.state.turn),readingTurn);
 await p.locator('#mobileMenuButton').tap();
 // Unsupported/fullscreen denial is recoverable; no forced permission or retry loop.
 await p.evaluate(()=>{document.documentElement.requestFullscreen=()=>Promise.reject(new Error('denied'));});
 await p.locator('#mobileFullscreenButton').tap();await p.waitForFunction(()=>document.querySelector('.journey-feedback')?.textContent.includes('unavailable'));
 await p.locator('[data-journey=close]').tap();
 await p.locator('#mobileMenuButton').tap();await p.locator('[data-journey=menu]').tap();await p.waitForTimeout(700);await p.screenshot({path:path.join(out,'final-game-menu.png')});await p.close();
 const desktop=await boot(1440,900,false);assert.equal(await desktop.locator('body.mobile-touch').count(),0);await setupPortal(desktop,{on:true});assert.equal(await desktop.locator('#mobileJourneyDialog').evaluate(e=>e.open),false);await desktop.screenshot({path:path.join(out,'final-desktop.png')});await desktop.close();
 for(const touch of [true,false]) {
  const page=await boot(touch?390:1440,touch?844:900,touch,'expansion_crossroads_hd');
  let x=4,y=6;
  for(const direction of ['Left','Left','Left','Up','Up','Up','Up']) {
   if(touch)await page.locator('#mbtn'+direction).tap();
   else await page.keyboard.press('Arrow'+direction);
   await page.waitForFunction(()=>!__mobileQA.state.turnInProgress&&!__mobileQA.state.enemyTurnInProgress);
   if(direction==='Left')x--;else y--;
   assert.deepEqual(await page.evaluate(()=>[__mobileQA.state.player.x,__mobileQA.state.player.y]),[x,y],'one step per action');
  }
  await page.waitForFunction(()=>[...window.powerLabels].some(t=>/REVIEW POWER|PRESS E TO CONFIRM/.test(t)));
  if(touch) {
   // The chest label can render one frame before the action deck settles.
   await page.waitForFunction(()=>document.querySelector('#mbtnE').innerText.trim()==='Review Power' &&
    document.querySelector('#mobileMessage').innerText.includes('15%'));
   assert.ok(await page.locator('#mbtnE').isVisible());
  }
  const labels=await page.evaluate(()=>[...window.powerLabels]);
  assert.equal(labels.some(t=>t.includes('PRESS E TO CONFIRM')),!touch);
  assert.equal(labels.includes('REVIEW POWER'),touch);
  await page.screenshot({path:path.join(out,'final-power-'+(touch?'mobile':'desktop')+'.png')});
  await page.close();
 }
 assert.deepEqual(errors,[]);assert.deepEqual(missing,[]);
 await writeFile(path.join(out,'result.json'),JSON.stringify({pass:true,viewports:results,journey:['entry','cancel','reentry','descend','camp','emergency-cancel','input-block','dash-toggle','details','canonical-overlay-priority','meter-fill-values','fullscreen-toggle','fullscreen-denied','desktop-unchanged','power-mobile-and-desktop'],errors,missing},null,2));
 console.log('PASS: six mobile sizes, HUD meters, 48px targets, D-pad and action grid, rotation, potion and contextual interaction, portal/descent/camp, emergency cancel, menu input lock, skills, fullscreen fallback and desktop.');
} catch(error) { console.error(JSON.stringify({errors,missing}));throw error; }
finally { await browser.close();await new Promise(resolve=>server.server.close(resolve)); }
